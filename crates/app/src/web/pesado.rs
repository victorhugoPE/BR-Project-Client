//! A tarefa pesada: um `Carregador` cujas entregas voltam ao motor em `ArrayBuffer`s transferidos.
use crate::carga::{Carregador, Entrega, Pedido};
use crate::fio::Escritor;
use arquivos::cache::CacheWeb;
use arquivos::transporte::Fetch;
use arquivos::{Arquivos, Perfil, PerfilRede};
use std::cell::RefCell;
use std::rc::Rc;
use wasm_bindgen::prelude::*;

thread_local! {
    static CARGA: RefCell<Option<Carregador<Fetch>>> = const { RefCell::new(None) };
    static FILA: RefCell<Vec<Pedido>> = const { RefCell::new(Vec::new()) };
    static ESCRITOR: RefCell<Escritor> = RefCell::new(Escritor::default());
}

/// Recado `{"op":"iniciar"}` do motor, antes de qualquer pedido.
#[derive(serde::Deserialize)]
struct Inicio {
    perfil: String,
    celular: bool,
}

/// Abre cache e transporte para o carregador, nesta tarefa.
pub(super) async fn abrir(
    perfil: Perfil,
    celular: bool,
    entregar: Rc<dyn Fn(Entrega)>,
) -> Carregador<Fetch> {
    let cache = Rc::new(CacheWeb::abrir().await);
    let rede = PerfilRede {
        celular,
        multiplexado: super::https(),
        restrita: super::rede_restrita(),
    };
    let arquivos = Arquivos::novo(Fetch::novo(""), cache, perfil, rede);
    Carregador::novo(arquivos, entregar)
}

fn perfil_de(nome: &str) -> Perfil {
    if nome == "bc7" {
        Perfil::Bc7
    } else {
        Perfil::Astc
    }
}

fn entregador(enviar: js_sys::Function) -> Rc<dyn Fn(Entrega)> {
    Rc::new(move |mut e: Entrega| {
        if let Entrega::Fim { rede, .. } = &mut e {
            rede.memoria = super::memoria();
        }
        let (meta, blocos) = ESCRITOR.with_borrow_mut(|w| w.escrever(e));
        let lista = js_sys::Array::new();
        for b in blocos {
            lista.push(&js_sys::Uint8Array::from(b.as_ref()).buffer());
        }
        if let Err(erro) = enviar.call2(&JsValue::NULL, &JsValue::from_str(&meta), &lista) {
            web_sys::console::error_1(&erro);
        }
    })
}

fn executar(f: std::pin::Pin<Box<dyn Future<Output = ()>>>) {
    wasm_bindgen_futures::spawn_local(f);
}

/// Primeiro recado da tarefa pesada. `enviar(meta, blocos)` transfere os blocos ao motor.
#[wasm_bindgen]
pub async fn iniciar_pesado(config: String, enviar: js_sys::Function) {
    super::preparar();
    let Ok(inicio) = serde_json::from_str::<Inicio>(&config) else {
        log::error!("tarefa pesada sem configuração");
        return;
    };
    let carga = abrir(
        perfil_de(&inicio.perfil),
        inicio.celular,
        entregador(enviar),
    )
    .await;
    for p in FILA.take() {
        carga.pedir(p, executar);
    }
    CARGA.set(Some(carga));
}

#[wasm_bindgen]
pub fn pedido_pesado(json: &str) {
    let Ok(p) = serde_json::from_str::<Pedido>(json) else {
        log::warn!("pedido de carga desconhecido");
        return;
    };
    if p == Pedido::Reiniciar {
        // O carregador também precisa saber: as malhas dos emissores vão de novo.
        ESCRITOR.set(Escritor::default());
    }
    // Carga cancelada não tem `Fim`: o que se lembrava dela sai agora.
    if let Pedido::Cancelar { id } = p {
        ESCRITOR.with_borrow_mut(|w| w.esquecer(id));
    }
    CARGA.with_borrow(|c| match c {
        Some(c) => c.pedir(p, executar),
        None => FILA.with_borrow_mut(|f| f.push(p)),
    });
}
