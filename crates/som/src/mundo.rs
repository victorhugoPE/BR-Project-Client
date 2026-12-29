//! Ambiente pela distância e hora, música pela zona (`worldaudio.js`, `assets/world/<mapa>/audio.json`).
use crate::erro::ErroSom;
use crate::regras::{DE_DIA, DE_NOITE, RAIO_PADRAO, VOLUME_PADRAO, ambiente_ativo};
use contratos::medidas::l2_para_cena;
use glam::Vec3;
use serde_json::Value;

pub const MAXIMO_AO_VIVO: usize = 16;
pub const HISTERESE: f32 = 1.15;
pub const FADE_DIA_NOITE_S: f32 = 3.0;

#[derive(Debug, Clone)]
pub struct Emissor {
    pub chave: String,
    pub som: String,
    pub pos: Vec3,
    pub raio: f32,
    pub volume: f32,
    pub tipo: i64,
}

#[derive(Debug, Clone)]
pub struct Zona {
    pub musicas: Vec<String>,
    min: Vec3,
    max: Vec3,
}

#[derive(Debug, Default)]
pub struct Mapa {
    pub emissores: Vec<Emissor>,
    pub zonas: Vec<Zona>,
}

fn ponto(v: &Value) -> Vec3 {
    let f = |i: usize| v[i].as_f64().unwrap_or(0.0) as f32;
    l2_para_cena(f(0), f(1), f(2))
}

impl Mapa {
    pub fn carregar(nome: &str, json: &[u8]) -> Result<Self, ErroSom> {
        let v: Value = serde_json::from_slice(json).map_err(|e| ErroSom::Json("audio.json", e))?;
        let emissores = v["ambient"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
            .filter_map(|(i, a)| {
                Some(Emissor {
                    chave: format!("{nome}:{i}"),
                    som: a["sound"].as_str()?.to_owned(),
                    pos: ponto(&a["position"]),
                    raio: a["radius"].as_f64().map_or(RAIO_PADRAO, |v| v as f32),
                    volume: a["volume"].as_f64().map_or(VOLUME_PADRAO, |v| v as f32),
                    tipo: a["type"].as_i64().unwrap_or(0),
                })
            })
            .collect();
        let zonas = v["music"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| {
                let mut musicas: Vec<String> = m["songs"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|s| s.as_str().map(str::to_owned))
                    .collect();
                if musicas.is_empty() {
                    musicas.extend(m["song"].as_str().map(str::to_owned));
                }
                let limites = m.get("bounds").filter(|b| b.is_object())?;
                let (a, b) = (ponto(&limites["min"]), ponto(&limites["max"]));
                (!musicas.is_empty()).then(|| Zona {
                    musicas,
                    min: a.min(b),
                    max: a.max(b),
                })
            })
            .collect();
        Ok(Self { emissores, zonas })
    }

    /// A menor caixa que contém o ponto; a altura não conta.
    #[must_use]
    pub fn zona_em(&self, p: Vec3) -> Option<usize> {
        self.zonas
            .iter()
            .enumerate()
            .filter(|(_, z)| p.x >= z.min.x && p.x <= z.max.x && p.z >= z.min.z && p.z <= z.max.z)
            .min_by(|(_, a), (_, b)| {
                let area = |z: &Zona| (z.max.x - z.min.x) * (z.max.z - z.min.z);
                area(a).total_cmp(&area(b))
            })
            .map(|(i, _)| i)
    }

    /// Índices dos emissores que devem soar: os mais perto, com folga para os que já soam.
    #[must_use]
    pub fn querem(&self, p: Vec3, hora: f32, sons_de_noite: bool, vivos: &[String]) -> Vec<usize> {
        let dia = ambiente_ativo(DE_DIA, hora, sons_de_noite);
        let noite = ambiente_ativo(DE_NOITE, hora, sons_de_noite);
        let mut lista: Vec<(usize, f32)> = self
            .emissores
            .iter()
            .enumerate()
            .filter(|(_, e)| !(e.tipo == DE_DIA && !dia || e.tipo == DE_NOITE && !noite))
            .filter_map(|(i, e)| {
                let d = e.pos.distance(p);
                let folga = if vivos.contains(&e.chave) {
                    HISTERESE
                } else {
                    1.0
                };
                // O cliente anterior usa o raio em metros sem o piso de 1 m aqui.
                (d <= e.raio * 0.5 * folga).then_some((i, d))
            })
            .collect();
        lista.sort_by(|a, b| a.1.total_cmp(&b.1));
        lista.truncate(MAXIMO_AO_VIVO);
        lista.into_iter().map(|(i, _)| i).collect()
    }
}
