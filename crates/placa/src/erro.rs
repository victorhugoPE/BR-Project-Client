use crate::ktx2::{ErroKtx2, Familia};

#[derive(Debug, thiserror::Error)]
pub enum ErroPlaca {
    #[error("WebGPU não disponível")]
    SemWebGpu,
    #[error("nenhuma placa de vídeo atende: {0}")]
    SemAdaptador(String),
    #[error("a placa recusou o aparelho: {0}")]
    Aparelho(String),
    #[error("a tela não pôde ser usada: {0}")]
    Tela(String),
    #[error("a placa não lê texturas {0:?}")]
    FormatoNaoSuportado(Familia),
    #[error("textura de {largura}x{altura} passa do limite de {limite}")]
    TexturaGrande {
        largura: u32,
        altura: u32,
        limite: u32,
    },
    #[error(transparent)]
    Ktx2(#[from] ErroKtx2),
    #[error("falha ao ler a imagem: {0}")]
    Leitura(String),
}

impl ErroPlaca {
    /// Frase pronta para o jogador.
    #[must_use]
    pub fn mensagem_ao_jogador(&self) -> String {
        match self {
            Self::SemWebGpu | Self::SemAdaptador(_) => "Este aparelho ou navegador não tem \
                 WebGPU. Atualize o Chrome (Android 12 ou mais novo) ou o Safari (iOS 26)."
                .into(),
            _ => format!("Não foi possível desenhar o jogo ({self}). Recarregue a página."),
        }
    }
}
