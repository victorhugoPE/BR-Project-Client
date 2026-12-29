//! Prova da camada comprimida inteira, aberta pelo código do jogo: cada chunk e cada arquivo solto
//! tem de voltar byte por byte igual ao original. Sem caminho de volta: o que a camada não
//! entregar é falha.
//! `cargo test -p arquivos --release --test camada -- --ignored --nocapture`
#![allow(clippy::unwrap_used, clippy::panic)]
#![cfg(not(target_arch = "wasm32"))]

use arquivos::baixador::sha256_hex;
use arquivos::cache::{Cache, Entrada};
use arquivos::transporte::{Resposta, Transporte};
use arquivos::{Arquivos, Cancelamento, Erro, Perfil, PerfilRede, Prioridade};
use bytes::Bytes;
use futures_executor::block_on;
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use serde_json::{Value, json};
use std::rc::Rc;

const SAIDA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../saida");

fn do_jogo() -> String {
    std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into())
}

/// `PACOTE_ASTC` e `PACOTE_BC7`, como no conversor: a cópia do pacote que está no servidor.
fn pacote(perfil: &str) -> String {
    std::env::var(format!("PACOTE_{}", perfil.to_uppercase())).unwrap_or_else(|_| {
        format!(
            "{}/assets/rebuild/full/ktx2-runtime-chunks-scene-v10-{perfil}",
            do_jogo()
        )
    })
}

fn ler(onde: &str) -> Value {
    serde_json::from_slice(&std::fs::read(onde).unwrap()).unwrap()
}

/// Só a camada, a chave e uma cena de mentira com todos os chunks do pacote. Chunk e arquivo
/// originais respondem 404.
struct Pasta {
    indice: Bytes,
    cena: Bytes,
}

impl Transporte for Pasta {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let url = url.split('?').next().unwrap();
        let da_pasta = |o: String| std::fs::read(o).ok().map(Bytes::from);
        let corpo = if let Some(r) = url.strip_prefix("/rs/dados/pacote/") {
            da_pasta(format!("{SAIDA}/pacote/{r}"))
        } else if let Some(p) = url
            .strip_prefix("/ktx2-pkg/")
            .and_then(|r| r.strip_suffix("/key"))
        {
            da_pasta(format!("{}/key.json", pacote(p)))
        } else if url.starts_with("/scene-index") {
            Some(self.indice.clone())
        } else {
            (url == "/cena.json").then(|| self.cena.clone())
        };
        let r = Resposta {
            status: if corpo.is_some() { 200 } else { 404 },
            corpo: corpo.unwrap_or_default(),
        };
        async move { Ok(r) }.boxed_local()
    }
    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

/// Nada fica guardado: são gigabytes.
struct SemCache;

impl Cache for SemCache {
    fn ler(&self, _: &str) -> LocalBoxFuture<'static, Option<Bytes>> {
        async { None }.boxed_local()
    }
    fn gravar(&self, _: &str, _: Bytes) -> LocalBoxFuture<'static, bool> {
        async { true }.boxed_local()
    }
    fn apagar(&self, _: &str) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
    fn entradas(&self) -> LocalBoxFuture<'static, Vec<Entrada>> {
        async { Vec::new() }.boxed_local()
    }
    fn limpar(&self) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

fn conferir(perfil: Perfil) {
    let nome = perfil.nome();
    let rede = PerfilRede {
        celular: perfil == Perfil::Astc,
        multiplexado: true,
        restrita: false,
    };
    let manifesto = ler(&format!("{}/manifest.json", pacote(nome)));
    let em_bytes = |v: Value| Bytes::from(v.to_string());
    let pasta = Pasta {
        indice: em_bytes(
            json!({"package_id": manifesto["package_id"], "encryption": manifesto["encryption"],
            "scenes": {"1_1": {"manifest": "/cena.json", "scene": null}}}),
        ),
        cena: em_bytes(json!({"tile": "1_1", "files": {},
            "ktx2": {"runtime_assets": [], "chunks": manifesto["chunks"]}})),
    };
    let a = Arquivos::novo(pasta, Rc::new(SemCache), perfil, rede);
    let c = Cancelamento::novo();
    block_on(a.pacote.abrir_cena("1_1", Prioridade::P0, &c)).unwrap();
    let (mut chunks, mut bytes) = (0, 0);
    for linha in manifesto["chunks"].as_array().unwrap() {
        let i = u32::try_from(linha["index"].as_u64().unwrap()).unwrap();
        let d = block_on(a.pacote.chunk(i, Prioridade::P0, &c))
            .unwrap_or_else(|e| panic!("chunk {i}: {e}"));
        assert_eq!(sha256_hex(&d), linha["raw_sha256"].as_str().unwrap());
        chunks += 1;
        bytes += d.len();
    }
    let indice = ler(&format!("{SAIDA}/pacote/{nome}.json"));
    let soltos = indice["arquivos"].as_object().unwrap();
    for url in soltos.keys() {
        let original = if let Some(r) = url.strip_prefix("/scenes/") {
            format!("{}/assets/world/{r}", do_jogo())
        } else if let Some(r) = url.strip_prefix("/rs/dados/") {
            format!("{SAIDA}/{r}")
        } else {
            format!("{}/editor{url}", do_jogo())
        };
        let d = block_on(a.pacote.arquivo(url, Prioridade::P0, &c))
            .unwrap_or_else(|e| panic!("{url}: {e}"));
        assert!(d == std::fs::read(&original).unwrap(), "diferente: {url}");
        bytes += d.len();
    }
    println!(
        "{nome}: {chunks} chunks e {} soltos idênticos ({} MB)",
        soltos.len(),
        bytes / 1_000_000
    );
    assert!(chunks > 0 && !soltos.is_empty());
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior e de saida/pacote"]
fn computador_identico() {
    conferir(Perfil::Bc7);
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior e de saida/pacote"]
fn celular_identico() {
    conferir(Perfil::Astc);
}
