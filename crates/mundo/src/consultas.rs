//! Perguntas sobre o que está desenhado: raio (câmera e linha de visão) e altura do chão.
use crate::corte::Caixa;
use crate::mundo::Mundo;
use crate::tracar::{self, Superficie, Toque};
use glam::Vec3;
use std::cell::RefCell;
use std::collections::HashMap;

/// Lado da célula, em metros.
const CELULA_M: f32 = 8.0;
/// Quem ocupa mais células que isto é testado sempre, sem se espalhar.
const CELULAS_POR_ITEM: i64 = 64;
/// Folga do trecho do raio, contra o arredondamento na borda da célula.
const FOLGA_M: f32 = 0.01;

/// Caixas repartidas por célula (x, z). Devolve os candidatos na ordem em que entraram, para o
/// raio achar o mesmo que achava testando todos.
#[derive(Debug, Default)]
pub(crate) struct Grade {
    celulas: HashMap<(i32, i32), Vec<u32>>,
    sempre: Vec<u32>,
    total: u32,
}

thread_local! {
    static CANDIDATOS: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
}

/// Células que cobrem o retângulo (x, z) e quantas são.
fn faixa(min: Vec3, max: Vec3) -> ((i32, i32), (i32, i32), i64) {
    let c = |v: f32| (v / CELULA_M).floor() as i32;
    let (de, ate) = ((c(min.x), c(min.z)), (c(max.x), c(max.z)));
    let lado = |a: i32, b: i32| i64::from(b) - i64::from(a) + 1;
    (de, ate, lado(de.0, ate.0).saturating_mul(lado(de.1, ate.1)))
}

impl Grade {
    pub(crate) fn nova(caixas: impl Iterator<Item = Caixa>) -> Self {
        let mut g = Self::default();
        for caixa in caixas {
            let i = g.total;
            g.total += 1;
            // Vazia: nada a acertar.
            if caixa.min.x > caixa.max.x {
                continue;
            }
            let (de, ate, quantas) = faixa(caixa.min, caixa.max);
            if quantas > CELULAS_POR_ITEM {
                g.sempre.push(i);
                continue;
            }
            for x in de.0..=ate.0 {
                for z in de.1..=ate.1 {
                    g.celulas.entry((x, z)).or_default().push(i);
                }
            }
        }
        g
    }

    /// Chama `ver` para cada item que o trecho do raio pode acertar, em ordem.
    fn visitar(&self, de: Vec3, dir: Vec3, alcance: f32, mut ver: impl FnMut(usize)) {
        let fim = de + dir * alcance;
        let (a, b, quantas) = faixa(de.min(fim) - FOLGA_M, de.max(fim) + FOLGA_M);
        // Trecho enorme (ou infinito): testar todos sai mais barato que percorrer as células.
        if !fim.is_finite() || quantas > i64::from(self.total) {
            (0..self.total as usize).for_each(ver);
            return;
        }
        CANDIDATOS.with_borrow_mut(|lista| {
            lista.clear();
            lista.extend_from_slice(&self.sempre);
            for x in a.0..=b.0 {
                for z in a.1..=b.1 {
                    if let Some(c) = self.celulas.get(&(x, z)) {
                        lista.extend_from_slice(c);
                    }
                }
            }
            lista.sort_unstable();
            lista.dedup();
            lista.iter().for_each(|&i| ver(i as usize));
        });
    }
}

impl Mundo {
    /// Altura do chão desenhado em `(x, z)`.
    #[must_use]
    pub fn altura_em(&self, x: f32, z: f32) -> Option<f32> {
        self.mapas
            .values()
            .filter_map(|m| m.chao.as_ref())
            .find_map(|c| c.superficie.amostrar(x, z))
    }

    /// Primeiro obstáculo de `de` na direção `dir` (unitária) até `alcance` metros.
    #[must_use]
    pub fn trace(&self, de: Vec3, dir: Vec3, alcance: f32) -> Option<Toque> {
        self.tracar_em(de, dir, alcance, true)
    }

    /// O mesmo testando tudo: a referência dos testes da grade.
    #[doc(hidden)]
    #[must_use]
    pub fn trace_sem_grade(&self, de: Vec3, dir: Vec3, alcance: f32) -> Option<Toque> {
        self.tracar_em(de, dir, alcance, false)
    }

    fn tracar_em(&self, de: Vec3, dir: Vec3, alcance: f32, grade: bool) -> Option<Toque> {
        let mut melhor: Option<(f32, Vec3, Superficie)> = None;
        let mut perto = alcance;
        for m in self.mapas.values() {
            let mut predio = |i: usize| {
                if let Some((d, n)) = m.malha_dos_predios[i].acertar(de, dir, perto) {
                    perto = d;
                    melhor = Some((d, n, Superficie::Mundo));
                }
            };
            if grade {
                m.grade_dos_predios.visitar(de, dir, alcance, predio);
            } else {
                (0..m.malha_dos_predios.len()).for_each(&mut predio);
            }
            for o in &m.objetos {
                let mut objeto = |i: usize| {
                    let (caixa, modelo, matriz) = &o.colocacoes[i];
                    if caixa.raio(de, dir, perto).is_none() {
                        return;
                    }
                    for malha in &o.malhas[*modelo] {
                        if let Some((d, n)) = malha.acertar_colocada(matriz, de, dir, perto) {
                            perto = d;
                            melhor = Some((d, n, Superficie::Mundo));
                        }
                    }
                };
                if grade {
                    o.grade.visitar(de, dir, alcance, objeto);
                } else {
                    (0..o.colocacoes.len()).for_each(&mut objeto);
                }
            }
        }
        if let Some(d) = tracar::no_chao(|x, z| self.altura_em(x, z), de, dir, perto) {
            let p = de + dir * d;
            const E: f32 = 0.25;
            let altura = |x, z| self.altura_em(x, z);
            let normal = match (
                altura(p.x - E, p.z),
                altura(p.x + E, p.z),
                altura(p.x, p.z - E),
                altura(p.x, p.z + E),
            ) {
                (Some(a), Some(b), Some(c), Some(d)) => {
                    Vec3::new(-(b - a) / (2.0 * E), 1.0, -(d - c) / (2.0 * E))
                }
                _ => Vec3::Y,
            };
            melhor = Some((d, normal, Superficie::Chao));
        }
        melhor.map(|(d, n, em)| tracar::toque(d, n, de, dir, em))
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn a_grade_da_os_candidatos_do_raio_em_ordem() {
        let caixa = |x: f32, lado: f32| Caixa {
            min: Vec3::new(x, 0.0, 0.0),
            max: Vec3::new(x + lado, 1.0, lado),
        };
        let mut todas = vec![
            caixa(100.0, 1.0),
            caixa(0.0, 500.0),
            Caixa::VAZIA,
            caixa(0.0, 1.0),
        ];
        todas.extend((0..50).map(|i| caixa(200.0 + 20.0 * i as f32, 1.0)));
        let g = Grade::nova(todas.into_iter());
        let ver = |de: Vec3, dir: Vec3, alcance: f32| {
            let mut v = Vec::new();
            g.visitar(de, dir, alcance, |i| v.push(i));
            v
        };
        let baixo = Vec3::NEG_Y;
        assert_eq!(ver(Vec3::new(0.5, 2.0, 0.5), baixo, 4.0), [1, 3]);
        assert_eq!(ver(Vec3::new(100.5, 2.0, 0.5), baixo, 4.0), [0, 1]);
        // Um raio longo pega o que está no caminho, na ordem de entrada.
        assert_eq!(ver(Vec3::new(0.5, 0.5, 0.5), Vec3::X, 100.0), [0, 1, 3]);
    }
}
