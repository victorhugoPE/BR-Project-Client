//! Fumaça das chaminés: os `Emitter` do mapa (`assets/world/<mapa>/smoke.json`, `world-smoke.js`).
//! É um `DoMapa` sem teto e sem transição (`DoMapa::default`).
pub use crate::do_mapa::DoMapa as Fumaca;

pub const ALCANCE_PC_M: f32 = 250.0;
pub const ALCANCE_CELULAR_M: f32 = 120.0;
