//! A camada comprimida (`ferramentas/comprimir-pacote.mjs`): os mesmos bytes dos chunks e das
//! texturas soltas, em fatias zstd e depois cifrados. É opcional: o que ela não tem, ou não
//! entrega, vem pelo caminho de sempre.
use super::{Pacote, decifrar};
use crate::agendador::Prioridade;
use crate::baixador::Conferir;
use crate::cancelar::Cancelamento;
use crate::erro::{Erro, json};
use crate::leitores::zstd;
use crate::transporte::Transporte;
use bytes::Bytes;
use futures_util::future::join;
use serde::Deserialize;
use std::collections::HashMap;
use std::rc::Rc;

/// Letras do SHA-256 no índice; quem garante o conteúdo é o AES-GCM.
const NOME: usize = 16;
const PASTA: &str = "/rs/dados/pacote";
const NUVEM: &str = "/rs/dados/nuvem";
/// Nenhum arquivo do pacote chega perto disto aberto.
const ABERTO_MAXIMO: usize = 64 << 20;

/// `[nome (começo do SHA-256 do arquivo cifrado), bytes, bytes aberto, começo do SHA-256 aberto]`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Item(pub String, pub u64, pub usize, pub String);

impl Item {
    /// Nomes só com hexadecimais (vão parar em URL) e tamanho aberto dentro do teto.
    pub(super) fn valido(&self) -> bool {
        let hex = |s: &str| s.len() == NOME && s.bytes().all(|b| b.is_ascii_hexdigit());
        hex(&self.0) && hex(&self.3) && self.2 <= ABERTO_MAXIMO
    }
}

#[derive(Debug, Deserialize)]
pub struct Camada {
    versao: u32,
    pub kid: String,
    /// Pelo SHA-256 do chunk original: chunk republicado deixa de casar e vem pelo caminho antigo.
    chunks: HashMap<String, Item>,
    arquivos: HashMap<String, Item>,
    /// Versão dos segundos nomes em `/rs/dados/nuvem`; sem ela, só os endereços de sempre.
    #[serde(default)]
    nuvem: Option<String>,
}

impl Camada {
    pub fn ler(onde: &str, bytes: &[u8]) -> Result<Self, Erro> {
        let c: Self = json(onde, bytes)?;
        let hex = |s: &String| !s.is_empty() && s.bytes().all(|b| b.is_ascii_hexdigit());
        if c.versao != 1
            || !c.nuvem.as_ref().is_none_or(hex)
            || !c
                .chunks
                .values()
                .chain(c.arquivos.values())
                .all(Item::valido)
        {
            return Err(Erro::formato(onde, "camada não suportada"));
        }
        Ok(c)
    }

    #[must_use]
    pub fn chunk(&self, sha256: &str) -> Option<&Item> {
        self.chunks.get(sha256.get(..NOME)?)
    }

    /// O mesmo arquivo com nome `.bin`, que a Cloudflare guarda; `.ktx2` e `.pack` ela não guarda e
    /// iriam todos ao servidor. No disco é o mesmo arquivo (`ferramentas/nuvem.ps1`).
    #[must_use]
    pub fn na_nuvem(&self, caminho: &str) -> Option<String> {
        let versao = self.nuvem.as_deref()?;
        let (caminho, do_arquivo) = match caminho.split_once("?v=") {
            Some((c, v)) => (c, format!("-{v}")),
            None => (caminho, String::new()),
        };
        let vai = (caminho.starts_with("/characters/ktx2/") && caminho.ends_with(".ktx2"))
            || (caminho.starts_with("/scenes/") && caminho.ends_with(".pack"));
        vai.then(|| format!("{NUVEM}{caminho}.bin?v={versao}{do_arquivo}"))
    }

    /// `versao`: a que o manifesto da cena diz; diferente da comprimida, o arquivo mudou.
    #[must_use]
    pub fn arquivo(&self, caminho: &str, versao: Option<&str>) -> Option<&Item> {
        self.arquivos
            .get(caminho)
            .filter(|i| versao.is_none_or(|v| i.3.starts_with(v)))
    }
}

/// O que pode estar na camada, para o resto não esperar por ela.
#[must_use]
pub fn cabe(caminho: &str) -> bool {
    [".ktx2", ".bin"].iter().any(|f| caminho.ends_with(f))
}

/// O segundo nome não serviu: vale o endereço de sempre.
pub(super) fn falta(vindo: &Result<Bytes, Erro>, nuvem: &str) -> bool {
    match vindo {
        Ok(_) | Err(Erro::Cancelado) => false,
        Err(e) => {
            log::warn!("{nuvem}: {e}");
            true
        }
    }
}

/// Amarra o cifrado aos bytes originais que ele traz.
fn aad(original: &str) -> String {
    format!("elbera-z1:{original}")
}

/// Abre fatia por fatia; quem chama cede a vez entre uma e outra.
pub struct Abrindo<'a> {
    onde: &'a str,
    resto: &'a [u8],
    aberto: usize,
    saida: Vec<u8>,
}

impl<'a> Abrindo<'a> {
    #[must_use]
    pub fn novo(onde: &'a str, dados: &'a [u8], aberto: usize) -> Self {
        Self {
            onde,
            resto: dados,
            aberto,
            saida: Vec::with_capacity(aberto.min(ABERTO_MAXIMO)),
        }
    }

    /// `false` quando acabou.
    pub fn fatia(&mut self) -> Result<bool, Erro> {
        if self.resto.is_empty() {
            return Ok(false);
        }
        let teto = self.aberto.saturating_sub(self.saida.len());
        zstd::abrir_quadro(self.onde, &mut self.resto, teto, &mut self.saida)?;
        Ok(!self.resto.is_empty())
    }

    pub fn fim(self) -> Result<Vec<u8>, Erro> {
        if self.saida.len() != self.aberto || !self.resto.is_empty() {
            return Err(Erro::formato(
                self.onde,
                "tamanho aberto diferente do índice",
            ));
        }
        Ok(self.saida)
    }
}

impl<T: Transporte + 'static> Pacote<T> {
    /// O índice da camada comprimida, lido uma vez. Falha de rede vale só para este pedido.
    pub(super) async fn camada(&self, c: &Cancelamento) -> Option<Rc<Camada>> {
        if let Some(k) = self.estado.borrow().camada.clone() {
            return k;
        }
        let url = format!("{}/{}.json", PASTA, self.perfil.nome());
        // A chave vai junto: sem ela nada da camada abre. Se faltar, o erro aparece no uso.
        let (indice, _) = join(
            self.baixador
                .baixar(&url, Prioridade::P0, c, Conferir::Nada, 0),
            self.chave(None, c),
        )
        .await;
        let lida = match indice {
            Ok(d) => match Camada::ler(&url, &d) {
                Ok(k) => Some(Rc::new(k)),
                Err(e) => {
                    log::warn!("camada comprimida: {e}");
                    None
                }
            },
            Err(Erro::Http { status: 404, .. }) => None,
            Err(_) => return None,
        };
        self.estado.borrow_mut().camada = Some(lida.clone());
        lida
    }

    pub(super) async fn arquivo_comprimido(
        &self,
        caminho: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Option<Bytes>, Erro> {
        let limpo = caminho.split_once('?').map_or(caminho, |(p, _)| p);
        if !cabe(limpo) {
            return Ok(None);
        }
        let Some(k) = self.camada(c).await else {
            return Ok(None);
        };
        let versao = self
            .estado
            .borrow()
            .arquivos
            .get(limpo)
            .map(|a| a.v.clone());
        let Some(item) = k.arquivo(limpo, versao.as_deref()) else {
            return Ok(None);
        };
        self.abrir_comprimido(&k, item, prioridade, c).await
    }

    /// `None`: a camada não entregou, e quem pediu segue pelo arquivo original.
    pub(super) async fn abrir_comprimido(
        &self,
        k: &Camada,
        item: &Item,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Option<Bytes>, Erro> {
        let url = self.url_do_comprimido(item);
        match self
            .trazer_comprimido(&url, &k.kid, item, prioridade, c)
            .await
        {
            Ok(d) => Ok(Some(d)),
            Err(e @ (Erro::Cancelado | Erro::Rede { .. } | Erro::Tempo(_))) => Err(e),
            Err(e) => {
                log::warn!("comprimido {}: {e}", item.0);
                Ok(None)
            }
        }
    }

    pub(super) async fn trazer_comprimido(
        &self,
        url: &str,
        kid: &str,
        item: &Item,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Bytes, Erro> {
        let Item(nome, bytes, aberto, original) = item;
        let chave = self.chave(Some(kid), c).await?;
        let cifrado = self
            .baixador
            .baixar(url, prioridade, c, Conferir::Versao(nome.clone()), *bytes)
            .await?;
        let zstd = decifrar(&chave, &aad(original), &cifrado).await?;
        drop(cifrado);
        let mut abrindo = Abrindo::novo(nome, &zstd, *aberto);
        while abrindo.fatia()? {
            // Cada fatia são alguns milissegundos no celular: o quadro passa na frente.
            self.baixador.dormir(0).await;
        }
        abrindo.fim().map(Bytes::from)
    }

    pub(super) fn url_do_comprimido(&self, item: &Item) -> String {
        format!("{}/{}/{}.bin", PASTA, self.perfil.nome(), item.0)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    fn quadro(d: &[u8]) -> Vec<u8> {
        ruzstd::encoding::compress_to_vec(d, ruzstd::encoding::CompressionLevel::Fastest)
    }

    fn abrir(dados: &[u8], aberto: usize) -> Result<Vec<u8>, Erro> {
        let mut a = Abrindo::novo("t", dados, aberto);
        while a.fatia()? {}
        a.fim()
    }

    #[test]
    fn varias_fatias_voltam_identicas() {
        let claro: Vec<u8> = (0..700_000u32)
            .map(|i| (i.wrapping_mul(i) >> 7) as u8)
            .collect();
        let junto: Vec<u8> = claro.chunks(1 << 18).flat_map(quadro).collect();
        assert_eq!(abrir(&junto, claro.len()).unwrap(), claro);
        assert!(abrir(&junto, claro.len() - 1).is_err());
        assert!(abrir(&junto, claro.len() + 1).is_err());
        assert!(abrir(&junto[..junto.len() - 9], claro.len()).is_err());
        assert!(abrir(b"lixo que nao e zstd", 10).is_err());
    }

    #[test]
    fn so_vale_para_a_mesma_versao_do_original() {
        let nome = "0123456789abcdef";
        let texto = format!(
            r#"{{"versao":1,"kid":"k","chunks":{{"{nome}":["{nome}",5,9,"{nome}"]}},
                "arquivos":{{"/a.bc7.ktx2":["{nome}",5,9,"{nome}"]}}}}"#
        );
        let c = Camada::ler("c", texto.as_bytes()).unwrap();
        assert!(c.chunk(&nome.repeat(4)).is_some());
        assert!(c.chunk(&"f".repeat(64)).is_none());
        assert!(c.arquivo("/a.bc7.ktx2", None).is_some());
        assert!(c.arquivo("/a.bc7.ktx2", Some("0123456789abcdef")).is_some());
        assert!(c.arquivo("/a.bc7.ktx2", Some("ffff")).is_none());
        let ruim = texto.replace(r#""versao":1"#, r#""versao":2"#);
        assert!(Camada::ler("c", ruim.as_bytes()).is_err());
        let fuga = texto.replace(
            &format!(r#"["{nome}""#),
            r#"["../../../../../segredo/chave.json""#,
        );
        assert!(Camada::ler("c", fuga.as_bytes()).is_err());
    }
}
