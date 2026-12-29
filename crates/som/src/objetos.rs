//! Sons das coisas do mundo: item caindo (`dropmesh.json`) e portas (`doors.json`).
use crate::erro::ErroSom;
use contratos::medidas::l2_para_cena;
use glam::Vec3;
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Default)]
pub struct Quedas {
    /// Item → (animação de queda, som). Item sem malha não entra: o cliente anterior não toca nada por ele.
    itens: HashMap<i32, (i32, Option<String>)>,
}

impl Quedas {
    pub fn carregar(json: &[u8]) -> Result<Self, ErroSom> {
        #[derive(Deserialize)]
        struct Linha {
            #[serde(default)]
            m: Vec<usize>,
            #[serde(default)]
            at: i32,
            s: Option<usize>,
        }
        #[derive(Deserialize)]
        struct Tabela {
            #[serde(default)]
            items: HashMap<String, Linha>,
            #[serde(default)]
            sounds: Vec<String>,
        }
        let t: Tabela =
            serde_json::from_slice(json).map_err(|e| ErroSom::Json("dropmesh.json", e))?;
        let itens = t
            .items
            .into_iter()
            .filter(|(_, l)| !l.m.is_empty())
            .filter_map(|(id, l)| {
                let som = l.s.and_then(|i| t.sounds.get(i).cloned());
                Some((id.parse().ok()?, (l.at, som)))
            })
            .collect();
        Ok(Self { itens })
    }

    #[must_use]
    pub fn item(&self, id: i32) -> Option<(i32, Option<&str>)> {
        self.itens.get(&id).map(|(at, s)| (*at, s.as_deref()))
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct SonsDaPorta {
    pub opening: Option<String>,
    pub opened: Option<String>,
    pub closing: Option<String>,
    pub closed: Option<String>,
    /// O `doors.json` tem listas com `null` (porta sem aquele som).
    pub damage: Vec<Option<String>>,
    pub broken: Vec<Option<String>>,
}

#[derive(Debug, Clone)]
pub struct Porta {
    pub pos: Vec3,
    pub movimento_s: f32,
    pub sons: SonsDaPorta,
}

#[derive(Debug, Default)]
pub struct Portas {
    portas: HashMap<i32, Porta>,
}

impl Portas {
    pub fn carregar(json: &[u8]) -> Result<Self, ErroSom> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase", default)]
        #[derive(Default)]
        struct Linha {
            position: [f32; 3],
            move_time: Option<f32>,
            sounds: Option<SonsDaPorta>,
        }
        #[derive(Deserialize)]
        struct Tabela {
            #[serde(default)]
            doors: HashMap<String, Linha>,
        }
        let t: Tabela = serde_json::from_slice(json).map_err(|e| ErroSom::Json("doors.json", e))?;
        let portas = t
            .doors
            .into_iter()
            .filter_map(|(id, l)| {
                let [x, y, z] = l.position;
                let porta = Porta {
                    pos: l2_para_cena(x, y, z),
                    movimento_s: l.move_time.unwrap_or(1.0).max(0.05),
                    sons: l.sounds?,
                };
                Some((id.parse().ok()?, porta))
            })
            .collect();
        Ok(Self { portas })
    }

    #[must_use]
    pub fn porta(&self, id: i32) -> Option<&Porta> {
        self.portas.get(&id)
    }
}
