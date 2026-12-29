//! Cache Storage; sem ele (HTTP sem segurança, modo privado), IndexedDB; sem os dois, nada.
use super::{Cache, Entrada, precisa_tocar};
use bytes::Bytes;
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use js_sys::{Array, Promise, Reflect, Uint8Array};
use std::rc::Rc;
use wasm_bindgen::closure::Closure;
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::JsFuture;
use web_sys::{
    CacheStorage, Headers, IdbDatabase, IdbFactory, IdbOpenDbRequest, IdbRequest,
    IdbTransactionMode, Request, Response, ResponseInit,
};

const NOME: &str = "brpc-rs-arquivos-v1";
const GRAVADO: &str = "x-gravado-em";
const TAMANHO: &str = "x-bytes";
const LOJA: &str = "respostas";

enum Fundo {
    Storage(web_sys::Cache),
    Idb(IdbDatabase),
}

#[derive(Clone)]
pub struct CacheWeb(Rc<Option<Fundo>>);

fn propriedade<T: JsCast>(nome: &str) -> Option<T> {
    Reflect::get(&js_sys::global(), &nome.into())
        .ok()?
        .dyn_into()
        .ok()
}

async fn esperar(p: Promise) -> Option<JsValue> {
    JsFuture::from(p).await.ok()
}

/// Transforma um pedido do IndexedDB (eventos) em promessa.
fn prometer(pedido: &IdbRequest) -> Promise {
    let pedido = pedido.clone();
    Promise::new(&mut |ok, falhou| {
        let p = pedido.clone();
        let certo = Closure::once_into_js(move || {
            let _ = ok.call1(&JsValue::NULL, &p.result().unwrap_or(JsValue::NULL));
        });
        pedido.set_onsuccess(Some(certo.unchecked_ref()));
        pedido.set_onerror(Some(&falhou));
    })
}

async fn abrir_idb() -> Option<IdbDatabase> {
    let fabrica: IdbFactory = propriedade("indexedDB")?;
    let pedido: IdbOpenDbRequest = fabrica.open_with_u32(NOME, 1).ok()?;
    let p = pedido.clone();
    let criar = Closure::once_into_js(move || {
        if let Ok(db) = p.result().and_then(JsCast::dyn_into::<IdbDatabase>) {
            let _ = db.create_object_store(LOJA);
        }
    });
    pedido.set_onupgradeneeded(Some(criar.unchecked_ref()));
    esperar(prometer(&pedido)).await?.dyn_into().ok()
}

fn loja(db: &IdbDatabase, modo: IdbTransactionMode) -> Option<web_sys::IdbObjectStore> {
    db.transaction_with_str_and_mode(LOJA, modo)
        .ok()?
        .object_store(LOJA)
        .ok()
}

impl CacheWeb {
    pub async fn abrir() -> Self {
        if let Some(caches) = propriedade::<CacheStorage>("caches")
            && let Some(c) = esperar(caches.open(NOME)).await
            && let Ok(c) = c.dyn_into()
        {
            return Self(Rc::new(Some(Fundo::Storage(c))));
        }
        Self(Rc::new(abrir_idb().await.map(Fundo::Idb)))
    }

    async fn procurar(c: &web_sys::Cache, chave: &str) -> Option<Response> {
        esperar(c.match_with_str(chave)).await?.dyn_into().ok()
    }

    /// Devolve os bytes e, se a marca de uso já está velha, pede para regravá-la.
    async fn ler_agora(&self, chave: String) -> Option<Bytes> {
        let usado_em: Option<u64>;
        let buffer = match self.0.as_ref().as_ref()? {
            Fundo::Storage(c) => {
                let r = Self::procurar(c, &chave).await?;
                usado_em = r
                    .headers()
                    .get(GRAVADO)
                    .ok()
                    .flatten()
                    .and_then(|v| v.parse().ok());
                esperar(r.array_buffer().ok()?).await?
            }
            Fundo::Idb(db) => {
                let pedido = loja(db, IdbTransactionMode::Readonly)?
                    .get(&chave.as_str().into())
                    .ok()?;
                let linha = esperar(prometer(&pedido)).await?;
                usado_em = Reflect::get(&linha, &"quando".into())
                    .ok()
                    .and_then(|v| v.as_f64())
                    .map(|v| v as u64);
                Reflect::get(&linha, &"dados".into()).ok()?
            }
        };
        if buffer.is_undefined() {
            return None;
        }
        let dados: Bytes = Uint8Array::new(&buffer).to_vec().into();
        // Regravar é o que o "menos usado sai primeiro" enxerga; fora do caminho de quem lê.
        if usado_em.is_some_and(|t| precisa_tocar(t, js_sys::Date::now() as u64)) {
            let (eu, copia) = (self.clone(), dados.clone());
            wasm_bindgen_futures::spawn_local(async move {
                let _ = eu.gravar_agora(chave, copia).await;
            });
        }
        Some(dados)
    }

    async fn gravar_agora(&self, chave: String, dados: Bytes) -> Option<()> {
        let copia = Uint8Array::from(dados.as_ref());
        let agora = js_sys::Date::now();
        match self.0.as_ref().as_ref()? {
            Fundo::Storage(c) => {
                let cabecalhos = Headers::new().ok()?;
                cabecalhos.set(GRAVADO, &format!("{agora:.0}")).ok()?;
                cabecalhos.set(TAMANHO, &dados.len().to_string()).ok()?;
                let opcoes = ResponseInit::new();
                opcoes.set_headers(&cabecalhos);
                let r =
                    Response::new_with_opt_buffer_source_and_init(Some(&copia), &opcoes).ok()?;
                esperar(c.put_with_str(&chave, &r)).await?;
            }
            Fundo::Idb(db) => {
                let linha = js_sys::Object::new();
                Reflect::set(&linha, &"dados".into(), &copia.buffer()).ok()?;
                Reflect::set(&linha, &"quando".into(), &agora.into()).ok()?;
                Reflect::set(&linha, &"bytes".into(), &(dados.len() as f64).into()).ok()?;
                let pedido = loja(db, IdbTransactionMode::Readwrite)?
                    .put_with_key(&linha, &chave.into())
                    .ok()?;
                esperar(prometer(&pedido)).await?;
            }
        }
        Some(())
    }

    async fn apagar_agora(&self, chave: String) -> Option<()> {
        match self.0.as_ref().as_ref()? {
            Fundo::Storage(c) => {
                esperar(c.delete_with_str(&chave)).await?;
            }
            Fundo::Idb(db) => {
                let pedido = loja(db, IdbTransactionMode::Readwrite)?
                    .delete(&chave.into())
                    .ok()?;
                esperar(prometer(&pedido)).await?;
            }
        }
        Some(())
    }

    async fn listar_agora(&self) -> Option<Vec<Entrada>> {
        let mut saida = Vec::new();
        match self.0.as_ref().as_ref()? {
            Fundo::Storage(c) => {
                let chaves: Array = esperar(c.keys()).await?.dyn_into().ok()?;
                for pedido in chaves.iter() {
                    let pedido: Request = pedido.dyn_into().ok()?;
                    let url = pedido.url();
                    let Some(r) = Self::procurar(c, &url).await else {
                        continue;
                    };
                    let numero = |n| {
                        r.headers()
                            .get(n)
                            .ok()
                            .flatten()
                            .and_then(|v| v.parse().ok())
                    };
                    saida.push(Entrada {
                        bytes: numero(TAMANHO).unwrap_or(0),
                        quando: numero(GRAVADO).unwrap_or(0),
                        chave: url,
                    });
                }
            }
            Fundo::Idb(db) => {
                let pedido = loja(db, IdbTransactionMode::Readonly)?
                    .get_all_keys()
                    .ok()?;
                let chaves: Array = esperar(prometer(&pedido)).await?.dyn_into().ok()?;
                for chave in chaves.iter() {
                    let pedido = loja(db, IdbTransactionMode::Readonly)?.get(&chave).ok()?;
                    let linha = esperar(prometer(&pedido)).await?;
                    let numero = |n: &str| {
                        Reflect::get(&linha, &n.into())
                            .ok()
                            .and_then(|v| v.as_f64())
                            .map_or(0, |v| v as u64)
                    };
                    saida.push(Entrada {
                        chave: chave.as_string()?,
                        bytes: numero("bytes"),
                        quando: numero("quando"),
                    });
                }
            }
        }
        Some(saida)
    }

    async fn limpar_agora(&self) {
        for e in self.listar_agora().await.unwrap_or_default() {
            let _ = self.apagar_agora(e.chave).await;
        }
    }
}

impl Cache for CacheWeb {
    fn ler(&self, chave: &str) -> LocalBoxFuture<'static, Option<Bytes>> {
        let (eu, chave) = (self.clone(), chave.to_string());
        async move { eu.ler_agora(chave).await }.boxed_local()
    }

    fn gravar(&self, chave: &str, dados: Bytes) -> LocalBoxFuture<'static, bool> {
        let (eu, chave) = (self.clone(), chave.to_string());
        async move { eu.gravar_agora(chave, dados).await.is_some() }.boxed_local()
    }

    fn apagar(&self, chave: &str) -> LocalBoxFuture<'static, ()> {
        let (eu, chave) = (self.clone(), chave.to_string());
        async move {
            let _ = eu.apagar_agora(chave).await;
        }
        .boxed_local()
    }

    fn entradas(&self) -> LocalBoxFuture<'static, Vec<Entrada>> {
        let eu = self.clone();
        async move { eu.listar_agora().await.unwrap_or_default() }.boxed_local()
    }

    fn limpar(&self) -> LocalBoxFuture<'static, ()> {
        let eu = self.clone();
        async move { eu.limpar_agora().await }.boxed_local()
    }

    fn cota(&self) -> LocalBoxFuture<'static, Option<u64>> {
        async {
            let navegador: JsValue = propriedade::<js_sys::Object>("navigator")?.into();
            let storage: web_sys::StorageManager = Reflect::get(&navegador, &"storage".into())
                .ok()?
                .dyn_into()
                .ok()?;
            let estimativa = esperar(storage.estimate().ok()?).await?;
            Reflect::get(&estimativa, &"quota".into())
                .ok()?
                .as_f64()
                .map(|v| v as u64)
        }
        .boxed_local()
    }
}
