//! Quanto o corpo desenhado ocupa no chão, para ninguém ficar dentro de ninguém na tela.
//! O raio do servidor é o de regra: o do Ketra é 11 e a malha parada tem uns 28.
use crate::anim::pose::{Trs, globais};
use crate::entrada::{Aparencia, Especie};
use contratos::modelo::{Modelo, Valores};
use glam::{Affine3A, Vec2, Vec3};

/// Parte dos pontos que fica dentro do raio. A arma do monstro vem na malha dele: no Ketra, com
/// 0,9 a espada já conta (33); com 0,8 é o corpo (28).
const DENTRO: f32 = 0.8;
/// Pontos olhados por malha: bastam para a medida e não pesam na chegada do corpo.
const AMOSTRA: usize = 512;

/// Raio (m) do corpo parado em volta do ponto dele no chão; `None` sem malha.
#[must_use]
pub fn raio_desenhado(a: &Aparencia) -> Option<f32> {
    let modelo = &*a.corpo;
    let pais: Vec<_> = modelo.nos.iter().map(|n| n.pai).collect();
    let mut locais: Vec<Trs> = modelo
        .nos
        .iter()
        .map(|n| Trs {
            posicao: n.posicao,
            giro: n.giro,
            escala: n.escala,
        })
        .collect();
    let mut mundo = Vec::new();
    globais(&pais, &locais, &mut mundo);
    let mut pontos = Vec::new();
    juntar(modelo, modelo, &mundo, &a.esconder, &mut pontos);
    // O desenho põe o meio da caixa em repouso sobre o ponto do ser (`Corpo::deslocamento`).
    let centro = meio(&pontos);

    parar(modelo, a, &mut locais);
    globais(&pais, &locais, &mut mundo);
    pontos.clear();
    juntar(modelo, modelo, &mundo, &a.esconder, &mut pontos);
    for p in &a.pecas {
        juntar(p, modelo, &mundo, &[], &mut pontos);
    }
    let escala = Vec2::new(a.escala.x, a.escala.z);
    let mut longe: Vec<f32> = pontos
        .iter()
        .map(|p| ((*p - centro) * escala).length())
        .collect();
    let n = (longe.len() as f32 * DENTRO) as usize;
    (n < longe.len()).then(|| *longe.select_nth_unstable_by(n, f32::total_cmp).1)
}

/// Primeira chave do clipe de parado.
fn parar(modelo: &Modelo, a: &Aparencia, locais: &mut [Trs]) {
    let nome = match &a.especie {
        Especie::Npc(m) => m.parado.as_deref(),
        Especie::Jogador { .. } => Some("idle"),
    };
    let Some(clipe) = modelo.animacoes.iter().find(|c| Some(&*c.nome) == nome) else {
        return;
    };
    for c in &clipe.canais {
        let Some(l) = locais.get_mut(c.no) else {
            continue;
        };
        match &c.valores {
            Valores::Posicao(v) => l.posicao = v.first().copied().unwrap_or(l.posicao),
            Valores::Giro(v) => l.giro = v.first().copied().unwrap_or(l.giro),
            Valores::Escala(v) => l.escala = v.first().copied().unwrap_or(l.escala),
        }
    }
}

/// Os pontos de `peca` no chão, com os ossos do corpo `base` (casados pelo nome).
fn juntar(
    peca: &Modelo,
    base: &Modelo,
    mundo: &[Affine3A],
    esconder: &[String],
    pontos: &mut Vec<Vec2>,
) {
    let no_corpo = |i: usize| {
        let nome = &peca.nos.get(i)?.nome;
        let j = if std::ptr::eq(peca, base) {
            i
        } else {
            let igual = |n: &contratos::modelo::No| n.nome.eq_ignore_ascii_case(nome);
            base.nos.iter().position(igual)?
        };
        mundo.get(j).copied()
    };
    for (i, no) in peca.nos.iter().enumerate() {
        if esconder.iter().any(|n| n.eq_ignore_ascii_case(&no.nome)) {
            continue;
        }
        let ossos: Option<Vec<Affine3A>> = no.pele.and_then(|p| peca.peles.get(p)).map(|p| {
            p.juntas
                .iter()
                .enumerate()
                .map(|(k, &j)| {
                    let inversa = p.inversas.get(k).copied().unwrap_or_default();
                    no_corpo(j).unwrap_or(Affine3A::IDENTITY) * Affine3A::from_mat4(inversa)
                })
                .collect()
        });
        let fixa = no_corpo(i).unwrap_or(Affine3A::IDENTITY);
        for prim in no.primitivas.iter().filter_map(|&p| peca.primitivas.get(p)) {
            let passo = prim.posicoes.len().div_ceil(AMOSTRA).max(1);
            for v in (0..prim.posicoes.len()).step_by(passo) {
                let p = Vec3::from(prim.posicoes[v]);
                let p = match (&ossos, prim.ossos.get(v), prim.pesos.get(v)) {
                    (Some(ossos), Some(quais), Some(pesos)) => misturar(p, ossos, quais, pesos),
                    _ => fixa.transform_point3(p),
                };
                pontos.push(Vec2::new(p.x, p.z));
            }
        }
    }
}

fn misturar(p: Vec3, ossos: &[Affine3A], quais: &[u16; 4], pesos: &[f32; 4]) -> Vec3 {
    let soma: f32 = pesos.iter().sum();
    if soma <= 0.0 {
        return p;
    }
    quais
        .iter()
        .zip(pesos)
        .filter_map(|(&o, &w)| Some(ossos.get(usize::from(o))?.transform_point3(p) * (w / soma)))
        .sum()
}

fn meio(pontos: &[Vec2]) -> Vec2 {
    let (min, max) = pontos
        .iter()
        .fold((Vec2::MAX, Vec2::MIN), |(a, b), &p| (a.min(p), b.max(p)));
    if pontos.is_empty() {
        Vec2::ZERO
    } else {
        (min + max) * 0.5
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::entrada::Movimentos;
    use crate::preparado::testes::modelo_de_teste;

    fn aparencia(corpo: Modelo, escala: f32) -> Aparencia {
        Aparencia {
            especie: Especie::Npc(Movimentos {
                parado: Some("idle".into()),
                ..Movimentos::default()
            }),
            corpo: corpo.into(),
            escala: Vec3::splat(escala),
            esconder: Vec::new(),
            pecas: Vec::new(),
            presos: Vec::new(),
            clipes: None,
        }
    }

    /// Quadrado de 2 m de braços abertos; parado, encolhe pela metade.
    fn de_bracos_abertos() -> Modelo {
        let mut m = modelo_de_teste();
        let p = &mut m.primitivas[0];
        p.posicoes = vec![
            [1.0, 1.0, 0.0],
            [-1.0, 1.0, 0.0],
            [0.0, 1.0, 1.0],
            [0.0, 1.0, -1.0],
        ];
        p.ossos = vec![[1, 0, 0, 0]; 4];
        p.pesos = vec![[1.0, 0.0, 0.0, 0.0]; 4];
        m.animacoes[0].canais[0].valores = Valores::Escala(vec![Vec3::splat(0.5); 2]);
        m
    }

    #[test]
    fn mede_a_pose_parada_com_a_escala_do_bicho() {
        let raio = |escala| raio_desenhado(&aparencia(de_bracos_abertos(), escala)).unwrap();
        assert!((raio(1.0) - 0.5).abs() < 1e-5);
        assert!((raio(1.5) - 0.75).abs() < 1e-5);
    }

    #[test]
    fn a_armadura_conta_com_os_ossos_do_corpo() {
        let mut a = aparencia(modelo_de_teste(), 1.0);
        a.corpo = Modelo {
            primitivas: Vec::new(),
            ..de_bracos_abertos()
        }
        .into();
        a.pecas = vec![de_bracos_abertos().into()];
        assert!((raio_desenhado(&a).unwrap() - 0.5).abs() < 1e-5);
    }

    #[test]
    fn sem_malha_nao_ha_medida() {
        assert_eq!(raio_desenhado(&aparencia(Modelo::default(), 1.0)), None);
    }
}
