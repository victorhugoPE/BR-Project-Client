//! A lista única de luzes pontuais do quadro: quem tem luz manda candidatas, a [`Escolha`] fica
//! com as mais importantes e chão, prédios, objetos, grama e seres leem a mesma saída.
use glam::Vec3;
use std::cmp::Ordering;

/// Quantas cabem na placa (o `LUZES` do mundo). O celular usa menos.
pub const MAXIMO_DE_LUZES: usize = 32;
pub const LUZES_NO_COMPUTADOR: usize = 32;
pub const LUZES_NO_CELULAR: usize = 8;

/// O bit do `id` que marca a luz de uma magia (lâmpadas e chamas usam os outros).
pub const MARCA_DE_MAGIA: u64 = 1 << 63;

/// Quem já está acesa vale mais, para duas quase iguais não ficarem trocando de lugar.
const APEGO: f32 = 1.3;
const ENTRA_S: f32 = 0.12;
const SAI_S: f32 = 0.25;

/// `PointLight` do three, como os shaders a usam: com `r` a distância,
/// `cor * max(n·l, 0) * clamp(1 - (r/alcance)^4)^2 / max(r^queda, 0.01)`.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct LuzPontual {
    pub posicao: Vec3,
    /// Linear, já com a intensidade.
    pub cor: Vec3,
    /// Metros; zero não acende.
    pub alcance: f32,
    pub queda: f32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Candidata {
    /// A mesma luz tem o mesmo número em todos os quadros.
    pub id: u64,
    pub luz: LuzPontual,
    /// Multiplica a importância (magia na frente de lâmpada).
    pub peso: f32,
}

#[derive(Debug, Clone, Copy)]
struct Vaga {
    id: u64,
    luz: LuzPontual,
    nivel: f32,
    querida: bool,
}

#[derive(Debug, Default)]
pub struct Escolha {
    vagas: Vec<Vaga>,
    ordem: Vec<(f32, usize)>,
    saida: Vec<LuzPontual>,
}

/// Quanto a luz importa vista de `olho`: força e alcance, caindo com a distância.
#[must_use]
pub fn importancia(l: &LuzPontual, olho: Vec3) -> f32 {
    if l.alcance <= 0.0 {
        return 0.0;
    }
    let a2 = l.alcance * l.alcance;
    let longe = (l.posicao.distance_squared(olho) - a2).max(0.0);
    l.cor.max_element().max(0.0) * a2 / (a2 + longe)
}

impl Escolha {
    /// Um quadro. Devolve no máximo `limite` luzes; quem sai apaga aos poucos antes de ceder a
    /// vaga, e quem entra acende aos poucos.
    pub fn escolher(
        &mut self,
        candidatas: &[Candidata],
        olho: Vec3,
        limite: usize,
        dt: f32,
    ) -> &[LuzPontual] {
        let limite = limite.min(MAXIMO_DE_LUZES);
        self.ordem.clear();
        for (i, c) in candidatas.iter().enumerate() {
            let apego = if self.vagas.iter().any(|v| v.id == c.id && v.querida) {
                APEGO
            } else {
                1.0
            };
            let nota = importancia(&c.luz, olho) * c.peso * apego;
            if nota > 0.0 {
                self.ordem.push((nota, i));
            }
        }
        self.ordem
            .sort_unstable_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(Ordering::Equal));
        self.ordem.truncate(limite);

        let dt = dt.clamp(0.0, 0.1);
        for v in &mut self.vagas {
            let achada = self.ordem.iter().find(|(_, i)| candidatas[*i].id == v.id);
            v.querida = achada.is_some();
            // Fora da lista mas ainda viva: continua onde a fonte está enquanto apaga.
            if let Some(c) = achada
                .map(|(_, i)| &candidatas[*i])
                .or_else(|| candidatas.iter().find(|c| c.id == v.id))
            {
                v.luz = c.luz;
            }
            v.nivel = if v.querida {
                (v.nivel + dt / ENTRA_S).min(1.0)
            } else {
                v.nivel - dt / SAI_S
            };
        }
        self.vagas.retain(|v| v.querida || v.nivel > 0.0);
        self.vagas.truncate(limite);
        for &(_, i) in &self.ordem {
            if self.vagas.len() >= limite {
                break;
            }
            let c = &candidatas[i];
            if !self.vagas.iter().any(|v| v.id == c.id) {
                self.vagas.push(Vaga {
                    id: c.id,
                    luz: c.luz,
                    nivel: (dt / ENTRA_S).min(1.0),
                    querida: true,
                });
            }
        }

        acesas(&self.vagas, olho, |_| 1.0, &mut self.saida);
        &self.saida
    }

    /// As luzes do último quadro em `saida`, cada uma vezes `fator(id)`.
    pub fn dosadas(&self, olho: Vec3, fator: impl Fn(u64) -> f32, saida: &mut Vec<LuzPontual>) {
        acesas(&self.vagas, olho, fator, saida);
    }

    /// A lista do último quadro.
    #[must_use]
    pub fn luzes(&self) -> &[LuzPontual] {
        &self.saida
    }
}

fn acesas(vagas: &[Vaga], olho: Vec3, fator: impl Fn(u64) -> f32, saida: &mut Vec<LuzPontual>) {
    saida.clear();
    saida.extend(vagas.iter().filter(|v| v.nivel > 0.0).map(|v| {
        let n = v.nivel;
        LuzPontual {
            cor: v.luz.cor * (n * n * (3.0 - 2.0 * n)) * fator(v.id),
            ..v.luz
        }
    }));
    // As mais importantes primeiro: quem só aceita parte da lista (os seres) fica com elas.
    saida.sort_unstable_by(|a, b| importancia(b, olho).total_cmp(&importancia(a, olho)));
}

#[cfg(test)]
mod testes {
    use super::*;

    fn c(id: u64, x: f32, forca: f32) -> Candidata {
        Candidata {
            id,
            luz: LuzPontual {
                posicao: Vec3::X * x,
                cor: Vec3::splat(forca),
                alcance: 5.0,
                queda: 1.5,
            },
            peso: 1.0,
        }
    }

    fn assentar(e: &mut Escolha, c: &[Candidata], limite: usize) -> Vec<f32> {
        for _ in 0..60 {
            e.escolher(c, Vec3::ZERO, limite, 1.0 / 60.0);
        }
        e.luzes().iter().map(|l| l.posicao.x).collect()
    }

    #[test]
    fn fica_com_as_mais_perto_e_mais_fortes() {
        let mut e = Escolha::default();
        let todas = [
            c(1, 100.0, 1.0),
            c(2, 8.0, 1.0),
            c(3, 40.0, 50.0),
            c(4, 20.0, 1.0),
        ];
        let mut x = assentar(&mut e, &todas, 2);
        x.sort_by(f32::total_cmp);
        assert_eq!(x, [8.0, 40.0]);
    }

    #[test]
    fn a_troca_nao_estala() {
        let mut e = Escolha::default();
        assentar(&mut e, &[c(1, 6.0, 1.0)], 1);
        let novas = [c(1, 6.0, 1.0), c(2, 0.0, 9.0)];
        let mut antes = 1.0;
        let mut maior_salto = 0.0f32;
        for _ in 0..60 {
            let l = e.escolher(&novas, Vec3::ZERO, 1, 1.0 / 60.0);
            assert!(l.len() <= 1);
            let v = l.first().map_or(0.0, |l| {
                l.cor.x / if l.posicao.x == 6.0 { 1.0 } else { 9.0 }
            });
            maior_salto = maior_salto.max((v - antes).abs());
            antes = v;
        }
        assert!(maior_salto < 0.25, "{maior_salto}");
        assert_eq!(e.luzes()[0].posicao.x, 0.0);
    }

    #[test]
    fn fonte_que_some_apaga_aos_poucos() {
        let mut e = Escolha::default();
        assentar(&mut e, &[c(1, 1.0, 1.0)], 4);
        let l = e.escolher(&[], Vec3::ZERO, 4, 1.0 / 60.0);
        assert!(l[0].cor.x > 0.8);
        assert!(assentar(&mut e, &[], 4).is_empty());
    }

    #[test]
    fn quem_ja_esta_nao_perde_por_pouco() {
        let mut e = Escolha::default();
        assentar(&mut e, &[c(1, 10.0, 1.0)], 1);
        let x = assentar(&mut e, &[c(1, 10.0, 1.0), c(2, 9.5, 1.0)], 1);
        assert_eq!(x, [10.0]);
    }

    #[test]
    fn sem_candidatas_nao_ha_luz() {
        let mut e = Escolha::default();
        assert!(e.escolher(&[], Vec3::ZERO, 32, 0.016).is_empty());
    }
}
