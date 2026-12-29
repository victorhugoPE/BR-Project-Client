//! Como os bytes chegam: `fetch` no Worker, ou HTTP simples nos testes.
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use bytes::Bytes;
use futures_util::future::LocalBoxFuture;
use std::rc::Rc;

#[cfg(target_arch = "wasm32")]
pub mod fetch;
#[cfg(not(target_arch = "wasm32"))]
pub mod http;
pub mod prazo;

#[cfg(target_arch = "wasm32")]
pub use fetch::Fetch;
#[cfg(not(target_arch = "wasm32"))]
pub use http::Http;

#[derive(Debug, Clone)]
pub struct Resposta {
    pub status: u16,
    pub corpo: Bytes,
}

/// Recebe os bytes do corpo de um 200 na ordem em que chegam.
pub type Parte = Rc<dyn Fn(&[u8])>;

pub trait Transporte {
    /// `url` é o caminho no servidor de arquivos ("/scenes/21_19/scene.json?v=...").
    /// Sem `v=`, a resposta é revalidada com o servidor. Desiste depois de um tempo sem receber
    /// nada; não há prazo para o download inteiro.
    fn get(
        &self,
        url: &str,
        prioridade: Prioridade,
        cancelar: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>>;

    /// Como `get`, avisando `parte` a cada pedaço do corpo; a resposta traz o corpo inteiro.
    /// Sem implementação própria, o corpo chega de uma vez.
    fn get_continuo(
        &self,
        url: &str,
        prioridade: Prioridade,
        cancelar: &Cancelamento,
        parte: Parte,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let resposta = self.get(url, prioridade, cancelar);
        Box::pin(async move {
            let r = resposta.await?;
            if r.status == 200 {
                parte(&r.corpo);
            }
            Ok(r)
        })
    }

    fn dormir(&self, ms: u32) -> LocalBoxFuture<'static, ()>;
}

#[must_use]
pub fn versionada(url: &str) -> bool {
    url.split_once('?')
        .is_some_and(|(_, q)| q.split('&').any(|p| p.starts_with("v=")))
}

/// Escapa um caminho para a linha do pedido (há nomes com espaço nos arquivos do jogo).
#[must_use]
pub fn codificar(caminho: &str) -> String {
    let mut s = String::with_capacity(caminho.len());
    for b in caminho.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~/?=&%".contains(&b) {
            s.push(char::from(b));
        } else {
            s.push_str(&format!("%{b:02X}"));
        }
    }
    s
}

#[must_use]
pub fn decodificar(s: &str) -> String {
    let b = s.as_bytes();
    let mut saida = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = b
            .get(i + 1..i + 3)
            .filter(|_| b[i] == b'%')
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(v) => {
                saida.push(v);
                i += 3;
            }
            None => {
                saida.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&saida).into_owned()
}
