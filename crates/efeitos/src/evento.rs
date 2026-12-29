//! O que o servidor conta e os efeitos mostram.
use rede::Servidor;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq)]
pub struct Golpe {
    pub atacante: i32,
    pub alvo: i32,
    pub dano: i32,
    /// Segundos até o golpe acertar.
    pub atraso: f32,
    pub errou: bool,
    pub critico: bool,
    pub soulshot: bool,
    /// Grau do tiro de alma: 0 sem grau, 5 S.
    pub grau: u8,
    pub escudo: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Evento {
    Conjurar {
        conjurador: i32,
        alvo: i32,
        id: u32,
        nivel: u32,
        duracao: f32,
    },
    Lancar {
        conjurador: i32,
        alvo: i32,
        id: u32,
    },
    Cancelar {
        conjurador: i32,
    },
    Golpe(Golpe),
    Morte {
        id: i32,
    },
    Saiu {
        id: i32,
    },
    /// Cerca de duelo ou evento.
    Cerca {
        id: i32,
        cerca: crate::cercas::Cerca,
    },
    Social {
        id: i32,
        acao: i32,
    },
    /// `SystemMessage`; os parâmetros que são números.
    Sistema {
        msg: i32,
        numeros: Vec<Option<f64>>,
    },
    /// Os cubics ativos de um jogador (campo `cubics` de CharInfo / UserInfo).
    Cubicos {
        id: i32,
        lista: Vec<u8>,
    },
    /// Máscara de estado anormal e aura de herói de um ser.
    Estado {
        id: i32,
        anormal: u32,
        heroi: bool,
    },
}

fn numero(p: &Value) -> Option<f64> {
    p.as_f64()
        .or_else(|| p.as_str().and_then(|s| s.parse().ok()))
}

fn int(v: &Value, chave: &str) -> i32 {
    v[chave].as_f64().unwrap_or(0.0) as i32
}

impl Evento {
    /// Das mensagens que `rede` tipa.
    #[must_use]
    pub fn de_mensagem(m: &Servidor) -> Option<Self> {
        Some(match m {
            Servidor::Ataque(a) => Self::Golpe(Golpe {
                atacante: a.id,
                alvo: a.target_id,
                dano: a.damage,
                atraso: a.hit_delay.map_or(0.0, |d| (d / 1000.0) as f32),
                errou: a.miss,
                critico: a.critical,
                soulshot: a.soulshot,
                grau: u8::try_from(a.ss_grade).unwrap_or(0),
                escudo: a.shield,
            }),
            Servidor::Conjurar(c) => Self::Conjurar {
                conjurador: c.caster_id,
                alvo: c.target_id,
                id: c.skill_id.max(0) as u32,
                nivel: c.level.max(1) as u32,
                duracao: c.hit_time as f32 / 1000.0,
            },
            Servidor::SkillLancada(c) => Self::Lancar {
                conjurador: c.caster_id,
                alvo: c.target_id,
                id: c.skill_id.max(0) as u32,
            },
            Servidor::Social(s) => Self::Social {
                id: s.id,
                acao: s.action_id,
            },
            Servidor::Sistema(s) => Self::Sistema {
                msg: s.id,
                numeros: s.params.iter().map(numero).collect(),
            },
            Servidor::SkillCancelada(c) => Self::Cancelar {
                conjurador: c.caster_id,
            },
            Servidor::Morreu(m) => Self::Morte { id: m.id },
            Servidor::Remover(r) => Self::Saiu { id: r.id },
            _ => return None,
        })
    }

    /// Do texto do gateway: `skillCast`, `skillLaunch`, `socialAction`, `sysMsg`, `status` e os tipados.
    #[must_use]
    pub fn de_json(v: &Value) -> Option<Self> {
        if let Some(lista) = v["cubics"].as_array() {
            return Some(Self::Cubicos {
                id: int(v, "id"),
                lista: lista.iter().filter_map(numero).map(|n| n as u8).collect(),
            });
        }
        Some(match v["op"].as_str()? {
            "skillCast" => Self::Conjurar {
                conjurador: int(v, "casterId"),
                alvo: int(v, "targetId"),
                id: int(v, "skillId") as u32,
                nivel: int(v, "level").max(1) as u32,
                duracao: int(v, "hitTime") as f32 / 1000.0,
            },
            "skillLaunch" => Self::Lancar {
                conjurador: int(v, "casterId"),
                alvo: int(v, "targetId"),
                id: int(v, "skillId") as u32,
            },
            "skillCancel" => Self::Cancelar {
                conjurador: int(v, "casterId"),
            },
            "attack" => Self::Golpe(Golpe {
                atacante: int(v, "id"),
                alvo: int(v, "targetId"),
                dano: int(v, "damage"),
                atraso: int(v, "hitDelay") as f32 / 1000.0,
                errou: v["miss"].as_bool().unwrap_or(false),
                critico: v["critical"].as_bool().unwrap_or(false),
                soulshot: v["soulshot"].as_bool().unwrap_or(false),
                grau: u8::try_from(int(v, "ssGrade")).unwrap_or(0),
                escudo: v["shield"].as_bool().unwrap_or(false),
            }),
            "die" => Self::Morte { id: int(v, "id") },
            "remove" => Self::Saiu { id: int(v, "id") },
            "fence" => Self::Cerca {
                id: int(v, "id"),
                cerca: crate::cercas::Cerca {
                    tipo: int(v, "type"),
                    lugar: [int(v, "x"), int(v, "y"), int(v, "z")],
                    tamanho: [int(v, "sizeX"), int(v, "sizeY")],
                },
            },
            "socialAction" => Self::Social {
                id: int(v, "id"),
                acao: int(v, "actionId"),
            },
            "sysMsg" => Self::Sistema {
                msg: int(v, "id"),
                numeros: v["params"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(numero)
                    .collect(),
            },
            _ => return None,
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod testes {
    use super::*;

    #[test]
    fn mensagens_tipadas_levam_nivel_social_e_numeros() {
        let ler = |texto: &str| match rede::interpretar(texto) {
            rede::Recebida::Mensagem(m) => Evento::de_mensagem(&m).unwrap(),
            _ => panic!("{texto}"),
        };
        let c = ler(
            r#"{"op":"skillCast","casterId":1,"targetId":2,"skillId":3,"level":7,"hitTime":500}"#,
        );
        assert!(matches!(c, Evento::Conjurar { nivel: 7, .. }));
        assert_eq!(
            ler(r#"{"op":"socialAction","id":4,"actionId":15}"#),
            Evento::Social { id: 4, acao: 15 }
        );
        assert_eq!(
            ler(r#"{"op":"sysMsg","id":35,"params":[12,"x"]}"#),
            Evento::Sistema {
                msg: 35,
                numeros: vec![Some(12.0), None]
            }
        );
    }
}
