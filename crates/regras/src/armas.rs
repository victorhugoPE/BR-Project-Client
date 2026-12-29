//! Habilidade que pede uma arma (cliente anterior `weapongate.js`): sem a arma ou o escudo certos, o clique
//! não faz nada. As tabelas são `skillweapons.json` e `itemtypes.json`, que a página entrega.
use rede::mensagem::ItemDoInventario;
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap};

/// Máscaras `bodyPart` (servidor `Item.java`).
const MAO_DIREITA: i32 = 0x0080;
const MAO_ESQUERDA: i32 = 0x0100;
const DUAS_MAOS: i32 = 0x4000;

#[derive(Debug, thiserror::Error)]
pub enum ErroArmas {
    #[error("tabela de armas inválida: {0}")]
    Json(#[from] serde_json::Error),
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Habilidades {
    weapons: HashMap<String, Vec<String>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Tipos {
    weapon: HashMap<String, String>,
    shield: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Default)]
pub struct PortaoDeArma {
    habilidades: Habilidades,
    tipos: Tipos,
    itens: BTreeMap<i32, ItemDoInventario>,
}

impl PortaoDeArma {
    pub fn carregar(&mut self, habilidades: &str, itens: &str) -> Result<(), ErroArmas> {
        self.habilidades = serde_json::from_str(habilidades)?;
        self.tipos = serde_json::from_str(itens)?;
        Ok(())
    }

    /// Fim da sessão: o inventário some, as tabelas ficam.
    pub fn limpar(&mut self) {
        self.itens.clear();
    }

    pub fn inventario(&mut self, itens: &[ItemDoInventario]) {
        self.itens = itens.iter().map(|i| (i.object_id, i.clone())).collect();
    }

    pub fn mudou(&mut self, itens: &[ItemDoInventario]) {
        for i in itens {
            if i.change == "remove" {
                self.itens.remove(&i.object_id);
            } else {
                self.itens.insert(i.object_id, i.clone());
            }
        }
    }

    /// Tipo da arma de um item (`BOW`, `SWORD`...).
    #[must_use]
    pub fn tipo(&self, item_id: i32) -> Option<&str> {
        self.tipos
            .weapon
            .get(&item_id.to_string())
            .map(String::as_str)
    }

    /// Sem exigência na tabela (ou sem tabela), sempre pode.
    #[must_use]
    pub fn permite(&self, skill_id: i32) -> bool {
        let pede = self.habilidades.weapons.get(&skill_id.to_string());
        let Some(pede) = pede.filter(|p| !p.is_empty()) else {
            return true;
        };
        self.itens.values().filter(|i| i.equipped).any(|i| {
            let item = i.item_id.to_string();
            if i.slot & (MAO_DIREITA | DUAS_MAOS) != 0 {
                self.tipos
                    .weapon
                    .get(&item)
                    .is_some_and(|t| pede.contains(t))
            } else {
                i.slot & MAO_ESQUERDA != 0
                    && self.tipos.shield.contains_key(&item)
                    && pede.iter().any(|p| p == "SHIELD")
            }
        })
    }
}
