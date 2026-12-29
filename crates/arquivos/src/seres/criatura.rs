//! NPC e monstro: `npcgrp.json` → manifesto de monstros → glTF (`entities.js`).
use super::monstros::{self, Monstros};
use super::tipos::{Criatura, Movimentos};
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::baixador::sha256_hex;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::transporte::Transporte;
use contratos::modelo::Modelo;
use glam::Vec3;
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;

const PASTA: &str = "/characters/monsters/";
const CLIPES: &str = "/rs/dados/monstros/clipes/";
const CLIPES_DE_JOGADOR: &str = "/rs/dados/jogadores/clipes/";
/// `mobskillanimgrp.dat`: NPC → magia → sequência.
const MAGIAS_DOS_NPCS: &str = "/gamedata/npcskillanim.json";
type MagiasDosNpcs = HashMap<u32, HashMap<u32, String>>;

#[derive(Deserialize)]
struct Manifesto {
    models: Vec<Entrada>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entrada {
    id: String,
    gltf: String,
    /// Movimento → sequência do jogo ("attack": "atk01").
    #[serde(default)]
    clips: HashMap<String, String>,
    #[serde(default)]
    clip_alias: HashMap<String, String>,
}

/// Nome da malha do NPC: o servidor manda `{id: {mesh}}`, o arquivo cru é uma lista.
fn malha_do_npc(tabela: &Value, npc: u32) -> Option<String> {
    let nome = match tabela {
        Value::Array(v) => v
            .iter()
            .find(|l| l["npc_id"].as_u64() == Some(u64::from(npc)))
            .and_then(|l| l["mesh_name"].as_str().or(l["mesh"].as_str())),
        v => v[npc.to_string()]["mesh"].as_str(),
    };
    let nome = nome.and_then(|n| n.rsplit('.').next()).unwrap_or("");
    if !nome.is_empty() {
        Some(nome.to_string())
    } else {
        // O porteiro sem malha do cliente anterior.
        (npc == 31103).then(|| "a_teleporter_FHuman_m00".to_string())
    }
}

/// `mapAnimations`: pelo pedaço do nome, na ordem do arquivo; sem achar, a primeira.
pub(super) fn movimentos(m: &Modelo) -> Movimentos {
    let nomes: Vec<&str> = m.animacoes.iter().map(|a| a.nome.as_str()).collect();
    let achar = |palavras: &[&str]| {
        nomes
            .iter()
            .find(|n| {
                let n = n.to_ascii_lowercase();
                palavras.iter().any(|p| n.contains(p))
            })
            .map(|n| (*n).to_string())
    };
    let primeiro = nomes.first().map(|n| (*n).to_string());
    let ou = |v: Option<String>| v.or_else(|| primeiro.clone());
    Movimentos {
        parado: ou(achar(&["idle", "wait", "stand"])),
        andar: ou(achar(&["walk"]).or_else(|| achar(&["run"]))),
        correr: ou(achar(&["run"]).or_else(|| achar(&["walk"]))),
        atacar: ou(achar(&["attack", "atk01", "atk", "hit"])),
        conjurar: ou(achar(&["sp_cast", "cast", "spwait", "magic", "special"])
            .or_else(|| achar(&["attack"]))),
        disparar: ou(achar(&["sp_shot", "shot", "spaction"]).or_else(|| achar(&["attack"]))),
        especial: ou(achar(&["special", "spwait", "social01"]).or_else(|| achar(&["attack"]))),
        apanhar: achar(&["hit", "damage", "flinch"]),
        morrer: ou(achar(&["die", "death", "dead"])),
        guarda: None,
        gestos: [(); 3].map(|()| nomes.contains(&"social").then(|| "social".to_string())),
        magias: HashMap::new(),
    }
}

/// Com o nome que a animação tem no modelo ou, se não está nele, o da sequência (clipes à parte).
fn magias_do_npc(
    tabela: &MagiasDosNpcs,
    npc: u32,
    sequencias: &HashMap<String, String>,
) -> HashMap<u32, String> {
    let nome = |s: &String| {
        let s = s.to_ascii_lowercase();
        sequencias.get(&s).cloned().unwrap_or(s)
    };
    tabela
        .get(&npc)
        .into_iter()
        .flatten()
        .map(|(&magia, s)| (magia, nome(s)))
        .collect()
}

fn sequencias(e: &Entrada, m: &Modelo) -> HashMap<String, String> {
    let existe = |n: &str| m.animacoes.iter().any(|a| a.nome == n);
    let mut saida = HashMap::new();
    for (nome, sequencia) in &e.clips {
        let anim = [Some(nome), e.clip_alias.get(nome)]
            .into_iter()
            .flatten()
            .find(|n| existe(n));
        if let Some(a) = anim {
            saida.insert(sequencia.to_ascii_lowercase(), a.clone());
        }
    }
    for a in &m.animacoes {
        saida
            .entry(a.nome.to_ascii_lowercase())
            .or_insert_with(|| a.nome.clone());
    }
    saida
}

impl<T: Transporte + 'static> Arquivos<T> {
    pub async fn carregar_criatura(
        &self,
        npc: u32,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Criatura, Erro> {
        let manifesto = self
            .pacote
            .catalogo::<Manifesto>(&format!("{PASTA}manifest.json"), c)
            .await?;
        let tabela = self
            .pacote
            .catalogo::<Value>("/gamedata/npcgrp.json", c)
            .await?;
        let malha = malha_do_npc(&tabela, npc)
            .ok_or_else(|| Erro::NaoEncontrado(format!("malha do NPC {npc}")))?;
        let entrada = manifesto
            .models
            .iter()
            .find(|e| e.id == malha)
            .or_else(|| {
                manifesto
                    .models
                    .iter()
                    .find(|e| e.id.eq_ignore_ascii_case(&malha))
            })
            .ok_or_else(|| Erro::NaoEncontrado(format!("modelo {malha}")))?;
        // Tabela opcional: sem ela, escala 1. A do cliente anterior (`npcvisual.json`) nunca foi publicada.
        let tabela = match self.pacote.catalogo::<Monstros>(monstros::URL, c).await {
            Ok(m) => m,
            Err(Erro::Cancelado) => return Err(Erro::Cancelado),
            Err(_) => std::rc::Rc::default(),
        };
        let modelo = self
            .modelo(&format!("{PASTA}{}", entrada.gltf), p, c)
            .await?;
        let nomes = modelo
            .materiais
            .iter()
            .filter_map(|m| m.textura.clone())
            .collect();
        let (texturas, faltando) = self.texturas_de(nomes, false, p, c).await?;
        let sequencias = sequencias(entrada, &modelo);
        let mut movimentos = movimentos(&modelo);
        tabela.nos_movimentos(npc, &sequencias, &mut movimentos);
        // Opcional: sem ela, o golpe comum como antes.
        match self
            .pacote
            .catalogo::<MagiasDosNpcs>(MAGIAS_DOS_NPCS, c)
            .await
        {
            Ok(t) => movimentos.magias = magias_do_npc(&t, npc, &sequencias),
            Err(Erro::Cancelado) => return Err(Erro::Cancelado),
            Err(_) => {}
        }
        Ok(Criatura {
            id_modelo: entrada.id.clone(),
            movimentos,
            sequencias,
            modelo,
            escala: Vec3::splat(tabela.escala(npc)),
            texturas,
            faltando,
        })
    }

    /// Guarda e gestos que o glTF do monstro não traz (`extrair_clipes_dos_monstros.py`); só ossos.
    /// `None` sem os arquivos ou quando o modelo já tem tudo.
    pub async fn clipes_do_npc(
        &self,
        npc: u32,
        c: &Cancelamento,
    ) -> Result<Option<Arc<Modelo>>, Erro> {
        let tabela = self
            .pacote
            .catalogo::<Value>("/gamedata/npcgrp.json", c)
            .await?;
        let Some(malha) = malha_do_npc(&tabela, npc) else {
            return Ok(None);
        };
        self.clipes_de(CLIPES, &malha, c).await
    }

    /// Nadar, boiar e levantar da morte (`extrair_clipes_dos_jogadores.py`).
    pub async fn clipes_do_jogador(
        &self,
        id_modelo: &str,
        c: &Cancelamento,
    ) -> Result<Option<Arc<Modelo>>, Erro> {
        self.clipes_de(CLIPES_DE_JOGADOR, id_modelo, c).await
    }

    async fn clipes_de(
        &self,
        pasta: &str,
        id: &str,
        c: &Cancelamento,
    ) -> Result<Option<Arc<Modelo>>, Erro> {
        let indice = match self
            .pacote
            .catalogo::<HashMap<String, Value>>(&format!("{pasta}index.json"), c)
            .await
        {
            Ok(i) => i,
            Err(Erro::Http { status: 404, .. }) => return Ok(None),
            Err(e) => return Err(e),
        };
        let Some((modelo, clipes)) = indice.iter().find(|(m, _)| m.eq_ignore_ascii_case(id)) else {
            return Ok(None);
        };
        // O servidor entrega `.gltf` como imutável: lista de clipes nova, endereço novo.
        let versao = sha256_hex(clipes.to_string().as_bytes());
        let url = format!("{pasta}{modelo}.gltf?v={}", &versao[..16]);
        self.modelo(&url, Prioridade::P2, c).await.map(Some)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use contratos::modelo::Animacao;

    #[test]
    fn movimentos_como_no_referencia() {
        let m = Modelo {
            animacoes: ["Wait", "run", "atk01", "death", "social"]
                .map(|n| Animacao {
                    nome: n.into(),
                    ..Animacao::default()
                })
                .to_vec(),
            ..Modelo::default()
        };
        let v = movimentos(&m);
        assert_eq!(v.parado.as_deref(), Some("Wait"));
        assert_eq!(v.andar.as_deref(), Some("run"));
        assert_eq!(v.atacar.as_deref(), Some("atk01"));
        assert_eq!(v.morrer.as_deref(), Some("death"));
        assert_eq!(v.conjurar.as_deref(), Some("Wait"));
        assert_eq!(v.apanhar, None);
    }

    #[test]
    fn malha_pelos_dois_formatos() {
        let compacto: Value = serde_json::from_str(r#"{"20001":{"mesh":"gremlin_m00"}}"#).unwrap();
        let cru: Value =
            serde_json::from_str(r#"[{"npc_id":20001,"mesh_name":"LineageMonsters.gremlin_m00"}]"#)
                .unwrap();
        for t in [compacto, cru] {
            assert_eq!(malha_do_npc(&t, 20001).as_deref(), Some("gremlin_m00"));
            assert_eq!(malha_do_npc(&t, 1), None);
        }
    }
}
