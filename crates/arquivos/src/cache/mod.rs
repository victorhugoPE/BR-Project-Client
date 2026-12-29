//! Cache que sobrevive entre visitas. Só guarda o que tem versão ou hash no nome.
use bytes::Bytes;
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;

#[cfg(target_arch = "wasm32")]
pub mod web;
#[cfg(target_arch = "wasm32")]
pub use web::CacheWeb;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entrada {
    pub chave: String,
    pub bytes: u64,
    /// Quando foi gravada (ou lida por último), em qualquer unidade crescente.
    pub quando: u64,
}

pub trait Cache {
    fn ler(&self, chave: &str) -> LocalBoxFuture<'static, Option<Bytes>>;
    fn gravar(&self, chave: &str, dados: Bytes) -> LocalBoxFuture<'static, bool>;
    fn apagar(&self, chave: &str) -> LocalBoxFuture<'static, ()>;
    fn entradas(&self) -> LocalBoxFuture<'static, Vec<Entrada>>;
    fn limpar(&self) -> LocalBoxFuture<'static, ()>;
    /// Cota que o navegador informa, quando informa.
    fn cota(&self) -> LocalBoxFuture<'static, Option<u64>> {
        async { None }.boxed_local()
    }
}

/// Teto de disco do cliente anterior (`zone-policy.js`): 300 MB no celular, 1 GB no computador.
#[must_use]
pub fn teto_de_disco(celular: bool) -> u64 {
    (if celular { 300 } else { 1024 }) * 1024 * 1024
}

/// Marca do pacote publicado: nunca sai, ou a visita seguinte apaga o cache inteiro à toa.
pub const CHAVE_DA_EPOCA: &str = "/_brpc_pacote";
/// Quem lê só regrava a hora depois disto: uma gravação a cada tanto, não uma por leitura.
pub const TOQUE_MS: u64 = 6 * 60 * 60 * 1000;

#[must_use]
pub fn precisa_tocar(gravado_em: u64, agora: u64) -> bool {
    agora.saturating_sub(gravado_em) >= TOQUE_MS
}

/// Menos usados primeiro, até caber em `min(teto, metade da cota)`.
#[must_use]
pub fn descartes(mut entradas: Vec<Entrada>, teto: u64, cota: Option<u64>) -> Vec<String> {
    let teto = cota.filter(|c| *c > 0).map_or(teto, |c| teto.min(c / 2));
    let mut total: u64 = entradas.iter().map(|e| e.bytes).sum();
    entradas.sort_by_key(|e| e.quando);
    let mut fora = Vec::new();
    for e in entradas {
        if total <= teto {
            break;
        }
        // No navegador a chave é a URL inteira.
        if e.chave.ends_with(CHAVE_DA_EPOCA) {
            continue;
        }
        total -= e.bytes;
        fora.push(e.chave);
    }
    fora
}

pub async fn aparar(cache: &dyn Cache, teto: u64) -> usize {
    let fora = descartes(cache.entradas().await, teto, cache.cota().await);
    for chave in &fora {
        cache.apagar(chave).await;
    }
    fora.len()
}

/// Cache em memória, para os testes e para aparelho sem armazenamento.
#[derive(Default)]
pub struct CacheMemoria {
    itens: RefCell<HashMap<String, (Bytes, u64)>>,
    relogio: Cell<u64>,
}

impl CacheMemoria {
    fn agora(&self) -> u64 {
        self.relogio.set(self.relogio.get() + 1);
        self.relogio.get()
    }

    /// Estraga um item de propósito (teste da autocura).
    pub fn corromper(&self, chave: &str) -> bool {
        let mut itens = self.itens.borrow_mut();
        let Some((dados, _)) = itens.get_mut(chave) else {
            return false;
        };
        let mut v = dados.to_vec();
        if let Some(b) = v.first_mut() {
            *b ^= 0xff;
        }
        *dados = v.into();
        true
    }

    #[must_use]
    pub fn chaves(&self) -> Vec<String> {
        self.itens.borrow().keys().cloned().collect()
    }
}

impl Cache for CacheMemoria {
    fn ler(&self, chave: &str) -> LocalBoxFuture<'static, Option<Bytes>> {
        let agora = self.agora();
        let v = self.itens.borrow_mut().get_mut(chave).map(|(d, q)| {
            *q = agora;
            d.clone()
        });
        async move { v }.boxed_local()
    }

    fn gravar(&self, chave: &str, dados: Bytes) -> LocalBoxFuture<'static, bool> {
        let agora = self.agora();
        self.itens
            .borrow_mut()
            .insert(chave.to_string(), (dados, agora));
        async { true }.boxed_local()
    }

    fn apagar(&self, chave: &str) -> LocalBoxFuture<'static, ()> {
        self.itens.borrow_mut().remove(chave);
        async {}.boxed_local()
    }

    fn entradas(&self) -> LocalBoxFuture<'static, Vec<Entrada>> {
        let v = self
            .itens
            .borrow()
            .iter()
            .map(|(c, (d, q))| Entrada {
                chave: c.clone(),
                bytes: d.len() as u64,
                quando: *q,
            })
            .collect();
        async move { v }.boxed_local()
    }

    fn limpar(&self) -> LocalBoxFuture<'static, ()> {
        self.itens.borrow_mut().clear();
        async {}.boxed_local()
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn descarta_os_mais_antigos_ate_caber() {
        let e = |chave: &str, bytes, quando| Entrada {
            chave: chave.into(),
            bytes,
            quando,
        };
        let lista = vec![e("novo", 50, 3), e("velho", 50, 1), e("meio", 50, 2)];
        assert_eq!(descartes(lista.clone(), 100, None), ["velho"]);
        assert_eq!(descartes(lista.clone(), 100, Some(100)), ["velho", "meio"]);
        assert!(descartes(lista, 1000, None).is_empty());
    }

    #[test]
    fn a_marca_do_pacote_nunca_sai_e_o_toque_e_raro() {
        let e = |chave: &str, bytes, quando| Entrada {
            chave: chave.into(),
            bytes,
            quando,
        };
        let lista = vec![
            e("https://x/_brpc_pacote", 20, 1),
            e("/corpo", 50, 2),
            e("/vizinho", 60, 3),
        ];
        assert_eq!(descartes(lista.clone(), 100, None), ["/corpo"]);
        assert_eq!(descartes(lista, 0, None), ["/corpo", "/vizinho"]);
        assert!(!precisa_tocar(1000, 1000 + TOQUE_MS - 1));
        assert!(precisa_tocar(1000, 1000 + TOQUE_MS));
        assert!(!precisa_tocar(5000, 1000), "relógio voltou");
    }
}
