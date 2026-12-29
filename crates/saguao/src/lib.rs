//! O 3D das telas de fora do jogo: seleção e criação de personagem, boneco do inventário e retrato.
//!
//! Cada uma é uma **tela** própria (um `OffscreenCanvas` transparente sobre o fundo CSS do
//! cliente, que fica como está). `app` repassa os `ParaSaguao`, carrega o que `pedidos` devolver,
//! chama `avancar` e desenha as telas `sujas` com `pintar` (ou `telas::Superficies` no navegador).
pub mod camera;
mod desenho;
pub mod ficha;
pub mod figura;
pub mod luz;
mod memoria;
pub use contratos::saguao as recados;
mod saguao;
#[cfg(target_arch = "wasm32")]
pub mod superficie;
pub mod toque;

pub use ficha::{Figura, figura, pedido, roupa_inicial};
pub use recados::{Cenario, DoSaguao, Ficha, Medida, ParaSaguao, Situacao, Uso, Vestes};
pub use saguao::{Saguao, pixels};
