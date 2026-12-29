//! O chão: mistura de camadas só onde há peso, chão já misturado longe e só neblina além dela.
pub mod malha;
pub mod mistura;
pub mod superficie;

mod desenho;
mod envio;
mod escalas;
mod escalas_dos_mapas;
pub mod fio;
mod preparo;
pub use desenho::{ChaoNaPlaca, DesenhoDoChao, Limites, Piso};
pub use envio::ChaoEmEnvio;
pub use preparo::{ChaoPreparado, preparar, preparar_vizinho};
