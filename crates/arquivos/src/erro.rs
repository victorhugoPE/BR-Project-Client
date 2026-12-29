/// Erro de carga. `Clone` porque quem pede o mesmo arquivo recebe o mesmo resultado.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum Erro {
    #[error("rede: {url}: {detalhe}")]
    Rede { url: String, detalhe: String },
    #[error("HTTP {status}: {url}")]
    Http { status: u16, url: String },
    #[error("tempo esgotado: {0}")]
    Tempo(String),
    #[error("cancelado")]
    Cancelado,
    #[error("formato inválido em {onde}: {detalhe}")]
    Formato { onde: String, detalhe: String },
    #[error("integridade: {0}")]
    Integridade(String),
    #[error("não decifrou: {0}")]
    Cifra(String),
    #[error("não encontrado: {0}")]
    NaoEncontrado(String),
}

impl Erro {
    pub fn formato(onde: impl Into<String>, detalhe: impl ToString) -> Self {
        Self::Formato {
            onde: onde.into(),
            detalhe: detalhe.to_string(),
        }
    }

    /// Vale tentar de novo?
    #[must_use]
    pub fn passageiro(&self) -> bool {
        match self {
            Self::Rede { .. } | Self::Tempo(_) | Self::Integridade(_) => true,
            Self::Http { status, .. } => *status >= 500 || *status == 408 || *status == 429,
            _ => false,
        }
    }
}

/// Lê JSON de um arquivo externo, com o nome dele no erro.
pub fn json<T: serde::de::DeserializeOwned>(onde: &str, bytes: &[u8]) -> Result<T, Erro> {
    serde_json::from_slice(bytes).map_err(|e| Erro::formato(onde, e))
}
