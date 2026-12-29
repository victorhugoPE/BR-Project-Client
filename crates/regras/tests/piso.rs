//! A altura de andar contra o cliente anterior nas cidades (`dados/gerar_piso.mjs`), com os arquivos de lá:
//!   PISO=saida/piso cliente anterior=<cliente> cargo test --release -p regras --test piso -- --ignored --nocapture
#![allow(clippy::unwrap_used)]

use rede::Pedido;
use regras::geodata::{Chao, Geodata, Meta};
use regras::piso_bsp::PisoBsp;
use regras::{Cenario, Jogo, corpo::Piso};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

struct Terreno(Option<f64>);

impl Cenario for Terreno {
    fn altura_desenhada(&self, _x: f64, _y: f64, _z: f64) -> Option<f64> {
        self.0.map(|h| h * 0.01)
    }
}

fn ler(do_jogo: &Path, tile: &str) -> (Geodata, Option<Vec<u8>>) {
    let dir = do_jogo.join("assets/world").join(tile);
    let meta: Meta =
        serde_json::from_slice(&std::fs::read(dir.join("geodata.json")).unwrap()).unwrap();
    let zst = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| {
            let n = p.file_name().unwrap().to_string_lossy();
            n.starts_with("geodata") && n.ends_with(".bin.zst")
        })
        .unwrap();
    let bin = std::process::Command::new("zstd")
        .arg("-dcq")
        .arg(zst)
        .output()
        .unwrap();
    assert!(bin.status.success());
    let geo = Geodata::nova(meta, bin.stdout).unwrap();
    (geo, std::fs::read(dir.join("bspfloor.bin")).ok())
}

fn mapa(do_jogo: &Path, tile: &str) -> Chao {
    let (geo, piso) = ler(do_jogo, tile);
    let mut chao = Chao::default();
    chao.colocar(geo);
    if let Some(piso) = piso {
        chao.colocar_piso(PisoBsp::novo(piso).unwrap());
    }
    chao
}

/// O defeito visto jogando: na loja da Herbiel o toque no balcão derrubava o corpo de -3011
/// para -3959. Os arquivos do mapa 21_19 e as respostas que o servidor de verdade deu.
#[test]
#[ignore = "precisa de DADOS=<cliente>"]
fn loja_da_herbiel_com_os_arquivos_do_referencia() {
    let do_jogo = PathBuf::from(std::env::var("DADOS_DO_JOGO").unwrap());
    let (geo, piso) = ler(&do_jogo, "21_19");
    let mut j = Jogo::novo();
    j.colocar_geodata(geo);
    j.colocar_piso_bsp(piso.unwrap()).unwrap();
    let entregar = |j: &mut Jogo, texto: &str, t: f64| {
        j.receber_recebida(&rede::interpretar(texto), t);
    };
    entregar(
        &mut j,
        r#"{"op":"enterWorld","char":{"id":1,"name":"Eu","x":42850,"y":49990,"z":-2984,"heading":0}}"#,
        0.0,
    );
    let terreno = Terreno(Some(-3959.4));
    let mut t = 0.0;
    let mut andar = |j: &mut Jogo, z: &str| {
        for _ in 0..90 {
            t += 1.0 / 60.0;
            j.passo(1.0 / 60.0, t, &terreno);
            let eu = j.eu().unwrap();
            assert!((eu.z + 3011).abs() <= 24, "{z}: {eu:?}");
        }
        for p in j.saidas() {
            if let Pedido::ValidatePosition { z: enviado, .. } = p {
                assert!((enviado + 2984).abs() <= 24, "{z}: enviou {enviado}");
            }
        }
        t
    };
    let mut agora = andar(&mut j, "parado");
    for (nome, x, y) in [
        ("balcão", 42848, 49990),
        ("dentro dele", 42830, 49990),
        ("de volta", 42860, 49990),
    ] {
        let eu = j.eu().unwrap();
        let m = format!(
            r#"{{"op":"move","id":1,"x":{},"y":{},"z":-2984,"tx":{x},"ty":{y},"tz":-2984}}"#,
            eu.x, eu.y
        );
        entregar(&mut j, &m, agora);
        agora = andar(&mut j, nome);
    }
}

#[test]
#[ignore = "precisa de PISO=<pasta de gerar_piso.mjs> e DADOS=<cliente>"]
fn mesma_altura_que_o_referencia_nas_cidades() {
    let pasta = PathBuf::from(std::env::var("PISO").unwrap());
    let do_jogo = PathBuf::from(std::env::var("DADOS_DO_JOGO").unwrap());
    let mut mapas: HashMap<String, Chao> = HashMap::new();
    let mut arquivos: Vec<_> = std::fs::read_dir(pasta)
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    arquivos.sort();
    let (mut total, mut ruins) = (0_u64, 0_u64);
    for arquivo in arquivos {
        let texto = std::fs::read_to_string(&arquivo).unwrap();
        let (mut n, mut fora, mut pior) = (0_u64, 0_u64, 0.0_f64);
        for linha in texto.lines() {
            let c: Vec<&str> = linha.split(' ').collect();
            let numero = |i: usize| c[i].parse::<f64>().unwrap();
            let chao = mapas
                .entry(c[0].to_owned())
                .or_insert_with(|| mapa(&do_jogo, c[0]));
            let cena = Terreno(c[4].parse().ok());
            let piso = Piso { chao, cena: &cena };
            let (x, y) = (numero(1), numero(2));
            let h = piso.altura(x * 0.01, -y * 0.01, numero(3) * 0.01).unwrap() / 0.01;
            let d = (h - numero(5)).abs();
            n += 1;
            fora += u64::from(d > 1.0);
            pior = pior.max(d);
        }
        println!(
            "{}: {n} células, {fora} diferentes, pior {pior:.2} unidades",
            arquivo.file_stem().unwrap().to_string_lossy()
        );
        total += n;
        ruins += fora;
    }
    println!("{total} células, {ruins} diferentes");
    assert!(total > 0);
    assert!(ruins * 10_000 <= total, "{ruins} de {total}");
}
