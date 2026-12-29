//! Regras de armadura e de enfeite de cabeça (`armor.js`, `hair-accessory.js`). Só contas.
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
pub struct PorModelo {
    #[serde(default)]
    pub meshes: Vec<String>,
    #[serde(default)]
    pub textures: Vec<Option<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub slot: String,
    #[serde(default)]
    pub by_model: HashMap<String, PorModelo>,
}

#[derive(Deserialize)]
pub struct Tabela {
    pub items: HashMap<String, Item>,
}

impl Tabela {
    /// O item para este corpo, se tem malha.
    pub fn para(&self, item: i32, modelo: &str) -> Option<(&Item, &PorModelo)> {
        let linha = self.items.get(&item.to_string())?;
        let por = linha.by_model.get(modelo)?;
        (!por.meshes.is_empty()).then_some((linha, por))
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct Encaixe {
    pub bone: Option<String>,
    pub position: [f32; 3],
    pub quaternion: [f32; 4],
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MalhaDeArmadura {
    pub gltf: String,
    pub attach: Option<Encaixe>,
    #[serde(default)]
    pub loc_by_style: Vec<Option<Encaixe>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TexturaDeArmadura {
    pub png: String,
    pub alpha_mode: Option<String>,
    pub alpha_cutoff: Option<f32>,
}

#[derive(Debug, Default, Deserialize)]
pub struct TabelaDeCabelo {
    #[serde(default)]
    pub ah: Vec<Vec<i32>>,
    #[serde(default)]
    pub bh: Vec<Vec<i32>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Cabelo {
    pub head_bone: Option<String>,
    pub model_groups: Vec<String>,
    pub hair_tables: HashMap<String, TabelaDeCabelo>,
    pub replacement_hair: HashMap<String, HashMap<String, String>>,
    pub replacement_hair_textures: HashMap<String, HashMap<String, String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifesto {
    pub meshes: HashMap<String, MalhaDeArmadura>,
    pub textures: HashMap<String, TexturaDeArmadura>,
    pub hair_accessory: Option<Cabelo>,
}

/// Os nomes do armorgrp nem sempre têm a caixa certa.
pub fn procurar<'a, V>(mapa: &'a HashMap<String, V>, nome: &str) -> Option<&'a V> {
    mapa.get(nome).or_else(|| {
        mapa.iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(nome))
            .map(|(_, v)| v)
    })
}

/// "MFighter_m001_u" → "_u".
pub fn sufixo(nome: &str) -> Option<String> {
    let (_, s) = nome.rsplit_once('_')?;
    (!s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        .then(|| format!("_{}", s.to_ascii_lowercase()))
}

/// Tipo do cabelo sob um chapéu: os dois dígitos depois do primeiro "_m0".
fn tipo_de_cabelo(malha: &str) -> u32 {
    malha
        .find("_m0")
        .and_then(|i| malha.get(i + 3..i + 5))
        .filter(|d| d.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|d| d.parse().ok())
        .unwrap_or(0)
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct PlanoDeCabelo {
    pub esconder_frente: bool,
    pub esconder_tras: bool,
    pub trocar_tras: Option<String>,
    pub numero_tras: i32,
}

/// O que o cabelo faz enquanto o enfeite do lugar 17 está vestido (estilo 0, o do glTF).
pub fn plano_de_cabelo(regras: &Cabelo, modelo: &str, chapeu: Option<&str>) -> PlanoDeCabelo {
    let partes = |malha: Option<&str>| {
        let tipo = malha.map_or(0, tipo_de_cabelo);
        let tabelas = &regras.hair_tables;
        let tabela = if tipo >= 1 {
            tabelas.get(&tipo.to_string())
        } else {
            tabelas.get("default").or_else(|| tabelas.get("0"))
        };
        let grupo = regras.model_groups.iter().position(|m| m == modelo);
        let (Some(t), Some(g)) = (tabela, grupo) else {
            return (-1, -1);
        };
        let em = |l: &Vec<Vec<i32>>| l.get(g).and_then(|l| l.first()).copied().unwrap_or(-1);
        (em(&t.ah), em(&t.bh))
    };
    let (base, com) = (partes(None), partes(chapeu));
    let mut plano = PlanoDeCabelo {
        esconder_frente: base.0 >= 0 && com.0 != base.0,
        numero_tras: com.1,
        ..PlanoDeCabelo::default()
    };
    if base.1 >= 0 && com.1 != base.1 {
        plano.esconder_tras = true;
        if com.1 >= 0 {
            plano.trocar_tras = regras
                .replacement_hair
                .get(modelo)
                .and_then(|m| m.get(&com.1.to_string()))
                .cloned();
        }
    }
    plano
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn sufixos_e_tipo_de_cabelo() {
        assert_eq!(sufixo("Fighter.MFighter_m001_u").as_deref(), Some("_u"));
        assert_eq!(sufixo("semsufixo"), None);
        assert_eq!(tipo_de_cabelo("x.MFighter_m012_cap"), 12);
        assert_eq!(tipo_de_cabelo("chapeu"), 0);
    }

    #[test]
    fn chapeu_esconde_a_franja() {
        let regras = Cabelo {
            model_groups: vec!["m".into()],
            hair_tables: HashMap::from([
                (
                    "0".into(),
                    TabelaDeCabelo {
                        ah: vec![vec![0]],
                        bh: vec![vec![0]],
                    },
                ),
                (
                    "1".into(),
                    TabelaDeCabelo {
                        ah: vec![vec![-1]],
                        bh: vec![vec![0]],
                    },
                ),
            ]),
            ..Cabelo::default()
        };
        let p = plano_de_cabelo(&regras, "m", Some("x_m001_cap"));
        assert!(p.esconder_frente && !p.esconder_tras);
        assert_eq!(
            plano_de_cabelo(&regras, "m", None),
            PlanoDeCabelo::default()
        );
    }
}
