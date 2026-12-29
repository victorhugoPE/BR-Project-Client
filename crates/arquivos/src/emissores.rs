//! Os `Emitter` colocados nos mapas e o que eles usam: arquivos só do jogo novo (o cliente anterior não os
//! tem), todos sob `BASE_EMISSORES` e todos opcionais.
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::transporte::Transporte;
use bytes::Bytes;

pub const BASE_EMISSORES: &str = "/rs/dados/emissores";
/// Manifesto, texturas e malhas que os emissores usam e o cliente anterior não serve.
pub(crate) const RECURSOS: &str = "/rs/dados/emissores/recursos";

/// JSON e binário de um conjunto de malhas.
pub type Par = (Bytes, Bytes);

impl<T: Transporte + 'static> Arquivos<T> {
    /// `{"emitters": [...]}` do mapa, se houver.
    pub async fn emissores_do_mapa(
        &self,
        tile: &str,
        c: &Cancelamento,
    ) -> Result<Option<Bytes>, Erro> {
        let url = format!("{BASE_EMISSORES}/{tile}.json");
        self.opcional(&url, Prioridade::P2, c).await
    }

    /// Os quadros da `cachoeira` ou da `agua` (`ferramentas/quadros_da_*.py`).
    pub async fn quadros(&self, nome: &str, c: &Cancelamento) -> Result<Option<Bytes>, Erro> {
        let url = format!("{RECURSOS}/{nome}.png");
        self.opcional(&url, Prioridade::P2, c).await
    }

    /// Malhas dos emissores: `nome` é `emissores-malhas` ou `emissores-malhas-vert`.
    pub async fn malhas_dos_emissores(
        &self,
        nome: &str,
        c: &Cancelamento,
    ) -> Result<Option<Par>, Erro> {
        let json = format!("{RECURSOS}/{nome}.json");
        let bin = format!("{RECURSOS}/{nome}.bin");
        let (json, bin) = futures_util::future::join(
            self.opcional(&json, Prioridade::P2, c),
            self.opcional(&bin, Prioridade::P2, c),
        )
        .await;
        Ok(json?.zip(bin?))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes;
