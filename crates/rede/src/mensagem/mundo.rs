//! Mensagens que mudam o mundo e não estavam em `corpos`/`extra`: títulos, brasões, câmeras do
//! servidor, céu, cercas, zona. E `detalhes`: campos de mensagens já lidas lá (cliente anterior `areas/*`,
//! `bridge.js`).
use super::{Paperdoll, Recebida};
use crate::frouxo;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

/// `specialCamera`: tomada em volta de um ser. Ângulos em graus, tempos em ms.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Cinema {
    #[serde(deserialize_with = "frouxo::int")]
    pub id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub dist: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub yaw: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub pitch: i32,
    /// Duração da passagem até a pose nova.
    #[serde(default, deserialize_with = "frouxo::int")]
    pub time: i32,
    /// Duração do giro e da subida.
    #[serde(default, deserialize_with = "frouxo::int")]
    pub duration: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub turn: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub rise: i32,
    #[serde(default, deserialize_with = "frouxo::sim")]
    pub widescreen: bool,
    /// `yaw` medido a partir do rumo do ser.
    #[serde(default, deserialize_with = "frouxo::sim")]
    pub relative: bool,
}

/// Cerca de duelo ou evento; um objeto por 24 unidades de altura no mesmo lugar.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cerca {
    #[serde(deserialize_with = "frouxo::int")]
    pub id: i32,
    #[serde(default, rename = "type", deserialize_with = "frouxo::int")]
    pub tipo: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub x: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub y: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub z: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub size_x: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub size_y: i32,
}

/// Desenho de depuração do GM; pontos `[x,y,z,rgb]` e linhas `[x,y,z,x2,y2,z2,rgb]`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Desenho {
    pub name: String,
    #[serde(default)]
    pub points: Vec<[i32; 4]>,
    #[serde(default)]
    pub lines: Vec<[i32; 7]>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TipoBrasao {
    Cla,
    Alianca,
}

#[derive(Debug, Clone, PartialEq)]
pub enum DoMundo {
    Titulo {
        id: i32,
        title: String,
    },
    /// Imagem DDS em base64; `None` apaga.
    Brasao {
        tipo: TipoBrasao,
        id: i32,
        data: Option<String>,
    },
    ObjetoServidor {
        id: i32,
        atacavel: bool,
    },
    Zona {
        paz: bool,
    },
    Cerca(Cerca),
    Desenho(Desenho),
    /// 1: primeira pessoa.
    ModoCamera {
        mode: i32,
    },
    Cinema(Cinema),
    CameraNormal,
    ObservarComeca,
    ObservarFim,
    /// `ExOlympiadMode`: 3 assistindo.
    ModoOlimpiada {
        mode: i32,
    },
    Hora {
        minutes: i32,
        ratio: i32,
    },
    CeuSeteSelos {
        value: i32,
    },
    CeuVermelho {
        duration: i32,
    },
    /// `eventTrigger`: o efeito do mapa com este id acende ou apaga.
    Evento {
        id: i32,
        ligado: bool,
    },
    /// `fishingHp`: 1 puxou, 2 recolheu.
    PescaPuxada {
        id: i32,
        anim: i32,
    },
    TituloDaOficina {
        id: i32,
        title: String,
    },
    /// `previewInfo`: peças que o provador mostra por cima das minhas.
    Prova {
        items: Paperdoll,
    },
    /// Máscara dos eventos que o tutorial espera.
    EventoTutorial {
        event_id: i32,
    },
}

#[derive(Deserialize)]
struct Pecas {
    #[serde(default)]
    items: Paperdoll,
}

#[derive(Deserialize)]
struct IdTexto {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::texto")]
    title: String,
}

#[derive(Deserialize)]
struct Imagem {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default)]
    data: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Atacavel {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::sim")]
    is_attackable: bool,
}

#[derive(Deserialize)]
struct Numeros {
    #[serde(default, deserialize_with = "frouxo::talvez_int")]
    id: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::sim")]
    peace: bool,
    #[serde(default, deserialize_with = "frouxo::int")]
    mode: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    minutes: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    ratio: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    value: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    duration: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    anim: i32,
    #[serde(default, rename = "eventId", deserialize_with = "frouxo::int")]
    event_id: i32,
    #[serde(default, deserialize_with = "frouxo::sim")]
    on: bool,
}

fn com<T: DeserializeOwned>(v: Value, f: impl FnOnce(T) -> Option<DoMundo>) -> Recebida {
    serde_json::from_value::<T>(v)
        .ok()
        .and_then(f)
        .map_or(Recebida::Invalida, |m| {
            Recebida::Mensagem(super::Servidor::Mundo(Box::new(m)))
        })
}

pub(super) fn ler(op: &str, v: Value) -> Recebida {
    use DoMundo as M;
    match op {
        "titleUpdate" => com(v, |m: IdTexto| {
            Some(M::Titulo {
                id: m.id,
                title: m.title,
            })
        }),
        "recipeShopTitle" => com(v, |m: IdTexto| {
            Some(M::TituloDaOficina {
                id: m.id,
                title: m.title,
            })
        }),
        "clanCrest" | "allyCrest" => {
            let tipo = if op == "clanCrest" {
                TipoBrasao::Cla
            } else {
                TipoBrasao::Alianca
            };
            com(v, move |m: Imagem| {
                Some(M::Brasao {
                    tipo,
                    id: m.id,
                    data: m.data,
                })
            })
        }
        "serverObject" => com(v, |m: Atacavel| {
            Some(M::ObjetoServidor {
                id: m.id,
                atacavel: m.is_attackable,
            })
        }),
        "fence" => com(v, |m| Some(M::Cerca(m))),
        "primitive" => com(v, |m| Some(M::Desenho(m))),
        "specialCamera" => com(v, |m| Some(M::Cinema(m))),
        "normalCamera" => com(v, |_: Numeros| Some(M::CameraNormal)),
        "observerStart" => com(v, |_: Numeros| Some(M::ObservarComeca)),
        "observerEnd" => com(v, |_: Numeros| Some(M::ObservarFim)),
        "zone" => com(v, |m: Numeros| Some(M::Zona { paz: m.peace })),
        "cameraMode" => com(v, |m: Numeros| Some(M::ModoCamera { mode: m.mode })),
        "olyMode" => com(v, |m: Numeros| Some(M::ModoOlimpiada { mode: m.mode })),
        "clientSetTime" => com(v, |m: Numeros| {
            Some(M::Hora {
                minutes: m.minutes,
                ratio: m.ratio,
            })
        }),
        "ssqSky" => com(v, |m: Numeros| Some(M::CeuSeteSelos { value: m.value })),
        "redSky" => com(v, |m: Numeros| {
            Some(M::CeuVermelho {
                duration: m.duration,
            })
        }),
        "eventTrigger" => com(v, |m: Numeros| {
            Some(M::Evento {
                id: m.id?,
                ligado: m.on,
            })
        }),
        "fishingHp" => com(v, |m: Numeros| {
            Some(M::PescaPuxada {
                id: m.id?,
                anim: m.anim,
            })
        }),
        "previewInfo" => com(v, |m: Pecas| Some(M::Prova { items: m.items })),
        "tutorialEvent" => com(v, |m: Numeros| {
            Some(M::EventoTutorial {
                event_id: m.event_id,
            })
        }),
        _ => Recebida::Outra,
    }
}

/// Campos de mensagens cujo corpo principal está em `corpos`/`extra`. `None`: não veio.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Detalhes {
    pub op: String,
    #[serde(deserialize_with = "frouxo::int")]
    pub id: i32,
    #[serde(deserialize_with = "frouxo::talvez_int")]
    pub crest_id: Option<i32>,
    #[serde(deserialize_with = "frouxo::talvez_int")]
    pub ally_crest_id: Option<i32>,
    #[serde(deserialize_with = "frouxo::talvez_bool")]
    pub hero: Option<bool>,
    pub cubics: Option<Vec<i32>>,
    pub title: Option<String>,
    #[serde(deserialize_with = "frouxo::texto")]
    pub name: String,
    /// `fishingEnd`.
    #[serde(deserialize_with = "frouxo::talvez_bool")]
    pub win: Option<bool>,
    #[serde(deserialize_with = "frouxo::talvez_int")]
    pub mount_type: Option<i32>,
    #[serde(deserialize_with = "frouxo::int")]
    pub mount_npc_id: i32,
    /// Aparência da ficha própria; o que falta não muda.
    #[serde(deserialize_with = "frouxo::talvez_int")]
    pub class_id: Option<i32>,
    #[serde(deserialize_with = "frouxo::talvez_int")]
    pub sex: Option<i32>,
    #[serde(deserialize_with = "frouxo::talvez_int")]
    pub hair_style: Option<i32>,
    #[serde(deserialize_with = "frouxo::talvez_int")]
    pub hair_color: Option<i32>,
    #[serde(deserialize_with = "frouxo::talvez_int")]
    pub face: Option<i32>,
    pub paperdoll: Option<Paperdoll>,
}

#[derive(Deserialize)]
struct SoOp<'a> {
    #[serde(borrow)]
    op: std::borrow::Cow<'a, str>,
}

/// Os detalhes do texto de uma mensagem; `None` para as que não têm (sem montar o JSON delas).
#[must_use]
pub fn detalhes(texto: &str) -> Option<Detalhes> {
    let op = serde_json::from_str::<SoOp<'_>>(texto).ok()?.op;
    match op.as_ref() {
        "addPlayer" | "charSheet" | "petInfo" | "fishingEnd" => serde_json::from_str(texto).ok(),
        "enterWorld" => {
            let mut v = serde_json::from_str::<Value>(texto).ok()?;
            let mut d: Detalhes = serde_json::from_value(v.get_mut("char")?.take()).ok()?;
            d.op = "enterWorld".into();
            Some(d)
        }
        _ => None,
    }
}

#[cfg(test)]
#[path = "mundo_testes.rs"]
mod testes;
