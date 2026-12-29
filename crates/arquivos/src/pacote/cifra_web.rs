//! AES-GCM pelo `crypto.subtle`, como o cliente anterior: usa o acelerador do aparelho e não segura o Worker
//! (o `aes` em Rust no WebAssembly é por conta, várias vezes mais lento).
use super::cifra::{self, Chave, IV, TAG};
use crate::erro::Erro;
use js_sys::{Array, Function, Object, Promise, Reflect, Uint8Array};
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::JsFuture;

fn subtle() -> Option<JsValue> {
    let cripto = Reflect::get(&js_sys::global(), &"crypto".into()).ok()?;
    let s = Reflect::get(&cripto, &"subtle".into()).ok()?;
    s.is_object().then_some(s)
}

async fn chamar(alvo: &JsValue, nome: &str, args: &[JsValue]) -> Result<JsValue, JsValue> {
    let f = Reflect::get(alvo, &nome.into())?.dyn_into::<Function>()?;
    let lista: Array = args.iter().collect();
    let promessa: Promise = f.apply(alvo, &lista)?.dyn_into()?;
    JsFuture::from(promessa).await
}

async fn no_subtle(
    s: &JsValue,
    chave: &[u8],
    iv: &[u8],
    aad: &[u8],
    corpo: &[u8],
) -> Result<Vec<u8>, JsValue> {
    let usos = Array::of1(&"decrypt".into());
    let importada = chamar(
        s,
        "importKey",
        &[
            "raw".into(),
            Uint8Array::from(chave).into(),
            "AES-GCM".into(),
            false.into(),
            usos.into(),
        ],
    )
    .await?;
    let como = Object::new();
    Reflect::set(&como, &"name".into(), &"AES-GCM".into())?;
    Reflect::set(&como, &"iv".into(), &Uint8Array::from(iv))?;
    Reflect::set(&como, &"additionalData".into(), &Uint8Array::from(aad))?;
    let claro = chamar(
        s,
        "decrypt",
        &[como.into(), importada, Uint8Array::from(corpo).into()],
    )
    .await?;
    Ok(Uint8Array::new(&claro).to_vec())
}

/// Sem `crypto.subtle` (página sem HTTPS), decifra em Rust.
pub async fn decifrar(chave: &Chave, aad: &str, dados: &[u8]) -> Result<Vec<u8>, Erro> {
    let Some(s) = subtle() else {
        return cifra::decifrar(chave, aad, dados);
    };
    let ruim = || Erro::Cifra(aad.to_string());
    if dados.len() <= IV + TAG {
        return Err(ruim());
    }
    let (iv, corpo) = dados.split_at(IV);
    // O erro do navegador não diz nada de útil e não passa adiante.
    no_subtle(&s, chave.bruta(), iv, aad.as_bytes(), corpo)
        .await
        .map_err(|_| ruim())
}
