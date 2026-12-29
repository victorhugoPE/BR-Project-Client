//! Chão, prédios, objetos, água, grama, céu, neblina, dia e noite.
//!
//! `Mundo` é uma `placa::Parte`. Quem usa lê os arquivos (ou recebe de `arquivos`), preenche as
//! estruturas de [`entrada`] e adiciona por mapa; o envio à placa é repartido entre os quadros.
pub mod agua;
pub mod ambiente;
mod ceu;
pub mod chao;
mod chuva;
pub mod clima;
mod consultas;
pub mod corte;
mod desenho;
pub mod entrada;
mod globais;
pub mod grama;
mod halos;
mod luz;
mod masmorra;
mod mundo;
pub mod objetos;
mod postes;
pub mod predios;
mod quadro_de_luzes;
mod raios;
mod ruido;
mod sombra;
mod tempo;
pub mod textura;
pub mod tracar;
mod vagalumes;
mod vitrais;

pub use luz::{LUZES_PONTUAIS, LuzDaCena, LuzPontual, LuzesLocais, NevoaAtmosferica};
pub use mundo::{Contadores, Detalhe, Mundo, Nivel, Ocultar};
pub use sombra::luz_das_sombras;
pub use tracar::{Superficie, Toque};
