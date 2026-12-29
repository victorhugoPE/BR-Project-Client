//! `/audio/bindings.json` e as linhas de som das magias (`skillsound-binding.js`).
use crate::erro::ErroSom;
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Criatura {
    /// Volume e raio do `npcgrp`.
    pub v: Option<f32>,
    pub r: Option<f32>,
    /// Ataque, defesa (impacto na pele) e grito.
    #[serde(default)]
    pub a: Vec<usize>,
    #[serde(default)]
    pub d: Vec<usize>,
    #[serde(default)]
    pub m: Vec<usize>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Arma {
    #[serde(default)]
    pub h: Vec<usize>,
    pub e: Option<usize>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Banco {
    pub names: Vec<String>,
    pub npc: HashMap<String, Criatura>,
    pub weapon: HashMap<String, Arma>,
    #[serde(default, rename = "skillSoundRows")]
    pub linhas: HashMap<String, Vec<Value>>,
}

/// Grafias erradas do cliente original.
const APELIDOS: [(&str, &str); 3] = [
    ("skillsound2.antaras_creak", "skillsound2.antaras_crack"),
    (
        "skillsound4.doublewind_explotion",
        "skillsound4.doublewind_explosion",
    ),
    (
        "skillsound.fiend_wind_explotion",
        "skillsound2.fiend_wind_explotion",
    ),
];

#[derive(Debug, Clone, PartialEq)]
pub struct SomDeMagia {
    pub som: String,
    pub volume: f32,
    pub raio: f32,
}

/// `PlaySkillSound`: 1 conjuração, 2 tiro, 3 impacto.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fase {
    Conjuracao = 1,
    Tiro = 2,
    Impacto = 3,
}

impl Banco {
    pub fn carregar(json: &[u8]) -> Result<Self, ErroSom> {
        let mut b: Self =
            serde_json::from_slice(json).map_err(|e| ErroSom::Json("bindings.json", e))?;
        for n in &mut b.names {
            if let Some((_, certo)) = APELIDOS
                .iter()
                .find(|(errado, _)| n.eq_ignore_ascii_case(errado))
            {
                *n = (*certo).to_owned();
            }
        }
        Ok(b)
    }

    #[must_use]
    pub fn nomes(&self, indices: &[usize]) -> Vec<&str> {
        indices
            .iter()
            .filter_map(|&i| self.names.get(i).map(String::as_str))
            .collect()
    }

    /// Última linha do nível exato; senão a primeira de nível 1.
    fn linha(&self, id: u32, nivel: u32) -> Option<&Value> {
        let linhas = self.linhas.get(&id.to_string())?;
        let nivel_de = |l: &Value| l["level"].as_u64();
        linhas
            .iter()
            .rfind(|l| nivel_de(l) == Some(nivel.into()))
            .or_else(|| linhas.iter().find(|l| nivel_de(l) == Some(1)))
    }

    /// Todas as camadas preenchidas da fase. `None`: a linha está incompleta ou não existe.
    #[must_use]
    pub fn magia(&self, id: u32, nivel: u32, fase: Fase) -> Option<Vec<SomDeMagia>> {
        let camadas = self.linha(id, nivel)?["layers"]
            .as_array()
            .filter(|c| c.len() == 3)?;
        let mut saida = Vec::new();
        for c in camadas {
            let s = c.as_array().filter(|c| c.len() == 3)?[fase as usize - 1]
                .as_array()
                .filter(|s| s.len() == 3)?;
            let (volume, raio) = (s[1].as_f64()? as f32, s[2].as_f64()? as f32);
            if s[0].is_null() {
                continue;
            }
            let som = self
                .names
                .get(usize::try_from(s[0].as_u64()?).ok()?)?
                .clone();
            saida.push(SomDeMagia { som, volume, raio });
        }
        Some(saida)
    }

    /// A voz do personagem (tipos de malha 0 a 13), só na conjuração e no tiro.
    #[must_use]
    pub fn voz(&self, id: u32, nivel: u32, fase: Fase, tipo_de_malha: u8) -> Option<SomDeMagia> {
        let campo = match fase {
            Fase::Conjuracao => "castVoice",
            Fase::Tiro => "throwVoice",
            Fase::Impacto => return None,
        };
        let linha = self.linha(id, nivel)?;
        let banco = linha[campo]
            .as_array()
            .filter(|b| b.len() == 15 && tipo_de_malha <= 13)?;
        let nome = self
            .names
            .get(usize::try_from(banco[usize::from(tipo_de_malha)].as_u64()?).ok()?)?;
        (!nome.is_empty()).then_some(SomDeMagia {
            som: nome.clone(),
            volume: linha["voiceVolume"].as_f64()? as f32,
            raio: linha["voiceRadius"].as_f64()? as f32,
        })
    }
}

/// Tipo de malha da voz pelo modelo do jogador (`chargrp`).
#[must_use]
pub fn tipo_de_voz(modelo: &str) -> Option<u8> {
    const MODELOS: [&str; 14] = [
        "human_fighter_m",
        "human_fighter_f",
        "darkelf_m",
        "darkelf_f",
        "dwarf_m",
        "dwarf_f",
        "elf_m",
        "elf_f",
        "human_mystic_m",
        "human_mystic_f",
        "orc_fighter_m",
        "orc_fighter_f",
        "orc_mystic_m",
        "orc_mystic_f",
    ];
    MODELOS
        .iter()
        .position(|&m| m == modelo)
        .and_then(|i| u8::try_from(i).ok())
}
