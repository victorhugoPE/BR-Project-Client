//! `npcgrp.json`: a classe de cada NPC (auras, chamas, estouro de morte).
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Classe {
    /// `LineageMonster.goblin`.
    pub nome: String,
}

#[derive(Deserialize)]
struct Linha {
    #[serde(default)]
    npc_id: u32,
    #[serde(default, alias = "type")]
    class_name: String,
}

/// A tabela inteira (lista) ou a resumida que o servidor de arquivos entrega (mapa por id, com
/// `type`).
pub fn ler(json: &[u8]) -> Result<HashMap<u32, Classe>, serde_json::Error> {
    let linhas: Vec<Linha> = if json.trim_ascii_start().starts_with(b"[") {
        serde_json::from_slice(json)?
    } else {
        serde_json::from_slice::<HashMap<String, Linha>>(json)?
            .into_iter()
            .filter_map(|(id, l)| {
                Some(Linha {
                    npc_id: id.parse().ok()?,
                    ..l
                })
            })
            .collect()
    };
    Ok(linhas
        .into_iter()
        .map(|l| (l.npc_id, Classe { nome: l.class_name }))
        .collect())
}

/// Do `ferramentas/extrair_classes_de_npc.py`: npc_id -> classe, só dos que têm efeito.
pub const URL_DAS_CLASSES: &str = "/rs/dados/monstros/classes.json";

/// Põe na tabela as classes que o `npcgrp.json` resumido não traz. Sem o arquivo, nada muda.
pub fn completar(tabela: &mut HashMap<u32, Classe>, json: &[u8]) {
    let Ok(classes) = serde_json::from_slice::<HashMap<u32, String>>(json) else {
        return;
    };
    tabela.extend(classes.into_iter().map(|(id, nome)| (id, Classe { nome })));
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn lista_inteira_e_mapa_resumido() {
        let t = ler(br#"[{"npc_id":20003,"class_name":"LineageMonster.goblin",
            "mesh_name":"x"},{"npc_id":1}]"#)
        .unwrap();
        assert_eq!(t[&20003].nome, "LineageMonster.goblin");
        assert_eq!(t[&1].nome, "");
        let t = ler(br#"{"25035":{"mesh":"m","height":42,"type":"L2RaidBoss"}}"#).unwrap();
        assert_eq!(t[&25035].nome, "L2RaidBoss");
    }

    #[test]
    fn a_tabela_de_classes_completa_o_npcgrp_resumido() {
        let resumido =
            br#"{"29019":{"mesh":"antaras_m00"},"25035":{"mesh":"m","type":"L2RaidBoss"}}"#;
        let mut t = ler(resumido).unwrap();
        completar(
            &mut t,
            br#"{"29019":"LineageMonster.antaras","13018":"LineageNPC2.skill_dummy_00_a"}"#,
        );
        assert_eq!(t[&29019].nome, "LineageMonster.antaras");
        assert_eq!(t[&13018].nome, "LineageNPC2.skill_dummy_00_a");
        assert_eq!(t[&25035].nome, "L2RaidBoss");
    }

    /// Sem o arquivo (404, vazio ou corrompido) tudo como antes.
    #[test]
    fn sem_a_tabela_de_classes_nada_muda() {
        let antes = ler(br#"{"29019":{"mesh":"antaras_m00"}}"#).unwrap();
        for json in [&b""[..], b"<html>"] {
            let mut t = antes.clone();
            completar(&mut t, json);
            assert_eq!(t, antes);
        }
    }
}
