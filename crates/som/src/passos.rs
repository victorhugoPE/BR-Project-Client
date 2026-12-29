//! Passos: os `AnimNotify` de cada animação (`stepnotify.json`) e o chão de baixo (`steps.js`).
use crate::erro::ErroSom;
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Deserialize)]
pub struct Passada {
    pub u: f32,
    pub volume: f32,
    pub radius: f32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Clipe {
    pub gait: String,
    pub steps: Vec<Passada>,
}

#[derive(Debug, Deserialize)]
struct Peao {
    clips: HashMap<String, Clipe>,
}

/// `banco` (land, water, actor...) para marcha (run, walk) para os sons.
type Bancos = HashMap<String, HashMap<String, Vec<String>>>;

#[derive(Debug, Default, Deserialize)]
pub struct Passos {
    banks: Bancos,
    pawns: HashMap<String, Peao>,
}

/// O chão sob os pés.
#[derive(Debug, Clone, PartialEq)]
pub enum Chao<'a> {
    Terra,
    Agua,
    /// Objeto do mapa com banco próprio (`steps.json`).
    Objeto(&'a [String]),
}

impl Passos {
    pub fn carregar(json: &[u8]) -> Result<Self, ErroSom> {
        serde_json::from_slice(json).map_err(|e| ErroSom::Json("stepnotify.json", e))
    }

    #[must_use]
    pub fn clipe(&self, modelo: &str, animacao: &str) -> Option<&Clipe> {
        self.pawns.get(modelo)?.clips.get(animacao)
    }

    #[must_use]
    pub fn sons<'a>(&'a self, chao: &Chao<'a>, marcha: &str) -> &'a [String] {
        let banco = match chao {
            Chao::Objeto(r) => return r,
            Chao::Terra => "land",
            Chao::Agua => "water",
        };
        self.banks
            .get(banco)
            .and_then(|b| b.get(marcha))
            .map_or(&[], Vec::as_slice)
    }
}

/// O passo foi cruzado entre a fase anterior e a atual da animação (0 a 1, com volta).
#[must_use]
pub fn cruzou(u: f32, antes: f32, agora: f32) -> bool {
    if agora == antes {
        false
    } else if agora < antes {
        u > antes || u <= agora
    } else {
        u > antes && u <= agora
    }
}
