//! Regras do mundo: quem está onde, como anda, o que a câmera vê e o combate do jogador.
//! Puro: sem navegador, sem placa e sem relógio (o tempo, em segundos, entra por argumento).
//! A referência é o cliente anterior `editor/world/js` (`entities.js`, `character.js`, `app/*`).
pub mod agua;
pub mod armas;
pub mod camera;
pub mod cenario;
pub mod corpo;
pub mod geodata;
mod jogo;
pub mod piso_bsp;
pub mod portas;
pub mod queda;
pub mod relacao;
pub mod toque;
pub mod veiculo;
pub mod visao;

pub use cenario::{Cenario, SemCena, Toque};
pub use corpo::Golpe;
pub use jogo::{
    Anormal, Aparencia, Aviso, Barra, Cerca, Ceu, Cursor, Desenho, Estado, Jogo, Placa, Pose,
    Queda, STRIDER, TipoAlvo, TipoBrasao, TipoLoja, WYVERN,
};
