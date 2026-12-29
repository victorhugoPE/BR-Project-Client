//! Contra os arquivos do cliente anterior (porta 8552):
//! `cargo test --release -p mundo --test chao -- --ignored --nocapture --test-threads=1`
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
#[allow(dead_code)]
#[path = "../examples/pontos/carga.rs"]
mod carga;

use carga::DadosDoJogo;
use glam::Vec3;
use mundo::{Mundo, Nivel};
use placa::{Camera, Opcoes, Placa, Quadro};
use std::time::Instant;

fn do_jogo() -> DadosDoJogo {
    let raiz = concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo");
    DadosDoJogo::abrir(raiz.into(), true).unwrap()
}

#[test]
#[ignore = "usa a placa de vídeo e os arquivos do cliente anterior"]
fn tempo_de_subida_do_chao() {
    let do_jogo = do_jogo();
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })).unwrap();
    for tile in ["23_23", "24_11", "23_25", "17_20"] {
        let chao = do_jogo.so_o_chao(tile).unwrap();
        let mut mundo = Mundo::novo(&placa, Nivel::Celular);
        let t = Instant::now();
        mundo.adicionar_chao(tile, chao);
        let entrada = t.elapsed().as_secs_f64() * 1000.0;
        let (mut passos, mut pior, mut total) = (0, 0.0f64, 0.0);
        loop {
            let t = Instant::now();
            let houve = mundo.enviar_passo(&placa);
            let ms = t.elapsed().as_secs_f64() * 1000.0;
            if !houve {
                break;
            }
            passos += 1;
            pior = pior.max(ms);
            total += ms;
        }
        assert_eq!(placa.erro(), None);
        println!(
            "{tile}: preparo {entrada:.1} ms; {passos} passos, pior {pior:.2} ms, soma {total:.1} ms"
        );
    }
}

fn camera(mundo: &Mundo, tile: &str) -> Camera {
    let mut partes = tile.split('_').map(|v| v.parse::<f32>().unwrap());
    let (x, y) = (partes.next().unwrap(), partes.next().unwrap());
    // Centro do mapa, do alto, olhando em volta.
    let (cx, cz) = (
        (x - 20.0) * 327.68 + 163.84,
        -((y - 18.0) * 327.68 + 163.84),
    );
    let chao = mundo.altura_em(cx, cz).unwrap_or(0.0);
    let olho = Vec3::new(cx, chao + 30.0, cz);
    Camera::olhando(
        olho,
        olho + Vec3::new(40.0, -30.0, 40.0),
        1.1,
        2.0,
        0.1,
        1.0,
    )
}

/// Entrar e sair de mapas: sem erro da placa (nada destruído ainda em uso) e sem compilar de novo.
#[test]
#[ignore = "usa a placa de vídeo e os arquivos do cliente anterior"]
fn entrar_e_sair_de_mapas_nao_recompila() {
    let do_jogo = do_jogo();
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })).unwrap();
    let mut mundo = Mundo::novo(&placa, Nivel::Celular);
    do_jogo.ambiente(&placa, &mut mundo).unwrap();
    let mut quadro = Quadro::novo(&placa);
    let mut volta = |mundo: &mut Mundo, tamanho: u32| {
        for tile in ["22_21", "23_21", "21_19"] {
            do_jogo.mapa(&placa, mundo, tile, [0.0, 0.0], 12.0).unwrap();
            mundo.enviar_tudo(&placa);
            let c = camera(mundo, tile);
            quadro
                .fotografar(&placa, tamanho, tamanho / 2, &c, &mut [mundo])
                .unwrap();
            mundo.remover(tile);
            assert_eq!(placa.erro(), None, "{tile}");
        }
        placa.pipelines_criados()
    };
    let primeira = volta(&mut mundo, 256);
    let segunda = volta(&mut mundo, 320);
    println!("pipelines: {primeira} na primeira volta, {segunda} na segunda");
    assert_eq!(primeira, segunda);
}

/// Cada mapa novo pode trazer uma combinação de camadas nova; água e grama não.
#[test]
#[ignore = "usa a placa de vídeo e os arquivos do cliente anterior"]
fn pipelines_compilam_na_subida_e_nao_no_quadro() {
    let do_jogo = do_jogo();
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })).unwrap();
    let mut mundo = Mundo::novo(&placa, Nivel::Celular);
    do_jogo.ambiente(&placa, &mut mundo).unwrap();
    do_jogo
        .mapa(&placa, &mut mundo, "22_21", [0.0, 0.0], 12.0)
        .unwrap();
    mundo.enviar_tudo(&placa);
    let antes = placa.pipelines_criados();
    let c = camera(&mundo, "22_21");
    let mut quadro = Quadro::novo(&placa);
    quadro
        .fotografar(&placa, 256, 128, &c, &mut [&mut mundo])
        .unwrap();
    // O halo dos lampiões é o único que nasce no primeiro quadro em que aparece.
    assert_eq!(placa.pipelines_criados(), antes);
}
