//! O que o motor manda ao gateway por conta própria. Senha nunca passa por aqui:
//! o login com conta vai da janela direto, como texto, sem ser guardado.
use serde::Serialize;

#[derive(Clone, PartialEq, Serialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Pedido {
    Login {
        device_id: String,
    },
    Resume {
        token: String,
        device_id: String,
    },
    EnterChar {
        slot: i32,
    },
    MoveTo {
        x: i32,
        y: i32,
        z: i32,
        ox: i32,
        oy: i32,
        oz: i32,
    },
    ValidatePosition {
        x: i32,
        y: i32,
        z: i32,
        heading: i32,
    },
    Target {
        id: i32,
    },
    Attack {
        id: i32,
    },
    Talk {
        id: i32,
    },
    CancelTarget,
    UseSkill {
        skill_id: i32,
        #[serde(skip_serializing_if = "Option::is_none")]
        target_id: Option<i32>,
        ctrl: bool,
        shift: bool,
    },
    SkillUseGround {
        skill_id: i32,
        x: i32,
        y: i32,
        z: i32,
        ctrl: bool,
        shift: bool,
    },
    BoardVehicle {
        boat_id: i32,
        x: i32,
        y: i32,
        z: i32,
    },
    LeaveVehicle {
        boat_id: i32,
        x: i32,
        y: i32,
        z: i32,
    },
    MoveInVehicle {
        boat_id: i32,
        x: i32,
        y: i32,
        z: i32,
        ox: i32,
        oy: i32,
        oz: i32,
    },
    StopInVehicle {
        boat_id: i32,
        x: i32,
        y: i32,
        z: i32,
        heading: i32,
    },
    /// Posição a bordo: mesma operação, relativa ao barco.
    #[serde(rename = "validatePosition")]
    ValidateOnVehicle {
        boat_id: i32,
        x: i32,
        y: i32,
        z: i32,
        heading: i32,
    },
    /// Ação com Ctrl/Shift (`RequestActionUse`).
    #[serde(rename = "action")]
    ActionMod {
        action_id: i32,
        ctrl: bool,
        shift: bool,
    },
    Action {
        action_id: i32,
    },
    /// O mascote pega o item (`RequestPetGetItem`).
    PetPickup {
        item_id: i32,
    },
    /// Um evento que o tutorial esperava aconteceu (2 giro, 4 zoom).
    TutorialEvent {
        event_id: i32,
    },
    Respawn,
    SceneReady,
    Ping {
        t: f64,
    },
}

impl std::fmt::Debug for Pedido {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Resume { .. } => f.write_str("Resume"),
            outro => f.write_str(&outro.texto()),
        }
    }
}

impl Pedido {
    #[must_use]
    pub fn texto(&self) -> String {
        // Só há inteiros, textos e um número: a serialização não falha.
        serde_json::to_string(self).unwrap_or_default()
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn formato_do_gravado() {
        let p = Pedido::MoveTo {
            x: 1,
            y: 2,
            z: 3,
            ox: 4,
            oy: 5,
            oz: 6,
        };
        assert_eq!(
            p.texto(),
            r#"{"op":"moveTo","x":1,"y":2,"z":3,"ox":4,"oy":5,"oz":6}"#
        );
        assert_eq!(
            Pedido::Action { action_id: 0 }.texto(),
            r#"{"op":"action","actionId":0}"#
        );
        assert_eq!(Pedido::CancelTarget.texto(), r#"{"op":"cancelTarget"}"#);
    }
}
