//! `fetch` dentro do Worker, com prazo de inatividade e aborto quando o pedido é largado.
use super::prazo::{Prazo, Relogio, ler_corpo};
use super::{Parte, Resposta, Transporte, codificar, versionada};
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use js_sys::{Function, Promise, Reflect, Uint8Array};
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::JsFuture;
use web_sys::{AbortController, Request, RequestCache, RequestInit, Response};

/// Silêncio máximo, até os cabeçalhos e entre um pedaço e outro.
const PRAZO_PARADO_MS: u32 = 45_000;
/// Reserva feita pelo `Content-Length`, para o corpo não crescer aos dobros.
const RESERVA_MAXIMA: usize = 32 << 20;

pub struct Fetch {
    /// "" para a mesma origem do jogo (é o que o servidor exige para entregar a chave).
    base: String,
}

impl Fetch {
    #[must_use]
    pub fn novo(base: impl Into<String>) -> Self {
        Self { base: base.into() }
    }
}

/// Chama uma função do escopo global (serve em Worker e em janela).
pub(crate) fn global(nome: &str) -> Result<(JsValue, Function), JsValue> {
    let g: JsValue = js_sys::global().into();
    let f = Reflect::get(&g, &nome.into())?.dyn_into::<Function>()?;
    Ok((g, f))
}

fn temporizador(ms: u32, f: &Function) -> Result<JsValue, JsValue> {
    let (g, set) = global("setTimeout")?;
    set.call2(&g, f, &ms.into())
}

/// Aborta o `fetch` se o future for largado antes do fim.
struct Guarda(AbortController);

impl Drop for Guarda {
    fn drop(&mut self) {
        self.0.abort();
    }
}

struct Temporizador {
    abortar: Function,
    marca: Option<JsValue>,
}

impl Relogio for Temporizador {
    fn armar(&mut self, ms: u32) {
        self.marca = temporizador(ms, &self.abortar).ok();
    }

    fn desarmar(&mut self) {
        if let (Some(id), Ok((g, limpar))) = (self.marca.take(), global("clearTimeout")) {
            let _ = limpar.call1(&g, &id);
        }
    }
}

fn chamar(alvo: &JsValue, nome: &str) -> Result<JsValue, JsValue> {
    Reflect::get(alvo, &nome.into())?
        .dyn_into::<Function>()?
        .call0(alvo)
}

/// Lê o corpo aos pedaços (`response.body.getReader()`): cada um rearma o prazo.
async fn ler_aos_pedacos(
    resposta: &Response,
    fluxo: &JsValue,
    prazo: &mut Prazo<Temporizador>,
    parte: Option<&Parte>,
) -> Result<Vec<u8>, JsValue> {
    let leitor = chamar(fluxo, "getReader")?;
    let tamanho: usize = resposta
        .headers()
        .get("content-length")?
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let proximo = async |corpo: &mut Vec<u8>| {
        let passo = JsFuture::from(chamar(&leitor, "read")?.dyn_into::<Promise>()?).await?;
        if Reflect::get(&passo, &"done".into())?.is_truthy() {
            return Ok::<_, JsValue>(false);
        }
        let inicio = corpo.len();
        let pedaco = Uint8Array::new(&Reflect::get(&passo, &"value".into())?);
        corpo.resize(inicio + pedaco.length() as usize, 0);
        pedaco.copy_to(&mut corpo[inicio..]);
        Ok(true)
    };
    let reserva = Vec::with_capacity(tamanho.min(RESERVA_MAXIMA));
    ler_corpo(prazo, proximo, reserva, parte).await
}

async fn pedir(
    url: String,
    prioridade: Prioridade,
    parte: Option<Parte>,
) -> Result<Resposta, Erro> {
    let erro = |e: JsValue| Erro::Rede {
        url: url.clone(),
        detalhe: format!("{e:?}"),
    };
    let guarda = Guarda(AbortController::new().map_err(erro)?);
    let opcoes = RequestInit::new();
    opcoes.set_signal(Some(&guarda.0.signal()));
    if !versionada(&url) {
        opcoes.set_cache(RequestCache::NoCache);
    }
    // `web-sys` ainda não tem `priority`.
    let peso = match prioridade {
        Prioridade::P0 => "high",
        Prioridade::P1 => "auto",
        _ => "low",
    };
    Reflect::set(&opcoes, &"priority".into(), &peso.into()).map_err(erro)?;
    // `abort` precisa do próprio controlador como `this`.
    let abortar = Reflect::get(&guarda.0, &"abort".into())
        .and_then(JsCast::dyn_into::<Function>)
        .map_err(erro)?
        .bind0(&guarda.0);
    let relogio = Temporizador {
        abortar,
        marca: None,
    };
    let mut prazo = Prazo::novo(relogio, PRAZO_PARADO_MS);
    let pedido = Request::new_with_str_and_init(&url, &opcoes).map_err(erro)?;
    let (g, fetch) = global("fetch").map_err(erro)?;
    let promessa: Promise = fetch
        .call1(&g, &pedido)
        .and_then(JsCast::dyn_into)
        .map_err(erro)?;
    let resposta: Response = JsFuture::from(promessa)
        .await
        .and_then(JsCast::dyn_into)
        .map_err(erro)?;
    prazo.rearmar();
    let fluxo = Reflect::get(&resposta, &"body".into()).map_err(erro)?;
    let corpo = if fluxo.is_object() {
        let parte = parte.as_ref().filter(|_| resposta.status() == 200);
        ler_aos_pedacos(&resposta, &fluxo, &mut prazo, parte)
            .await
            .map_err(erro)?
    } else {
        let buffer = JsFuture::from(resposta.array_buffer().map_err(erro)?)
            .await
            .map_err(erro)?;
        Uint8Array::new(&buffer).to_vec()
    };
    Ok(Resposta {
        status: resposta.status(),
        corpo: corpo.into(),
    })
}

impl Transporte for Fetch {
    fn get(
        &self,
        url: &str,
        prioridade: Prioridade,
        cancelar: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let url = format!("{}{}", self.base, codificar(url));
        let cancelar = cancelar.clone();
        async move { cancelar.correr(pedir(url, prioridade, None)).await }.boxed_local()
    }

    fn get_continuo(
        &self,
        url: &str,
        prioridade: Prioridade,
        cancelar: &Cancelamento,
        parte: Parte,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let url = format!("{}{}", self.base, codificar(url));
        let cancelar = cancelar.clone();
        async move { cancelar.correr(pedir(url, prioridade, Some(parte))).await }.boxed_local()
    }

    fn dormir(&self, ms: u32) -> LocalBoxFuture<'static, ()> {
        let promessa = Promise::new(&mut |ok, _| {
            let _ = temporizador(ms, &ok);
        });
        async move {
            let _ = JsFuture::from(promessa).await;
        }
        .boxed_local()
    }
}
