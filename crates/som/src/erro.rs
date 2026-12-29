#[derive(Debug, thiserror::Error)]
pub enum ErroSom {
    #[error("{0}: JSON inválido: {1}")]
    Json(&'static str, serde_json::Error),
}
