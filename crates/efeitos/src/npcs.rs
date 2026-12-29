//! Auras, chamas e estouros de monstros e chefes (`npc-effects.js`, `npceffects.json`).
use crate::cena::Cena;
use crate::efeito::Lugar;
use crate::motor::Motor;
use crate::particulas::UU;
use crate::particulas::de_ue;
use glam::{Quat, Vec3};
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Registro {
    pub fx: String,
    #[serde(default)]
    pub event: String,
    pub bone: Option<String>,
    pub offset: Option<[f32; 3]>,
    pub scale: Option<f32>,
    #[serde(default)]
    pub cond: String,
    #[serde(rename = "notSeqs")]
    pub not_seqs: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EstadoDeAnimacao {
    #[serde(default)]
    seqs: Vec<String>,
    #[serde(default)]
    value: i32,
    #[serde(default, rename = "else")]
    senao: bool,
}

#[derive(Debug, Default, Deserialize)]
pub struct TabelaDeNpcs {
    #[serde(default)]
    classes: HashMap<String, Vec<Registro>>,
    #[serde(default, rename = "animStates")]
    estados: HashMap<String, Vec<EstadoDeAnimacao>>,
    #[serde(default)]
    deco: HashMap<String, Vec<Registro>>,
}

/// `CurType == N` no fim da condição, ou o `else` de todos os citados.
fn vale(cond: &str, valor: i32, citados: &[i32]) -> bool {
    let folha = cond.rsplit("; ").next().unwrap_or(cond);
    match citado(folha) {
        Some(n) => n == valor,
        None => folha == "else" && !citados.contains(&valor),
    }
}

fn citado(cond: &str) -> Option<i32> {
    let resto = cond
        .split_once("CurType")?
        .1
        .trim_start()
        .strip_prefix("==")?;
    let numero: String = resto
        .trim_start()
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '-')
        .collect();
    numero.parse().ok()
}

/// Nome da sequência original que o `AnimBegin` testa, pelo estado da animação.
fn sequencia(estado: &str) -> Option<&'static str> {
    Some(match estado {
        "idle" => "wait",
        "walk" => "walk",
        "run" => "run",
        "attack" => "atk01",
        "die" => "death",
        "cast" | "special" | "shot" => "spatk01",
        _ => return None,
    })
}

#[derive(Debug)]
pub struct Npc {
    pub quem: i32,
    classe: String,
    fixos: Vec<u32>,
    do_estado: Vec<u32>,
    maos: Vec<u32>,
    atual: i32,
    /// Já estourou, ou apareceu morto.
    morreu: bool,
}

impl Motor {
    /// O modelo de um monstro ficou pronto. `classe` é o tipo (`LineageMonster.antaras`).
    pub fn npc_pronto(&mut self, cena: &dyn Cena, quem: i32, npc_id: u32, classe: &str) {
        self.npc_saiu(quem);
        let chave = self
            .tabelas
            .npcs
            .classes
            .keys()
            .find(|k| k.eq_ignore_ascii_case(classe))
            .cloned()
            .unwrap_or_default();
        let fixos: Vec<Registro> = self
            .tabelas
            .npcs
            .classes
            .get(&chave)
            .into_iter()
            .flatten()
            .filter(|r| r.event == "PostSetPawnResource" || r.event == "PostBeginPlay")
            .cloned()
            .collect();
        let deco = self.tabelas.npcs.deco.get(&npc_id.to_string()).cloned();
        if chave.is_empty() && deco.is_none() {
            return;
        }
        let mut n = Npc {
            quem,
            classe: chave,
            fixos: Vec::new(),
            do_estado: Vec::new(),
            maos: Vec::new(),
            atual: 0,
            morreu: cena.corpo(quem).is_some_and(|c| c.morto),
        };
        for r in &fixos {
            n.fixos.extend(self.preso(cena, quem, r));
        }
        for mut r in deco.unwrap_or_default() {
            (r.bone, r.offset) = (None, None);
            n.fixos.extend(self.preso(cena, quem, &r));
        }
        self.npcs.push(n);
    }

    fn preso(&mut self, cena: &dyn Cena, quem: i32, r: &Registro) -> Option<u32> {
        let lugar = Lugar::Preso {
            ator: quem,
            osso: r.bone.clone(),
            desloc: r.offset.map_or(Vec3::ZERO, |o| de_ue(o) * UU),
        };
        let mut e = self.montar(&r.fx, lugar, r.scale.unwrap_or(1.0))?;
        e.um_tiro = false;
        e.dono = Some(quem);
        e.colocar(cena, 0.0).then(|| self.por(e))
    }

    /// O modelo começou a animação `estado` (`idle`, `run`, `attack`, `die`...).
    pub fn npc_animou(&mut self, cena: &dyn Cena, quem: i32, estado: &str) {
        let (Some(seq), Some(i)) = (
            sequencia(estado),
            self.npcs.iter().position(|n| n.quem == quem),
        ) else {
            return;
        };
        let t = &self.tabelas.npcs;
        let registros = t
            .classes
            .get(&self.npcs[i].classe)
            .cloned()
            .unwrap_or_default();
        if let Some(linhas) = t.estados.get(&self.npcs[i].classe) {
            let valor = linhas
                .iter()
                .find(|l| l.senao || l.seqs.iter().any(|s| s == seq))
                .map_or(-1, |l| l.value);
            if valor != self.npcs[i].atual {
                self.npcs[i].atual = valor;
                let velhos = std::mem::take(&mut self.npcs[i].do_estado);
                self.apagar(&velhos);
                let ticks = || {
                    registros.iter().filter(|r| {
                        r.event == "Tick" && r.cond.contains("CurType")
                            || r.event == "Tick" && r.cond.ends_with("else")
                    })
                };
                let citados: Vec<i32> = ticks().filter_map(|r| citado(&r.cond)).collect();
                for r in ticks().filter(|r| vale(&r.cond, valor, &citados)) {
                    if let Some(s) = self.preso(cena, quem, r) {
                        self.npcs[i].do_estado.push(s);
                    }
                }
            }
        }
        let maos: Vec<&Registro> = registros
            .iter()
            .filter(|r| r.event == "AnimBegin" && r.not_seqs.is_some())
            .collect();
        let Some(primeiro) = maos.first() else { return };
        if primeiro.not_seqs.iter().flatten().any(|s| s == seq) {
            let velhos = std::mem::take(&mut self.npcs[i].maos);
            self.apagar(&velhos);
        } else if self.npcs[i].maos.is_empty() {
            for r in maos {
                if let Some(s) = self.preso(cena, quem, r) {
                    self.npcs[i].maos.push(s);
                }
            }
        }
    }

    /// `NotifyDie`: toca onde o corpo caiu.
    pub(crate) fn npc_morreu(&mut self, cena: &dyn Cena, quem: i32) {
        let Some(n) = self.npcs.iter_mut().find(|n| n.quem == quem) else {
            return;
        };
        if std::mem::replace(&mut n.morreu, true) {
            return;
        }
        let (Some(c), Some(registros)) =
            (cena.corpo(quem), self.tabelas.npcs.classes.get(&n.classe))
        else {
            return;
        };
        let mortes: Vec<Registro> = registros
            .iter()
            .filter(|r| r.event == "NotifyDie")
            .cloned()
            .collect();
        for r in mortes {
            if let Some(mut e) = self.montar(&r.fx, Lugar::Fixo, r.scale.unwrap_or(1.0)) {
                (e.pos, e.giro) = (c.pes, Quat::IDENTITY);
                self.por(e);
            }
        }
    }

    fn apagar(&mut self, series: &[u32]) {
        self.efeitos.retain(|e| !series.contains(&e.serie));
    }

    pub(crate) fn npc_saiu(&mut self, quem: i32) {
        while let Some(i) = self.npcs.iter().position(|n| n.quem == quem) {
            let n = self.npcs.remove(i);
            for s in [n.fixos, n.do_estado, n.maos] {
                self.apagar(&s);
            }
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::cena::Corpo;

    struct Um;
    impl Cena for Um {
        fn corpo(&self, _: i32) -> Option<Corpo> {
            Some(Corpo {
                pes: Vec3::ZERO,
                giro: 0.0,
                raio: 0.2,
                altura: 0.5,
                morto: false,
                npc: true,
                arma: 0,
                escudo: false,
            })
        }
    }

    struct Morto;
    impl Cena for Morto {
        fn corpo(&self, id: i32) -> Option<Corpo> {
            Um.corpo(id).map(|c| Corpo { morto: true, ..c })
        }
    }

    #[test]
    fn aura_ao_nascer_troca_por_estado_e_estouro_na_morte() {
        let mut m = Motor::default();
        m.tabelas
            .classes(br#"{"a":{"emitters":[]},"w":{"emitters":[]},"r":{"emitters":[]},"d":{"emitters":[]}}"#)
            .unwrap();
        m.tabelas
            .npcs(br#"{"classes":{"LineageMonster.x":[{"fx":"a","event":"PostBeginPlay"},
              {"fx":"w","event":"Tick","cond":"if (CurType == 0)"},{"fx":"r","event":"Tick","cond":"else"},
              {"fx":"d","event":"NotifyDie"}]},
              "animStates":{"LineageMonster.x":[{"seqs":["run"],"value":1},{"else":true,"value":-1}]},"deco":{}}"#)
            .unwrap();
        let nomes = |m: &Motor| m.efeitos.iter().map(|e| e.nome.clone()).collect::<Vec<_>>();
        m.npc_pronto(&Um, 7, 1, "lineagemonster.X");
        assert_eq!(nomes(&m), ["a"]);
        m.npc_animou(&Um, 7, "idle");
        assert_eq!(nomes(&m), ["a", "r"], "o valor -1 cai no else");
        m.npc_animou(&Um, 7, "run");
        assert_eq!(nomes(&m), ["a", "r"]);
        m.npc_morreu(&Um, 7);
        assert_eq!(nomes(&m), ["a", "r", "d"]);
        m.npc_saiu(7);
        assert_eq!(nomes(&m), ["d"]);
    }

    /// cliente anterior `npc-effects.js`: sem osso nem deslocamento, o efeito fica na origem do corpo (os
    /// pés); no meio do corpo o halo do chefe aparecia como fumaça na cabeça.
    #[test]
    fn aura_sem_osso_fica_nos_pes() {
        let mut m = Motor::default();
        m.tabelas.classes(br#"{"a":{"emitters":[]}}"#).unwrap();
        m.tabelas
            .npcs(br#"{"classes":{},"animStates":{},"deco":{"25035":[{"fx":"a"}]}}"#)
            .unwrap();
        m.npc_pronto(&Um, 7, 25035, "");
        assert_eq!(m.efeitos[0].pos, Vec3::ZERO);
    }

    #[test]
    fn estouro_uma_vez_so_e_nunca_em_quem_ja_apareceu_morto() {
        let mut m = Motor::default();
        m.tabelas.classes(br#"{"d":{"emitters":[]}}"#).unwrap();
        m.tabelas
            .npcs(
                br#"{"classes":{"LineageMonster.x":[{"fx":"d","event":"NotifyDie"}]},
              "animStates":{},"deco":{}}"#,
            )
            .unwrap();
        m.npc_pronto(&Morto, 7, 1, "LineageMonster.x");
        m.npc_morreu(&Morto, 7);
        assert!(m.efeitos.is_empty(), "corpo que já apareceu morto");
        m.npc_pronto(&Um, 8, 1, "LineageMonster.x");
        m.npc_morreu(&Um, 8);
        m.npc_morreu(&Um, 8);
        assert_eq!(m.efeitos.len(), 1);
    }
}
