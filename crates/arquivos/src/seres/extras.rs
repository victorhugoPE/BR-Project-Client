//! Montarias, cúbicos, efeitos de NPC e a aparência com que cada classe nasce
//! (`mount.js`, `cubics.js`, `npc-effects.js`, `charcreate-screen.js`).
use super::tipos::{Aparencia, Criatura};
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::transporte::Transporte;
use serde::Deserialize;
use std::collections::HashMap;

/// Osso da montaria onde o corpo do cavaleiro é preso, sem deslocamento.
pub const OSSO_DA_MONTARIA: &str = "Bone15";

/// Clipe de pose do cavaleiro; só strider (1) e wyvern (2) existem no Interlude.
#[must_use]
pub fn clipe_do_cavaleiro(tipo: i32) -> Option<&'static str> {
    match tipo {
        1 => Some("riderStrider"),
        2 => Some("riderWyvern"),
        _ => None,
    }
}

#[derive(Debug, Clone)]
pub struct Montaria {
    pub criatura: Criatura,
    /// Animação do corpo do cavaleiro enquanto montado.
    pub clipe_cavaleiro: &'static str,
}

/// Classe de efeito (`LineageEffect`) de um cúbico. No máximo 4 ao mesmo tempo.
#[must_use]
pub fn efeito_do_cubico(id: i32) -> Option<&'static str> {
    Some(match id {
        1 => "s_u013_a",
        2 => "s_u013_d",
        3 => "s_u013_c",
        4 | 6 => "s_u013_e",
        5 | 7 => "s_u013_b",
        8 => "s_u013_d",
        9 => "e_u096_cubic",
        _ => return None,
    })
}

/// Classe inicial (`fighter`/`mystic` da tela de criação); anão não tem místico.
#[must_use]
pub fn classe_inicial(raca: i32, mistico: bool) -> Option<i32> {
    let (lutador, mago) = match raca {
        0 => (0, Some(10)),
        1 => (18, Some(25)),
        2 => (31, Some(38)),
        3 => (44, Some(49)),
        4 => (53, None),
        _ => return None,
    };
    if mistico { mago } else { Some(lutador) }
}

/// Como o personagem recém-criado aparece (equipamento inicial real do servidor).
#[must_use]
pub fn aparencia_inicial(raca: i32, sexo: u8, mistico: bool) -> Option<Aparencia> {
    let classe = classe_inicial(raca, mistico)?;
    let (peito, pernas) = if mistico { (425, 461) } else { (1146, 1147) };
    let (luvas, mao_direita) = match raca {
        3 => (2368, 0),
        4 => (0, 2370),
        _ if mistico => (0, 6),
        _ => (0, 2369),
    };
    Some(Aparencia {
        raca,
        classe,
        sexo,
        peito,
        pernas,
        luvas,
        mao_direita,
        ..Aparencia::default()
    })
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct EfeitoDeNpc {
    pub fx: String,
    /// "PostBeginPlay", "NotifyDie", "Tick", "AnimBegin"...
    pub event: String,
    pub bone: Option<String>,
    /// UE: frente, direita, cima.
    pub offset: Option<[f32; 3]>,
    pub scale: Option<f32>,
    pub cond: Option<String>,
    /// AnimBegin: sequências em que o efeito não toca.
    pub not_seqs: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EstadoDeAnimacao {
    #[serde(default)]
    pub seqs: Vec<String>,
    #[serde(default, rename = "else")]
    pub senao: bool,
    pub value: i32,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct TabelaDeEfeitos {
    classes: HashMap<String, Vec<EfeitoDeNpc>>,
    anim_states: HashMap<String, Vec<EstadoDeAnimacao>>,
    deco: HashMap<String, Vec<EfeitoDeNpc>>,
}

/// O que toca num NPC (`planFor`).
#[derive(Debug, Clone, Default)]
pub struct PlanoDeEfeitos {
    pub ao_nascer: Vec<EfeitoDeNpc>,
    pub ao_morrer: Vec<EfeitoDeNpc>,
    /// Trocam conforme a animação (`estados`).
    pub por_estado: Vec<EfeitoDeNpc>,
    pub estados: Vec<EstadoDeAnimacao>,
    pub por_animacao: Vec<EfeitoDeNpc>,
    /// Do `npcgrp`, pelo id: valem sempre.
    pub enfeites: Vec<EfeitoDeNpc>,
}

fn planejar(t: &TabelaDeEfeitos, classe: Option<&str>, npc: u32) -> PlanoDeEfeitos {
    let mut p = PlanoDeEfeitos {
        enfeites: t.deco.get(&npc.to_string()).cloned().unwrap_or_default(),
        ..PlanoDeEfeitos::default()
    };
    let chave = classe.and_then(|c| t.classes.keys().find(|k| k.eq_ignore_ascii_case(c)));
    let Some(chave) = chave else { return p };
    let estados = t.anim_states.get(chave);
    for r in &t.classes[chave] {
        let cond = r.cond.as_deref().unwrap_or("");
        match r.event.as_str() {
            "PostSetPawnResource" | "PostBeginPlay" => p.ao_nascer.push(r.clone()),
            "NotifyDie" => p.ao_morrer.push(r.clone()),
            "Tick" if estados.is_some() && (cond.contains("CurType") || cond == "else") => {
                p.por_estado.push(r.clone());
            }
            "AnimBegin" if r.not_seqs.is_some() => p.por_animacao.push(r.clone()),
            _ => {}
        }
    }
    if !p.por_estado.is_empty() {
        p.estados = estados.cloned().unwrap_or_default();
    }
    p
}

impl<T: Transporte + 'static> Arquivos<T> {
    /// `tipo` e `npc` vêm do servidor. `None` para tipo que o Interlude não monta.
    pub async fn carregar_montaria(
        &self,
        tipo: i32,
        npc: u32,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Option<Montaria>, Erro> {
        let Some(clipe_cavaleiro) = clipe_do_cavaleiro(tipo).filter(|_| npc > 0) else {
            return Ok(None);
        };
        Ok(Some(Montaria {
            criatura: self.carregar_criatura(npc, p, c).await?,
            clipe_cavaleiro,
        }))
    }

    /// `classe` é a classe UnrealScript do NPC ("LineageMonster3.chaos_golem"), se conhecida.
    pub async fn efeitos_de_npc(
        &self,
        classe: Option<&str>,
        npc: u32,
        c: &Cancelamento,
    ) -> Result<PlanoDeEfeitos, Erro> {
        let t = self
            .pacote
            .catalogo::<TabelaDeEfeitos>("/gamedata/npceffects.json", c)
            .await?;
        Ok(planejar(&t, classe, npc))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn cubicos_montarias_e_nascimento() {
        assert_eq!(efeito_do_cubico(6), Some("s_u013_e"));
        assert_eq!(efeito_do_cubico(10), None);
        assert_eq!(clipe_do_cavaleiro(2), Some("riderWyvern"));
        assert_eq!(clipe_do_cavaleiro(3), None);
        let orc = aparencia_inicial(3, 0, false).unwrap();
        assert_eq!((orc.classe, orc.luvas, orc.mao_direita), (44, 2368, 0));
        assert_eq!(aparencia_inicial(1, 1, true).unwrap().mao_direita, 6);
        assert!(aparencia_inicial(4, 0, true).is_none());
    }

    #[test]
    fn plano_por_classe_e_por_id() {
        let t: TabelaDeEfeitos = serde_json::from_str(
            r#"{"classes":{"A.golem":[{"fx":"n","event":"PostBeginPlay"},{"fx":"m","event":"NotifyDie"},
                 {"fx":"t","event":"Tick","cond":"CurType == 1"}]},
               "animStates":{"A.golem":[{"seqs":["run"],"value":1}]},
               "deco":{"7":[{"fx":"h","scale":0.5}]}}"#,
        )
        .unwrap();
        let p = planejar(&t, Some("a.GOLEM"), 7);
        assert_eq!(
            (p.ao_nascer.len(), p.ao_morrer.len(), p.por_estado.len()),
            (1, 1, 1)
        );
        assert_eq!(p.estados[0].value, 1);
        assert_eq!(planejar(&t, None, 7).enfeites[0].fx, "h");
    }
}
