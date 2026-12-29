//! WebGPU: aparelho, memória de vídeo e ordem do desenho.
//!
//! Espaço de cor: texturas `*Srgb` chegam ao shader já lineares e todo shader termina em `saida`
//! (`comum.wgsl`). Há dois caminhos, escolhidos uma vez ao abrir:
//! - linear (computador, como o alvo intermediário do cliente anterior em `interlude-shaders.js`): o alvo é
//!   sRGB, o shader grava linear e a mistura é linear;
//! - `Placa::escrevendo_srgb` (celular, o cliente anterior sem passada final): o alvo não tem sRGB, o shader
//!   grava a cor codificada e a placa mistura nesses valores.
//!
//! `acabamento` só corta em 1 por padrão; a curva ACES do cliente anterior é opção (`Quadro::tom`) e só vale no
//! caminho linear.
pub mod camera;
mod captura;
mod cor_media;
mod dono;
pub mod erro;
pub mod ktx2;
mod luzes;
pub mod malha;
mod parte;
mod pipeline;
mod placa;
mod pos;
mod quadro;
pub mod sintetica;
mod sombra;
mod tempo;
mod textura;

pub use camera::{Camera, Tom};
pub use cor_media::cor_media;
pub use dono::{Dono, Liberavel};
pub use erro::ErroPlaca;
pub use luzes::{
    Candidata, Escolha, LUZES_NO_CELULAR, LUZES_NO_COMPUTADOR, LuzPontual, MARCA_DE_MAGIA,
    MAXIMO_DE_LUZES, importancia,
};
pub use malha::Malha;
pub use parte::{Fase, Parte};
pub use pipeline::Receita;
pub use placa::{Capacidades, Opcoes, Placa};
pub use pos::Pos;
pub use quadro::{FORMATO_PROFUNDIDADE, Quadro};
pub use sombra::{Qualidade, Recepcao, SOMBRA_WGSL, Sombra, Tique, VistaDaLuz};
pub use textura::Textura;
pub use wgpu;
