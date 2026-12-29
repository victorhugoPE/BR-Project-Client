//! Fotos e medidas da noite: lâmpadas, chamas e a luz das magias, sem navegador.
//!
//!   cargo run --release -p mundo --example noite -- classificar 22_22 20_22 19_21
//!   cargo run --release -p mundo --example noite -- fotos cenas.json [--so nome] [--computador]
//!   cargo run --release -p mundo --example noite -- magia cenas.json [--so nome] [--computador]
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
#[allow(dead_code)]
#[path = "../../../efeitos/examples/fotos/apoio.rs"]
mod apoio;
#[allow(dead_code)]
#[path = "../pontos/carga.rs"]
mod carga;
mod cena;
mod classificar;
mod magia;

use std::error::Error;

type Res<T> = Result<T, Box<dyn Error>>;

fn main() -> Res<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let computador = args.iter().any(|a| a == "--computador");
    let so = args
        .iter()
        .position(|a| a == "--so")
        .and_then(|i| args.get(i + 1))
        .cloned();
    match args.first().map(String::as_str) {
        Some("classificar") => classificar::rodar(&args[1..]),
        Some(modo @ ("fotos" | "magia" | "medir")) => {
            let mut ambiente = cena::Ambiente::abrir(computador)?;
            for c in cena::ler(&args[1])? {
                if so.as_ref().is_some_and(|s| c.nome != *s) {
                    continue;
                }
                if modo == "fotos" {
                    ambiente.fotos(&c)?;
                } else if modo == "medir" {
                    ambiente.comparar(&c)?;
                } else {
                    magia::rodar(&mut ambiente, &c)?;
                }
            }
            Ok(())
        }
        _ => Err("use: classificar <mapas> | fotos <cenas.json> | magia <cenas.json>".into()),
    }
}
