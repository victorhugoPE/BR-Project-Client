//! Custo por MB e pico de memória (porta 8533):
//! `cargo test -p arquivos --release -j 3 --test medidas -- --ignored --nocapture`
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
#![cfg(not(target_arch = "wasm32"))]

use arquivos::baixador::{Conferir, sha256_hex};
use arquivos::cache::CacheMemoria;
use arquivos::leitores::{geodados, zstd};
use arquivos::mapa::OpcoesDeMapa;
use arquivos::mapa::tipos::ParteMapa;
use arquivos::pacote::cifra;
use arquivos::pacote::manifesto::{IndiceCenas, ManifestoCena};
use arquivos::transporte::Http;
use arquivos::{Arquivos, Bytes, Cancelamento, Formato, Perfil, PerfilRede, Prioridade, textura};
use futures_executor::block_on;
use peak_alloc::PeakAlloc;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::time::Instant;

#[global_allocator]
static MEMORIA: PeakAlloc = PeakAlloc;

const PORTA: u16 = 8533;

fn abrir() -> Arquivos<Http> {
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    Arquivos::novo(
        Http::novo(format!("127.0.0.1:{PORTA}")),
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        rede,
    )
}

fn ms_por_mb(rotulo: &str, bytes: usize, vezes: u32, mut f: impl FnMut()) {
    let inicio = Instant::now();
    for _ in 0..vezes {
        f();
    }
    let mb = bytes as f64 * f64::from(vezes) / 1e6;
    println!(
        "| {rotulo} | {:.2} ms/MB | {mb:.0} MB |",
        inicio.elapsed().as_secs_f64() * 1000.0 / mb
    );
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior"]
fn custos_e_pico() {
    let do_jogo = std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into());
    let web = std::env::temp_dir().join("arquivos-web-vazia");
    std::fs::create_dir_all(&web).unwrap();
    let mut servidor = Command::new("node")
        .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/servidor.mjs"))
        .arg(do_jogo)
        .arg(PORTA.to_string())
        .arg(web)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("node");
    let mut linhas = BufReader::new(servidor.stdout.take().unwrap()).lines();
    assert!(linhas.any(|l| l.is_ok_and(|l| l == "pronto")));

    let c = Cancelamento::novo();
    // Pico primeiro, com o processo ainda limpo.
    let a = abrir();
    let base = MEMORIA.current_usage_as_mb();
    MEMORIA.reset_peak_usage();
    let inicio = Instant::now();
    let mut partes = Vec::new();
    block_on(a.carregar_mapa(
        "21_19",
        &OpcoesDeMapa {
            jogador: Some([46588.0, 60503.0]),
            ..OpcoesDeMapa::default()
        },
        &c,
        &mut |p, _| {
            if let ParteMapa::Objetos { perto, .. } = &p {
                println!(
                    "objetos perto={perto} aos {} ms",
                    inicio.elapsed().as_millis()
                );
            }
            partes.push(p);
        },
    ))
    .unwrap();
    let pico = MEMORIA.peak_usage_as_mb() - base;
    let com_tudo = MEMORIA.current_usage_as_mb() - base;
    a.pacote.soltar_chunks();
    let sem_chunks = MEMORIA.current_usage_as_mb() - base;
    drop(partes);
    let so_o_carregador = MEMORIA.current_usage_as_mb() - base;
    println!(
        "21_19: pico {pico:.0} MB; com as partes {com_tudo:.0} MB; sem os chunks {sem_chunks:.0} MB; \
         partes soltas {so_o_carregador:.0} MB (o cache em memória do teste conta junto)"
    );

    let pegar = |url: &str| {
        block_on(
            a.pacote
                .baixador
                .baixar(url, Prioridade::P0, &c, Conferir::Nada, 0),
        )
        .unwrap()
    };
    // AES: o maior chunk do mapa.
    let indice = IndiceCenas::ler("i", &pegar("/scene-index.astc.json")).unwrap();
    let m = ManifestoCena::ler("m", &pegar(&indice.scenes["21_19"].manifest)).unwrap();
    let chunk = m.chunks.iter().max_by_key(|k| k.bytes).unwrap();
    let cifrado = pegar(&format!("/ktx2-pkg/astc/chunks/{}", chunk.file));
    let chave = cifra::Chave::ler(&pegar("/ktx2-pkg/astc/key")).unwrap();
    println!("| o quê | custo (release, nativo) | medido |");
    ms_por_mb("AES-256-GCM", cifrado.len(), 40, || {
        cifra::decifrar(
            &chave,
            &cifra::aad(&indice.package_id, chunk.index),
            &cifrado,
        )
        .unwrap();
    });
    ms_por_mb("SHA-256", cifrado.len(), 40, || {
        std::hint::black_box(sha256_hex(&cifrado));
    });

    let ficha = geodados::Ficha::ler("g", &pegar("/scenes/21_19/geodata.json")).unwrap();
    let z = ficha.layers[0].zstd.as_ref().unwrap();
    let comprimido = pegar(&format!("/scenes/21_19/{}", z.data));
    ms_por_mb("zstd (por MB aberto)", z.uncompressed_bytes, 10, || {
        zstd::abrir("z", &comprimido, z.uncompressed_bytes).unwrap();
    });

    // Basis → BC7 e ASTC nas maiores texturas de personagem que o teste achar.
    let lista: serde_json::Value =
        serde_json::from_slice(&pegar("/characters/ktx2/runtime-manifest.json")).unwrap();
    let basis: Vec<Bytes> = lista["entries"]
        .as_object()
        .unwrap()
        .keys()
        .filter(|k| k.starts_with("models/"))
        .take(12)
        .map(|k| pegar(&format!("/characters/ktx2/{}", k.replace(".png", ".ktx2"))))
        .collect();
    for destino in [Formato::Bc7, Formato::Astc4x4] {
        let prontas: usize = basis
            .iter()
            .map(|d| textura::de_ktx2("b", d, destino).unwrap().bytes())
            .sum();
        ms_por_mb(
            &format!("Basis → {destino:?} (por MB pronto)"),
            prontas,
            3,
            || {
                for d in &basis {
                    textura::de_ktx2("b", d, destino).unwrap();
                }
            },
        );
    }
    let _ = servidor.kill();
    let _ = servidor.wait();
}
