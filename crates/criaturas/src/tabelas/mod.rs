//! O que `arquivos` não resolve: a tabela do peão e a altura do nome.
pub mod ancora;
pub mod peao;

#[derive(Debug, thiserror::Error)]
pub enum ErroDeTabela {
    #[error("tabela {0}: {1}")]
    Json(&'static str, serde_json::Error),
}

pub(crate) fn ler<T: serde::de::DeserializeOwned>(
    nome: &'static str,
    bytes: &[u8],
) -> Result<T, ErroDeTabela> {
    serde_json::from_slice(bytes).map_err(|e| ErroDeTabela::Json(nome, e))
}
