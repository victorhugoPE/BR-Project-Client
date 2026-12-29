//! O anel do alvo, deitado no relevo (`target-ring.js`).
use super::coleta::{Filas, Vertice, Visao};
use super::filas::{Chave, Modo};
use super::texturas::Banco;
use crate::cena::Cena;
use glam::Vec3;
use std::f32::consts::TAU;

const ANEL: &str = "LineageEffectsTextures/fx_m_t0150";
const SETAS: &str = "LineageEffectsTextures/fx_m_t0151";
const OPACIDADE: f32 = 0.85;
const ANEL_VOLTAS_S: f32 = -0.022;
const SETAS_VOLTAS_S: f32 = -0.033;
const PULSO: (f32, f32) = (0.94, 1.06);
const PULSO_S: f32 = 3.5;
const DIAMETRO_POR_RAIO: f32 = 3.0;
const DIAMETRO: (f32, f32) = (0.4, 3.2);
const DIAMETRO_PADRAO: f32 = 0.5;
const GRADE: usize = 16;
const PUXAO: f32 = 0.04;
const PUXAO_POR_M: f32 = 0.004;

#[must_use]
pub fn diametro(raio_m: f32) -> f32 {
    if raio_m > 0.0 {
        (raio_m * DIAMETRO_POR_RAIO).clamp(DIAMETRO.0, DIAMETRO.1)
    } else {
        DIAMETRO_PADRAO
    }
}

/// `tempo` em segundos desde que o alvo foi escolhido.
pub fn anel(
    alvo: i32,
    tempo: f32,
    cena: &dyn Cena,
    banco: &mut Banco,
    visao: &Visao,
    filas: &mut Filas,
) {
    let Some(c) = cena.corpo(alvo).filter(|_| !cena.escondido(alvo)) else {
        return;
    };
    let d = diametro(c.raio);
    let chao = cena.chao(c.pes.x, c.pes.z, c.pes.y).unwrap_or(c.pes.y);
    let meio = (PULSO.0 + PULSO.1) / 2.0;
    let pulso = meio + (PULSO.1 - PULSO.0) / 2.0 * (tempo * TAU / PULSO_S).sin();
    let mut pontos = [[Vec3::ZERO; GRADE + 1]; GRADE + 1];
    for (j, linha) in pontos.iter_mut().enumerate() {
        for (i, p) in linha.iter_mut().enumerate() {
            let (ox, oz) = (i as f32 / GRADE as f32 - 0.5, j as f32 / GRADE as f32 - 0.5);
            let (x, z) = (c.pes.x + ox * d, c.pes.z + oz * d);
            let q = Vec3::new(x, cena.chao(x, z, chao).unwrap_or(chao), z);
            // Puxa um pouco na direção da câmera para não brigar com o chão.
            let ate = q - visao.olho;
            let dist = ate.length();
            let puxao = (PUXAO + PUXAO_POR_M * dist).min(dist * 0.5);
            *p = visao.olho + ate * ((dist - puxao) / dist.max(1e-4));
        }
    }
    // O cliente anterior soma o anel e as setas antes de codificar a cor: um desenho só, com as duas texturas
    // (a segunda vai no grupo 2).
    let (Some(anel), Some(setas)) = (banco.achar(ANEL), banco.achar(SETAS)) else {
        return;
    };
    let giro = tempo * ANEL_VOLTAS_S * TAU;
    let sobre = tempo * (SETAS_VOLTAS_S - ANEL_VOLTAS_S) * TAU;
    let (s, co) = giro.sin_cos();
    let cor = [sobre.cos(), sobre.sin(), setas.camada as f32, OPACIDADE];
    let vertice = |i: usize, j: usize| {
        let (ox, oz) = (i as f32 / GRADE as f32 - 0.5, j as f32 / GRADE as f32 - 0.5);
        Vertice {
            pos: pontos[j][i].to_array(),
            camada: anel.camada,
            uv: [
                (co * ox - s * oz) / pulso + 0.5,
                (s * ox + co * oz) / pulso + 0.5,
            ],
            estilo: 8,
            cor,
        }
    };
    let chave = Chave {
        modo: Modo::Soma,
        vetor: anel.vetor,
        malha: u32::from(setas.vetor) + 1,
        ..Default::default()
    };
    for j in 0..GRADE {
        for i in 0..GRADE {
            for (a, b) in [(0, 0), (1, 0), (1, 1), (0, 0), (1, 1), (0, 1)] {
                filas.tiras.por(chave, vertice(i + a, j + b));
            }
        }
    }
}

#[cfg(test)]
mod testes {
    use super::diametro;

    #[test]
    fn diametro_do_referencia() {
        assert_eq!(diametro(0.0), 0.5);
        assert_eq!(diametro(0.09), 0.4);
        assert!((diametro(0.2) - 0.6).abs() < 1e-6);
        assert_eq!(diametro(5.0), 3.2);
    }
}
