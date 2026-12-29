//! O `crypto.subtle` decifra o que o empacotador cifra (roda no Node):
//! `CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner \
//!  cargo test -p arquivos -j 3 --target wasm32-unknown-unknown --test navegador`
#![cfg(target_arch = "wasm32")]
#![allow(clippy::unwrap_used)]

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use arquivos::pacote::cifra::Chave;
use arquivos::pacote::cifra_web::decifrar;
use wasm_bindgen_test::wasm_bindgen_test;

#[wasm_bindgen_test]
async fn subtle_le_o_chunk_e_recusa_o_de_outro_indice() {
    let chave =
        Chave::ler(br#"{"kid":"t","k":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}"#).unwrap();
    let cifra = Aes256Gcm::new_from_slice(&[0; 32]).unwrap();
    let mut dados = vec![3u8; 12];
    let corpo = Payload {
        msg: b"textura",
        aad: b"elbera-chunk:p:7",
    };
    dados.extend(cifra.encrypt(Nonce::from_slice(&[3; 12]), corpo).unwrap());
    assert_eq!(
        decifrar(&chave, &arquivos::pacote::cifra::aad("p", 7), &dados)
            .await
            .unwrap(),
        b"textura"
    );
    assert!(
        decifrar(&chave, &arquivos::pacote::cifra::aad("p", 8), &dados)
            .await
            .is_err()
    );
    assert!(
        decifrar(&chave, &arquivos::pacote::cifra::aad("p", 7), &dados[..20])
            .await
            .is_err()
    );
}

#[wasm_bindgen_test]
async fn custo_por_mb_no_wasm() {
    let chave =
        Chave::ler(br#"{"kid":"t","k":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}"#).unwrap();
    let cifra = Aes256Gcm::new_from_slice(&[0; 32]).unwrap();
    let claro = vec![7u8; 2_000_000];
    let mut dados = vec![3u8; 12];
    let corpo = Payload {
        msg: &claro,
        aad: b"elbera-chunk:p:7",
    };
    dados.extend(cifra.encrypt(Nonce::from_slice(&[3; 12]), corpo).unwrap());
    let inicio = js_sys::Date::now();
    for _ in 0..10 {
        arquivos::pacote::cifra::decifrar(&chave, &arquivos::pacote::cifra::aad("p", 7), &dados)
            .unwrap();
    }
    let em_rust = (js_sys::Date::now() - inicio) / 20.0;
    let inicio = js_sys::Date::now();
    for _ in 0..10 {
        decifrar(&chave, &arquivos::pacote::cifra::aad("p", 7), &dados)
            .await
            .unwrap();
    }
    let no_subtle = (js_sys::Date::now() - inicio) / 20.0;
    wasm_bindgen_test::console_log!(
        "AES no wasm: Rust {em_rust:.1} ms/MB; subtle {no_subtle:.2} ms/MB"
    );
}
