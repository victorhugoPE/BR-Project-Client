//! Mensagens dos estados do mundo: portas, barcos, montaria, emotes, lojas, grupo, mascotes.
//! Nomes como o gateway manda (cliente anterior `bridge.js`, `areas/*`).
use super::{Paperdoll, Personagem};
use crate::frouxo;
use serde::Deserialize;

macro_rules! corpo {
    ($(#[$m:meta])* $nome:ident { $($(#[$fm:meta])* $campo:ident : $tipo:ty),* $(,)? }) => {
        $(#[$m])*
        #[derive(Debug, Clone, PartialEq, Deserialize)]
        #[serde(rename_all = "camelCase")]
        pub struct $nome { $($(#[$fm])* pub $campo: $tipo),* }
    };
}

corpo!(
    /// `doorInfo` e `doorStatus`.
    Porta {
    #[serde(default, deserialize_with = "frouxo::int")] obj_id: i32,
    #[serde(deserialize_with = "frouxo::int")] door_id: i32,
    #[serde(default, deserialize_with = "frouxo::sim")] closed: bool,
    #[serde(default, deserialize_with = "frouxo::int")] damage: i32,
    #[serde(default, deserialize_with = "frouxo::sim")] auto_attackable: bool,
    #[serde(default, deserialize_with = "frouxo::int")] cur_hp: i32,
    #[serde(default, deserialize_with = "frouxo::int")] max_hp: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_bool")] show_hp: Option<bool>,
});

corpo!(Montar {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::sim")]
    riding: bool,
    #[serde(default, deserialize_with = "frouxo::int")]
    mount_type: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    npc_id: i32,
});

corpo!(
    /// `vehicleInfo`, `vehicleCheck`, `vehicleDeparture` e `vehicleStart`.
    Veiculo {
    #[serde(deserialize_with = "frouxo::int")] boat_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] x: i32,
    #[serde(default, deserialize_with = "frouxo::int")] y: i32,
    #[serde(default, deserialize_with = "frouxo::int")] z: i32,
    #[serde(default, deserialize_with = "frouxo::int")] heading: i32,
    #[serde(default, deserialize_with = "frouxo::int")] move_speed: i32,
    #[serde(default, deserialize_with = "frouxo::int")] rot_speed: i32,
    #[serde(default, deserialize_with = "frouxo::int")] run_state: i32,
});

corpo!(
    /// Passageiro: `x/y/z` e `t*` relativos ao barco; `vehicleGetOff` em coordenadas do mundo.
    Passageiro {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] boat_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] x: i32,
    #[serde(default, deserialize_with = "frouxo::int")] y: i32,
    #[serde(default, deserialize_with = "frouxo::int")] z: i32,
    #[serde(default, deserialize_with = "frouxo::int")] tx: i32,
    #[serde(default, deserialize_with = "frouxo::int")] ty: i32,
    #[serde(default, deserialize_with = "frouxo::int")] tz: i32,
    #[serde(default, deserialize_with = "frouxo::int")] heading: i32,
});

corpo!(Tremor {
    #[serde(default, deserialize_with = "frouxo::int")]
    x: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    y: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    intensity: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    duration: i32,
});

corpo!(
    /// `gauge`: barra do servidor (azul conjuração, ciano fôlego); tempos em ms.
    Medidor {
    #[serde(default, deserialize_with = "frouxo::texto")] color: String,
    #[serde(default, deserialize_with = "frouxo::int")] time: i32,
    #[serde(default, deserialize_with = "frouxo::int")] max_time: i32,
});

corpo!(Social {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    action_id: i32,
});

corpo!(
    /// `sysMsg`: o texto é montado pela janela; os parâmetros vêm como o gateway manda.
    MensagemDoSistema {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default)] params: Vec<serde_json::Value>,
});

corpo!(
    /// `playSound` (`PlaySound` do servidor): 0 som, 1 música, 2 voz.
    SomPedido {
    #[serde(default, deserialize_with = "frouxo::int")] sound_type: i32,
    #[serde(default, deserialize_with = "frouxo::texto")] sound: String,
    #[serde(default, deserialize_with = "frouxo::int")] delay: i32,
});

corpo!(
    /// `flyTo`: 0 lança para cima, 1 empurra, 2 sem efeito, 3 investida.
    Voo {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] x: i32,
    #[serde(default, deserialize_with = "frouxo::int")] y: i32,
    #[serde(default, deserialize_with = "frouxo::int")] z: i32,
    #[serde(default, deserialize_with = "frouxo::int")] tx: i32,
    #[serde(default, deserialize_with = "frouxo::int")] ty: i32,
    #[serde(default, deserialize_with = "frouxo::int")] tz: i32,
    #[serde(default, deserialize_with = "frouxo::int")] fly_type: i32,
});

corpo!(Pegar {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    item_obj_id: i32,
});

corpo!(
    /// `playerStore`: a loja de alguém; os itens ficam para a janela.
    Loja {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, rename = "type", deserialize_with = "frouxo::texto")] tipo: String,
    #[serde(default, deserialize_with = "frouxo::texto")] title: String,
});

corpo!(EstadoLoja {
    #[serde(default, deserialize_with = "frouxo::sim")]
    open: bool,
    #[serde(default, rename = "type", deserialize_with = "frouxo::texto")]
    tipo: String,
});

corpo!(Relacao {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    relation: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")]
    karma: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")]
    pvp_flag: Option<i32>,
});

corpo!(AlvoDoOutro {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] target_id: Option<i32>,
});

corpo!(Membro {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::texto")]
    name: String,
    #[serde(default, deserialize_with = "frouxo::int")]
    hp: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    max_hp: i32,
    #[serde(default, deserialize_with = "frouxo::sim")]
    leader: bool,
});

corpo!(Grupo {
    #[serde(default)] members: Vec<Membro>,
});

corpo!(Ponto {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    x: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    y: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    z: i32,
});

corpo!(PosicoesDoGrupo {
    #[serde(default)] list: Vec<Ponto>,
});

corpo!(
    /// `petInfo` e `petDelete`; o corpo do mascote chega em `addNpc`.
    Mascote {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
});

corpo!(Pesca {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    x: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    y: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    z: i32,
});

corpo!(Recarga {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    /// Segundos.
    #[serde(default, deserialize_with = "frouxo::talvez_num")] reuse: Option<f64>,
    #[serde(default, deserialize_with = "frouxo::talvez_num")] remaining: Option<f64>,
});

corpo!(Recargas {
    #[serde(default)] skills: Vec<Recarga>,
});

corpo!(
    /// Um personagem da tela de seleção (`auth_ok`), com o que o desenho precisa.
    Escolha {
    #[serde(default, deserialize_with = "frouxo::int")] slot: i32,
    #[serde(default, deserialize_with = "frouxo::texto")] name: String,
    #[serde(default, deserialize_with = "frouxo::texto")] race: String,
    #[serde(default, deserialize_with = "frouxo::int")] class_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] sex: i32,
    #[serde(default, deserialize_with = "frouxo::int")] level: i32,
    #[serde(default, deserialize_with = "frouxo::int")] hair_style: i32,
    #[serde(default, deserialize_with = "frouxo::int")] hair_color: i32,
    #[serde(default, deserialize_with = "frouxo::int")] face: i32,
    #[serde(default)] paperdoll: Option<Paperdoll>,
    /// Maior que zero: marcado para excluir.
    #[serde(default, deserialize_with = "frouxo::int")] delete_seconds: i32,
});

/// O gateway corta em 7.
pub const PERSONAGENS_MAX: usize = 7;

#[derive(Deserialize)]
struct Lista {
    #[serde(default)]
    op: String,
    #[serde(default)]
    chars: Vec<Escolha>,
}

/// Personagens da tela de seleção, de um `auth_ok`; `None` se o texto não é um.
#[must_use]
pub fn personagens(texto: &str) -> Option<Vec<Escolha>> {
    let mut l = serde_json::from_str::<Lista>(texto).ok()?;
    if l.op != "auth_ok" {
        return None;
    }
    l.chars.truncate(PERSONAGENS_MAX);
    Some(l.chars)
}

/// O personagem do jogador como entrada no mundo, para reaproveitar o desenho no saguão.
impl From<&Escolha> for Personagem {
    fn from(e: &Escolha) -> Self {
        Self {
            id: 0,
            name: e.name.clone(),
            race: e.race.clone(),
            class_id: e.class_id,
            sex: e.sex,
            hair_style: e.hair_style,
            hair_color: e.hair_color,
            face: e.face,
            paperdoll: e.paperdoll.clone(),
            x: 0,
            y: 0,
            z: 0,
            heading: 0,
            mount_type: 0,
            mount_npc_id: 0,
            abnormal: 0,
        }
    }
}

corpo!(
    /// `staticObject`: um objeto do mapa que aceita ação; só o trono vem com posição.
    ObjetoEstatico {
    #[serde(deserialize_with = "frouxo::int")] static_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] obj_id: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] x: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::int")] y: i32,
    #[serde(default, deserialize_with = "frouxo::int")] z: i32,
});

corpo!(
    /// `chairSit`: alguém sentou num trono; a posição é a do trono.
    Cadeira {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] x: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::int")] y: i32,
    #[serde(default, deserialize_with = "frouxo::int")] z: i32,
});

/// O que as regras olham de um item do inventário.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ItemDoInventario {
    #[serde(deserialize_with = "frouxo::int")]
    pub object_id: i32,
    #[serde(deserialize_with = "frouxo::int")]
    pub item_id: i32,
    /// Máscara do encaixe (`bodyPart`).
    #[serde(deserialize_with = "frouxo::int")]
    pub slot: i32,
    #[serde(deserialize_with = "frouxo::sim")]
    pub equipped: bool,
    /// Só no `invUpdate`: `add`, `modify` ou `remove`.
    #[serde(deserialize_with = "frouxo::texto")]
    pub change: String,
}

corpo!(Inventario {
    #[serde(default)]
    items: Vec<ItemDoInventario>
});

corpo!(MudouInventario {
    #[serde(default)]
    updated: Vec<ItemDoInventario>
});
