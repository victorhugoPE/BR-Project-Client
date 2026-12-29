//! Decide que som toca, onde e quão alto; a página (`pagina/som.js`) toca.
pub mod banco;
pub mod erro;
pub mod magias;
pub mod mundo;
pub mod objetos;
pub mod passos;
pub mod regras;
mod sons;

pub use contratos::som::{Canal, Comando, Volumes};
pub use sons::{Batida, Chove, Marcado, Opcoes, Sons, VOAM};
