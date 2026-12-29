//! As linhas das cercas: fitas de um ponto da tela, viradas para a câmera.
use super::coleta::{Filas, Vertice, Visao};
use super::filas::{Chave, Modo};
use super::texturas::Banco;
use glam::{Vec2, Vec3};

/// Textura 1x1 branca que o sistema registra para as linhas.
pub const BRANCO: &str = "cercas/branco";
/// `0xc9a55a` no valor que o shader eleva a 2,2 (`linear`) para chegar à cor linear exata.
const COR: [f32; 4] = [0.783_2, 0.641_3, 0.354_7, 1.0];

/// `resolucao`: tela em pontos reais.
pub fn cercas(
    segmentos: &[[Vec3; 2]],
    banco: &mut Banco,
    visao: &Visao,
    resolucao: Vec2,
    filas: &mut Filas,
) {
    if segmentos.is_empty() {
        return;
    }
    let Some(onde) = banco.achar(BRANCO) else {
        return;
    };
    let chave = Chave {
        modo: Modo::Opaco,
        vetor: onde.vetor,
        ..Default::default()
    };
    let na_tela = |p: Vec3| {
        let q = visao.vista_projecao * p.extend(1.0);
        q.truncate().truncate() / q.w.abs().max(0.01) * resolucao / 2.0
    };
    for &[a, b] in segmentos {
        let vertice = |p: Vec3, sinal: f32| {
            let lado = (p - visao.olho).cross(b - a).normalize_or_zero();
            let pontos = na_tela(p + lado * 0.1).distance(na_tela(p));
            Vertice {
                pos: (p + lado * (sinal * 0.05 / pontos.max(1e-3))).to_array(),
                camada: onde.camada,
                uv: [0.5, 0.5],
                estilo: 0,
                cor: COR,
            }
        };
        for (p, s) in [
            (a, 1.0),
            (a, -1.0),
            (b, 1.0),
            (a, -1.0),
            (b, -1.0),
            (b, 1.0),
        ] {
            filas.tiras.por(chave, vertice(p, s));
        }
    }
}

#[cfg(test)]
mod testes {
    use super::COR;

    #[test]
    fn a_cor_volta_a_ser_0xc9a55a() {
        for (v, byte) in COR.iter().zip([201u8, 165, 90]) {
            let s = f32::from(byte) / 255.0;
            let linear = ((s + 0.055) / 1.055).powf(2.4);
            assert!((v.powf(2.2) - linear).abs() < 1e-3, "{byte}: {v}");
        }
    }
}
