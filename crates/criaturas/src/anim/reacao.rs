//! Reação ao golpe (`spine-hit.js`, `APawn::SpineRotation`): sem clipe, o `Bip01 Spine2` dobra
//! até 27 graus para longe de quem bateu e volta.
use glam::{Quat, Vec3};
use std::f32::consts::TAU;

pub const MAXIMO_RAD: f32 = 4915.2 / 65536.0 * TAU;
const SUBIDA_S: f32 = 4915.2 / (65536.0 * 1.3);
const DESCIDA_S: f32 = 4915.2 / (65536.0 * 0.4);

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Reacao {
    /// Eixo na cena: cima x para longe.
    eixo: Vec3,
    subindo: bool,
    angulo: f32,
}

impl Reacao {
    /// `longe`: de quem bateu para quem apanhou, no chão.
    pub fn bater(&mut self, longe: Vec3) {
        let Some(d) = Vec3::new(longe.x, 0.0, longe.z).try_normalize() else {
            return;
        };
        self.eixo = Vec3::new(d.z, 0.0, -d.x);
        self.subindo = true;
    }

    pub fn avancar(&mut self, mut dt: f32) {
        if self.subindo {
            let falta = (MAXIMO_RAD - self.angulo) * SUBIDA_S / MAXIMO_RAD;
            if dt < falta {
                self.angulo += dt * MAXIMO_RAD / SUBIDA_S;
                return;
            }
            self.angulo = MAXIMO_RAD;
            dt -= falta;
            self.subindo = false;
        }
        self.angulo = (self.angulo - dt * MAXIMO_RAD / DESCIDA_S).max(0.0);
    }

    #[must_use]
    pub fn ativa(&self) -> bool {
        self.subindo || self.angulo > 0.0
    }

    /// Giro a aplicar na cena; `None` sem reação.
    #[must_use]
    pub fn giro(&self) -> Option<Quat> {
        (self.angulo > 0.0).then(|| Quat::from_axis_angle(self.eixo, self.angulo))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn sobe_volta_e_dobra_para_longe() {
        let mut r = Reacao::default();
        assert!(!r.ativa());
        r.bater(Vec3::Z);
        r.avancar(SUBIDA_S);
        // O topo do tronco vai para longe (+Z).
        let topo = r.giro().unwrap() * Vec3::Y;
        assert!(topo.z > 0.4 && topo.x.abs() < 1e-5);
        r.avancar(DESCIDA_S * 0.5);
        assert!(r.ativa());
        r.avancar(DESCIDA_S);
        assert!(!r.ativa() && r.giro().is_none());
    }
}
