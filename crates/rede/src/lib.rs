//! Conversa com o gateway do cliente anterior: mensagens tipadas, pedidos, conexão.
//! Referência: cliente anterior `editor/world/js/net.js`, `app/connection.js`, `gateway/src/bridge.js`.
pub mod conexao;
mod frouxo;
pub mod mensagem;
pub mod pedido;
pub mod transporte;
#[cfg(target_arch = "wasm32")]
pub mod web;

pub use conexao::{Conexao, Evento, Retomada};
pub use mensagem::{Recebida, Servidor, interpretar};
pub use pedido::Pedido;
pub use transporte::{EventoTransporte, Memoria, Transporte};
