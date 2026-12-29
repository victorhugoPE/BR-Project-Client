//! Campos de cada mensagem, com os nomes do protocolo. Medidas do L2.
use crate::frouxo;
use serde::Deserialize;
use std::collections::BTreeMap;

/// Equipamento por nome de encaixe (`rhand`, `chest`...). Id 0 tira a peça.
pub type Paperdoll = BTreeMap<String, serde_json::Value>;

macro_rules! corpo {
    ($(#[$m:meta])* $nome:ident { $($(#[$fm:meta])* $campo:ident : $tipo:ty),* $(,)? }) => {
        $(#[$m])*
        #[derive(Debug, Clone, PartialEq, Deserialize)]
        #[serde(rename_all = "camelCase")]
        pub struct $nome { $($(#[$fm])* pub $campo: $tipo),* }
    };
}

corpo!(Id {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32
});
corpo!(Motivo {
    #[serde(default, deserialize_with = "frouxo::texto")]
    reason: String
});

#[derive(Clone, PartialEq, Deserialize)]
pub struct Sessao {
    #[serde(default, deserialize_with = "frouxo::texto")]
    pub token: String,
    #[serde(default, deserialize_with = "frouxo::int")]
    pub slot: i32,
}

/// A chave de retomada é segredo: não aparece em registro.
impl std::fmt::Debug for Sessao {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Sessao {{ slot: {} }}", self.slot)
    }
}

corpo!(Entrada {
    #[serde(rename = "char")]
    personagem: Personagem
});

corpo!(Personagem {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::texto")] name: String,
    /// Número no gateway, nome no servidor de mentira.
    #[serde(default, deserialize_with = "frouxo::texto")] race: String,
    #[serde(default, deserialize_with = "frouxo::int")] class_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] sex: i32,
    #[serde(default, deserialize_with = "frouxo::int")] hair_style: i32,
    #[serde(default, deserialize_with = "frouxo::int")] hair_color: i32,
    #[serde(default, deserialize_with = "frouxo::int")] face: i32,
    #[serde(default)] paperdoll: Option<Paperdoll>,
    #[serde(default, deserialize_with = "frouxo::int")] x: i32,
    #[serde(default, deserialize_with = "frouxo::int")] y: i32,
    #[serde(default, deserialize_with = "frouxo::int")] z: i32,
    #[serde(default, deserialize_with = "frouxo::int")] heading: i32,
    #[serde(default, deserialize_with = "frouxo::int")] mount_type: i32,
    #[serde(default, deserialize_with = "frouxo::int")] mount_npc_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] abnormal: i32,
});

/// Velocidades e ritmo de um corpo; o que falta não muda o que já se sabe.
#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Marcha {
    #[serde(deserialize_with = "frouxo::talvez_num")]
    pub run_speed: Option<f64>,
    #[serde(deserialize_with = "frouxo::talvez_num")]
    pub walk_speed: Option<f64>,
    #[serde(deserialize_with = "frouxo::talvez_num")]
    pub speed_mul: Option<f64>,
    #[serde(deserialize_with = "frouxo::talvez_bool")]
    pub running: Option<bool>,
    #[serde(deserialize_with = "frouxo::talvez_num")]
    pub p_atk_spd: Option<f64>,
    #[serde(deserialize_with = "frouxo::talvez_num")]
    pub m_atk_spd: Option<f64>,
    #[serde(deserialize_with = "frouxo::talvez_num")]
    pub atk_spd_mul: Option<f64>,
    /// Raio e meia altura do cilindro, em unidades L2.
    #[serde(deserialize_with = "frouxo::talvez_num")]
    pub collision_radius: Option<f64>,
    #[serde(deserialize_with = "frouxo::talvez_num")]
    pub collision_height: Option<f64>,
}

corpo!(Ficha {
    #[serde(flatten)]
    marcha: Marcha,
    /// 2 (vermelho) enquanto o autofarm do servidor está ligado.
    #[serde(default, deserialize_with = "frouxo::int")]
    team: i32,
    /// Máscara de efeitos visuais (`AbnormalEffect`); ausente não muda.
    #[serde(default, deserialize_with = "frouxo::talvez_int")]
    abnormal: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] karma: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] pvp_flag: Option<i32>,
    /// 0xRRGGBB comprada ou dada pelo servidor.
    #[serde(default, deserialize_with = "frouxo::talvez_int")] name_color: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] title_color: Option<i32>,
});

corpo!(Vida {
    #[serde(default, deserialize_with = "frouxo::talvez_int")] hp: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] max_hp: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] mp: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] max_mp: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] level: Option<i32>,
});

corpo!(Status {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(flatten)]
    vida: Vida,
});

corpo!(Npc {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] npc_id: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::texto")] name: String,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] level: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_bool")] is_attackable: Option<bool>,
    /// Subtítulo do servidor sem o nível: `*`, "Champion", título próprio ou o dono.
    #[serde(default, deserialize_with = "frouxo::texto")] npc_title: String,
    /// Mascote ou invocação.
    #[serde(default, deserialize_with = "frouxo::sim")] summon: bool,
    /// Escolhe a espera inicial do cliente anterior (`Wait` ou `AtkWait`, `npcwaitanim.js`).
    #[serde(default, deserialize_with = "frouxo::talvez_bool")] combat: Option<bool>,
    #[serde(default, deserialize_with = "frouxo::int")] x: i32,
    #[serde(default, deserialize_with = "frouxo::int")] y: i32,
    #[serde(default, deserialize_with = "frouxo::int")] z: i32,
    #[serde(default, deserialize_with = "frouxo::int")] heading: i32,
    #[serde(default, deserialize_with = "frouxo::sim")] dead: bool,
    #[serde(default, deserialize_with = "frouxo::int")] wait_type: i32,
    #[serde(default, deserialize_with = "frouxo::int")] rhand: i32,
    #[serde(default, deserialize_with = "frouxo::int")] lhand: i32,
    #[serde(default, deserialize_with = "frouxo::int")] chest: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] abnormal: Option<i32>,
    #[serde(flatten)] marcha: Marcha,
});

corpo!(Jogador {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::texto")] name: String,
    #[serde(default, deserialize_with = "frouxo::texto")] title: String,
    #[serde(default, deserialize_with = "frouxo::texto")] race: String,
    #[serde(default, deserialize_with = "frouxo::int")] class_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] sex: i32,
    #[serde(default, deserialize_with = "frouxo::int")] hair_style: i32,
    #[serde(default, deserialize_with = "frouxo::int")] hair_color: i32,
    #[serde(default, deserialize_with = "frouxo::int")] face: i32,
    #[serde(default)] paperdoll: Option<Paperdoll>,
    #[serde(default, deserialize_with = "frouxo::int")] x: i32,
    #[serde(default, deserialize_with = "frouxo::int")] y: i32,
    #[serde(default, deserialize_with = "frouxo::int")] z: i32,
    #[serde(default, deserialize_with = "frouxo::int")] heading: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_bool")] dead: Option<bool>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] wait_type: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::int")] mount_type: i32,
    #[serde(default, deserialize_with = "frouxo::int")] mount_npc_id: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] abnormal: Option<i32>,
    /// Tipo de loja aberta (`OperateType`); 0 tira a placa.
    #[serde(default, deserialize_with = "frouxo::talvez_int")] store: Option<i32>,
    /// Bóia de quem está pescando.
    #[serde(default)] fishing: Option<serde_json::Value>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] karma: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] pvp_flag: Option<i32>,
    /// 0xRRGGBB comprada ou dada pelo servidor.
    #[serde(default, deserialize_with = "frouxo::talvez_int")] name_color: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] title_color: Option<i32>,
    #[serde(flatten)] marcha: Marcha,
});

corpo!(Queda {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    item_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    count: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    x: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    y: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    z: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")]
    dropper_id: Option<i32>,
    /// Arremessado por quem morreu (`DropItem`); senão só apareceu.
    #[serde(default, deserialize_with = "frouxo::sim")]
    thrown: bool,
});

corpo!(
    /// Posição no servidor; `teleport`, `validate` e `stopMove`.
    Posicao {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] x: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] y: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] z: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] heading: Option<i32>,
});

corpo!(
    /// Ordem de andar: destino (`t*`) e posição atual no servidor.
    Andar {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] tx: i32,
    #[serde(default, deserialize_with = "frouxo::int")] ty: i32,
    #[serde(default, deserialize_with = "frouxo::int")] tz: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] x: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] y: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] z: Option<i32>,
});

corpo!(AtePeao {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(deserialize_with = "frouxo::int")] target_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] distance: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] x: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] y: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] z: Option<i32>,
});

corpo!(Ataque {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] target_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")] damage: i32,
    #[serde(default, deserialize_with = "frouxo::int")] hit_index: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] x: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] y: Option<i32>,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] z: Option<i32>,
    /// Milissegundos até o golpe acertar.
    #[serde(default, deserialize_with = "frouxo::talvez_num")] hit_delay: Option<f64>,
    #[serde(default, deserialize_with = "frouxo::texto")] attack_type: String,
    #[serde(default, deserialize_with = "frouxo::sim")] miss: bool,
    #[serde(default, deserialize_with = "frouxo::sim")] critical: bool,
    #[serde(default, deserialize_with = "frouxo::sim")] soulshot: bool,
    /// Grau do tiro de alma: 0 sem grau, 5 S.
    #[serde(default, deserialize_with = "frouxo::int")] ss_grade: i32,
    /// Bateu no escudo.
    #[serde(default, deserialize_with = "frouxo::sim")] shield: bool,
});

corpo!(AutoAtaque {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::sim")]
    on: bool,
});
corpo!(Morte {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::sim")]
    can_respawn: bool,
});
corpo!(Alvo {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] color: Option<i32>,
});
corpo!(Passo {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(default, deserialize_with = "frouxo::sim")]
    running: bool,
});
corpo!(Postura {
    #[serde(deserialize_with = "frouxo::int")]
    id: i32,
    #[serde(deserialize_with = "frouxo::int")]
    wait_type: i32,
});
corpo!(Conjuracao {
    #[serde(deserialize_with = "frouxo::int")]
    caster_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    target_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    skill_id: i32,
    #[serde(default, deserialize_with = "frouxo::int")]
    hit_time: i32,
    /// 0 quando o gateway não manda.
    #[serde(default, deserialize_with = "frouxo::int")]
    level: i32,
});
corpo!(Cancelamento {
    #[serde(deserialize_with = "frouxo::int")]
    caster_id: i32
});
corpo!(Giro {
    #[serde(deserialize_with = "frouxo::int")] id: i32,
    #[serde(default, deserialize_with = "frouxo::talvez_int")] heading: Option<i32>,
});
