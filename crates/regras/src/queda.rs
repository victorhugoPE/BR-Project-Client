//! Item jogado no chão: o arco do arremesso (cliente anterior `drop-arrival.js`, `drops.js`).
//! O desenho e o som são de outros pacotes; aqui só a posição no tempo.
use glam::Vec3;
use serde::Deserialize;
use std::collections::HashMap;

const VELOCIDADE_L2: f64 = 300.0;
const ACELERACAO_L2: f64 = 100.0;
/// Sem quem largou visível, o item cai de 30 acima do chão.
pub const ALTURA_DA_QUEDA_L2: f64 = 30.0;

/// Segundos para cobrir `dist` (L2) a 300/s com aceleração de 100/s².
#[must_use]
pub fn duracao_do_arremesso(dist: f64) -> f64 {
    if dist <= 0.0 {
        return 0.0;
    }
    let a = ACELERACAO_L2 / 2.0;
    (-VELOCIDADE_L2 + (VELOCIDADE_L2 * VELOCIDADE_L2 + 4.0 * a * dist).sqrt()) / (2.0 * a)
}

/// Ponto `u` (0..1) do voo de `de` até `ate`: Bézier com o controle sobre o destino, na altura
/// da distância no chão.
#[must_use]
pub fn ponto_do_arco(de: Vec3, ate: Vec3, u: f32) -> Vec3 {
    if u <= 0.0 {
        return de;
    }
    if u >= 1.0 {
        return ate;
    }
    let dist = (ate.x - de.x).hypot(ate.z - de.z);
    let c = Vec3::new(ate.x, de.y.max(ate.y) + dist, ate.z);
    let k = 1.0 - u;
    de * (k * k) + c * (2.0 * k * u) + ate * (u * u)
}

/// `items.<id>.at` do `dropmesh.json`; item sem malha não voa (cliente anterior `dropRecord`).
pub(crate) fn animacoes(json: &str) -> Result<HashMap<i32, i32>, serde_json::Error> {
    #[derive(Deserialize)]
    struct Item {
        #[serde(default)]
        at: i32,
        #[serde(default)]
        m: Vec<i32>,
    }
    #[derive(Deserialize)]
    struct Tabela {
        #[serde(default)]
        items: HashMap<String, Item>,
    }
    let t: Tabela = serde_json::from_str(json)?;
    Ok(t.items
        .into_iter()
        .filter(|(_, i)| !i.m.is_empty())
        .filter_map(|(id, i)| Some((id.parse().ok()?, i.at)))
        .collect())
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Arremesso {
    pub de: Vec3,
    pub ate: Vec3,
    pub comeco: f64,
    pub duracao: f64,
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn duracao_e_arco_como_no_referencia() {
        let t = duracao_do_arremesso(350.0);
        assert!((300.0 * t + 50.0 * t * t - 350.0).abs() < 1e-9);
        assert_eq!(duracao_do_arremesso(0.0), 0.0);
        let (de, ate) = (Vec3::new(0.0, 1.0, 0.0), Vec3::new(2.0, 0.0, 0.0));
        assert_eq!(ponto_do_arco(de, ate, 0.0), de);
        assert_eq!(ponto_do_arco(de, ate, 1.0), ate);
        // Controle em (2, 1 + 2, 0): no meio, x = 1,5 e y = 1,75.
        let m = ponto_do_arco(de, ate, 0.5);
        assert!((m - Vec3::new(1.5, 1.75, 0.0)).length() < 1e-6, "{m}");
    }
}
