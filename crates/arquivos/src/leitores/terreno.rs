//! Alturas, bordas e desenho dos triângulos do chão (`editor/world/js/terrain-surface.js`).
use crate::erro::{Erro, json};
use bytes::Bytes;
use serde::Deserialize;

#[derive(Debug, Clone, Default)]
pub struct Bordas {
    /// Alturas já em L2, tiradas do mapa vizinho; `None` se não há vizinho.
    pub leste: Option<Vec<f32>>,
    pub sul: Option<Vec<f32>>,
    pub sudeste: Option<f32>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Transformacao {
    pub origem_z: f32,
    pub escala_z: f32,
}

#[derive(Debug, Clone)]
pub struct Terreno {
    pub lado: usize,
    pub origem: [f32; 3],
    pub espacamento: f32,
    pub escala_altura: f32,
    /// `lado * lado` amostras, linha = Y, cada uma u16 little-endian.
    pub alturas: Bytes,
    pub bordas: Bordas,
    /// Um bit por quadrado (linha a linha): 1 aparece. `None`: todos aparecem.
    pub visivel: Option<Vec<u32>>,
    /// Um bit por quadrado: 1 corta na diagonal b-c, 0 na a-d. `None`: sempre b-c.
    pub diagonal_bc: Option<Vec<u32>>,
    pub transformacao: Option<Transformacao>,
}

fn bit(palavras: Option<&Vec<u32>>, i: usize) -> bool {
    palavras
        .and_then(|p| p.get(i / 32))
        .is_none_or(|w| (w >> (i % 32)) & 1 == 1)
}

impl Terreno {
    #[must_use]
    pub fn amostra(&self, x: usize, y: usize) -> u16 {
        let i = (y * self.lado + x) * 2;
        self.alturas
            .get(i..i + 2)
            .and_then(|b| b.try_into().ok())
            .map_or(32768, u16::from_le_bytes)
    }

    #[must_use]
    pub fn altura_l2(&self, amostra: u16) -> f32 {
        match self.transformacao {
            Some(t) => (f32::from(amostra) - t.origem_z) * t.escala_z,
            None => self.origem[2] + (f32::from(amostra) - 32768.0) * self.escala_altura,
        }
    }

    #[must_use]
    pub fn quadrado_visivel(&self, x: usize, y: usize) -> bool {
        x + 1 >= self.lado || y + 1 >= self.lado || bit(self.visivel.as_ref(), y * self.lado + x)
    }

    #[must_use]
    pub fn corta_bc(&self, x: usize, y: usize) -> bool {
        bit(self.diagonal_bc.as_ref(), y * self.lado + x)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArquivoBordas {
    format: String,
    grid_size: usize,
    east: Option<Vec<f32>>,
    south: Option<Vec<f32>>,
    southeast: Option<f32>,
    #[serde(default)]
    provenance: serde_json::Value,
}

#[derive(Deserialize)]
struct Mapa {
    words: Vec<u32>,
}

#[derive(Deserialize)]
struct Mapas {
    visibility: Option<Mapa>,
    #[serde(rename = "edgeTurn")]
    edge_turn: Option<Mapa>,
}

#[derive(Deserialize)]
struct Convencoes {
    status: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArquivoTopologia {
    format: String,
    grid_size: usize,
    bitmaps: Mapas,
    conventions: Convencoes,
}

/// Lê o heightmap e, quando existem, as bordas e a topologia.
pub fn abrir(
    onde: &str,
    cena: &crate::leitores::cena::Cena,
    alturas: Bytes,
    bordas: Option<&[u8]>,
    topologia: Option<&[u8]>,
) -> Result<Terreno, Erro> {
    let lado = cena.grid_size;
    if alturas.len() != lado * lado * 2 {
        return Err(Erro::formato(onde, "heightmap de tamanho errado"));
    }
    let mut t = Terreno {
        lado,
        origem: cena.origin,
        espacamento: cena.spacing,
        escala_altura: cena.height_scale,
        alturas,
        bordas: Bordas::default(),
        visivel: None,
        diagonal_bc: None,
        transformacao: None,
    };
    if let Some(dados) = bordas {
        let nome = format!("{onde} (bordas)");
        let a: ArquivoBordas = json(&nome, dados)?;
        let certa = |v: &Option<Vec<f32>>| v.as_ref().is_none_or(|v| v.len() == lado);
        if a.format != "l2-terrain-edges-v1"
            || a.grid_size != lado
            || !certa(&a.east)
            || !certa(&a.south)
        {
            return Err(Erro::formato(nome, "bordas não batem com o mapa"));
        }
        let ht = &a.provenance["center"]["heightTransform"];
        let numero = |v: &serde_json::Value| v.as_f64().map(|v| v as f32);
        t.transformacao = numero(&ht["origin"][2])
            .zip(numero(&ht["axes"][2][2]))
            .map(|(origem_z, escala_z)| Transformacao { origem_z, escala_z });
        t.bordas = Bordas {
            leste: a.east,
            sul: a.south,
            sudeste: a.southeast,
        };
    }
    if let Some(dados) = topologia {
        let nome = format!("{onde} (topologia)");
        let a: ArquivoTopologia = json(&nome, dados)?;
        let palavras = |m: Option<Mapa>| {
            m.map(|m| m.words)
                .filter(|w| w.len() == (lado * lado).div_ceil(32))
        };
        let nativa = a.conventions.status == "native-topology-verified";
        if nativa || a.conventions.status == "visibility-verified" {
            if a.format != "ue2-terrain-topology-v1" || a.grid_size != lado {
                return Err(Erro::formato(nome, "topologia não bate com o mapa"));
            }
            t.visivel = palavras(a.bitmaps.visibility);
            if nativa {
                t.diagonal_bc = palavras(a.bitmaps.edge_turn);
            }
            if t.visivel.is_none() || (nativa && t.diagonal_bc.is_none()) {
                return Err(Erro::formato(nome, "mapa de bits incompleto"));
            }
        }
    }
    Ok(t)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::leitores::cena::Cena;

    #[test]
    fn alturas_e_bits() {
        let cena = Cena::ler("c", br#"{"tile":"1_1","gridSize":2,"origin":[0,0,100]}"#).unwrap();
        let mut h = 32768u16.to_le_bytes().to_vec();
        h.extend([0, 0, 0, 0, 0, 0]);
        let t = abrir("h", &cena, h.into(), None, None).unwrap();
        assert!((t.altura_l2(t.amostra(0, 0)) - 100.0).abs() < 1e-4);
        assert!(t.quadrado_visivel(0, 0) && t.corta_bc(0, 0));
        assert!(abrir("h", &cena, Bytes::from_static(&[1, 2]), None, None).is_err());
    }
}
