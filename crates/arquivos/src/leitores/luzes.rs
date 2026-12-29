//! `light.json` (sol, ambiente e neblina do mapa) e `timedlights.json` (lampiões, 19h às 8h).
use crate::erro::{Erro, json};
use serde::Deserialize;

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Sol {
    pub brightness: Option<f32>,
    pub direction_l2: Option<[f32; 3]>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Ambiente {
    pub brightness: Option<f32>,
    pub vector: Option<[f32; 3]>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Neblina {
    pub enabled: Option<bool>,
    pub color: Option<serde_json::Value>,
    pub start: Option<f32>,
    pub end: Option<f32>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct LuzDoMapa {
    pub sun: Option<Sol>,
    pub ambient: Option<Ambiente>,
    pub fog: Option<Neblina>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lampada {
    /// L2 (Z para cima).
    pub pos: [f32; 3],
    /// Cor HSV do UE2, 0 a 255.
    pub hue: f32,
    pub sat: f32,
    pub brightness: f32,
    /// Alcance em unidades L2.
    pub radius: f32,
    /// Horas em que acende e apaga.
    pub on: f32,
    pub off: f32,
    #[serde(default)]
    pub corona: bool,
}

pub fn mapa(onde: &str, bytes: &[u8]) -> Result<LuzDoMapa, Erro> {
    json(onde, bytes)
}

pub fn lampadas(onde: &str, bytes: &[u8]) -> Result<Vec<Lampada>, Erro> {
    #[derive(Deserialize)]
    struct Arquivo {
        lights: Vec<Lampada>,
    }
    Ok(json::<Arquivo>(onde, bytes)?.lights)
}
