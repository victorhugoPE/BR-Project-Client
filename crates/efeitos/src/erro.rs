#[derive(Debug, thiserror::Error)]
pub enum ErroEfeitos {
    #[error("{0}: JSON inválido: {1}")]
    Json(&'static str, serde_json::Error),
    #[error("{0}: formato inesperado")]
    Formato(&'static str),
    #[error("textura {0}: {1}")]
    Textura(String, String),
}
