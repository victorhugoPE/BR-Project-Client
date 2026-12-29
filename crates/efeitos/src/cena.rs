//! O que os efeitos perguntam ao jogo. Quem implementa é o coordenador (regras, criaturas, mundo).
use glam::{Quat, Vec3};

/// Um ser na hora do desenho, em metros da cena.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Corpo {
    pub pes: Vec3,
    /// Giro em volta do Y; 0 olha para +Z (`contratos::medidas::rumo_para_giro`).
    pub giro: f32,
    /// Raio e meia altura de colisão, em metros.
    pub raio: f32,
    pub altura: f32,
    pub morto: bool,
    /// Monstro: sem osso de mão, o efeito vai ao centro, como no cliente anterior.
    pub npc: bool,
    /// `handness` da arma na mão (0 nenhuma, 1 uma mão, 2 duas, 3 dupla, 4 haste, 5 arco, 7 punhos).
    pub arma: u8,
    pub escudo: bool,
}

impl Corpo {
    #[must_use]
    pub fn centro(&self) -> Vec3 {
        self.pes + Vec3::Y * self.altura
    }
}

pub trait Cena {
    fn corpo(&self, id: i32) -> Option<Corpo>;

    /// Posição e giro de um osso (`Weapon_R_Bone`, `Bip01_head`...), se o corpo o tiver.
    fn osso(&self, _id: i32, _nome: &str) -> Option<(Vec3, Quat)> {
        None
    }

    /// `mAtkSpd / 333` de quem conjura.
    fn ritmo_de_conjuracao(&self, _id: i32) -> f32 {
        1.0
    }

    /// Altura do chão em (x, z), procurando perto de `y`.
    fn chao(&self, _x: f32, _z: f32, _y: f32) -> Option<f32> {
        None
    }

    /// O jogador não vê este ser (parede no meio): o que é dele não aparece.
    fn escondido(&self, _id: i32) -> bool {
        false
    }
}
