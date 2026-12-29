//! Criaturas e personagens: qual modelo, quais texturas e quais animações, pelas regras do cliente anterior
//! (`entities.js`, `character.js`, `armor.js`, `equipment.js`, `appearance.js`).
pub mod tipos;

mod armadura;
mod criatura;
pub mod extras;
pub mod monstros;
mod personagem;
pub use personagem::id_do_modelo;
mod texturas;
