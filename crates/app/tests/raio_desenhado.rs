//! O raio medido da malha com os arquivos de verdade do cliente anterior (só leitura):
//! `cargo test -p app --release --test raio_desenhado -- --ignored --nocapture`
#![allow(clippy::unwrap_used, clippy::expect_used)]
#![cfg(not(target_arch = "wasm32"))]

use app::ser::SerPronto;
use arquivos::cache::CacheMemoria;
use arquivos::transporte::Http;
use arquivos::{Arquivos, Cancelamento, Perfil, PerfilRede, Prioridade};
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::rc::Rc;
use std::time::Instant;

const PORTA: u16 = 8541;

struct Servidor(Child);

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn subir() -> Servidor {
    let do_jogo = std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into());
    let web = std::env::temp_dir().join("app-web-vazia");
    std::fs::create_dir_all(&web).unwrap();
    let servidor = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../arquivos/tests/servidor.mjs"
    );
    let mut filho = Command::new("node")
        .args([servidor, &do_jogo, &PORTA.to_string()])
        .arg(web)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("node");
    let mut linhas = BufReader::new(filho.stdout.take().unwrap()).lines();
    assert!(linhas.any(|l| l.is_ok_and(|l| l == "pronto")));
    Servidor(filho)
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior"]
fn o_ketra_e_mais_largo_que_o_raio_dele() {
    let _servidor = subir();
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let arquivos = Arquivos::novo(
        Http::novo(format!("127.0.0.1:{PORTA}")),
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        rede,
    );
    let c = Cancelamento::novo();
    let medir = |npc: u32| {
        let ser = pollster::block_on(arquivos.carregar_criatura(npc, Prioridade::P0, &c));
        let a = SerPronto::from(ser.unwrap()).aparencia();
        let antes = Instant::now();
        let raio = criaturas::raio_desenhado(&a).unwrap() * 100.0;
        println!("{npc}: {raio:.1} uu, medido em {:?}", antes.elapsed());
        raio
    };
    // Goblin, lobo, Ketra (chefe da guarda e xamã), Varka, Queen Ant, Antharas, Valakas.
    for npc in [20003, 20120, 21347, 21350, 29001, 29019, 29028] {
        medir(npc);
    }
    let ketra = medir(21346);
    assert!((20.0..30.0).contains(&ketra), "{ketra}");
    for (raca, classe) in [(0, 0), (0, 10), (1, 18), (2, 31), (3, 44), (4, 53)] {
        for sexo in [0, 1] {
            let v = app::povo::Visual {
                raca,
                classe,
                sexo,
                rosto: Some(0),
                ..Default::default()
            };
            let visual = v.into();
            let p = arquivos.carregar_personagem(&visual, Prioridade::P0, &c);
            let a = SerPronto::from(pollster::block_on(p).unwrap()).aparencia();
            let raio = criaturas::raio_desenhado(&a).unwrap() * 100.0;
            println!("raça {raca} classe {classe} sexo {sexo}: {raio:.1} uu");
            assert!((4.0..20.0).contains(&raio), "{raio}");
        }
    }
}
