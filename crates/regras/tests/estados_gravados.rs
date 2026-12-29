//! Passageiro de barco, nado e flyTo contra o JavaScript do cliente anterior (`dados/gerar_extra.mjs`).
#![allow(clippy::unwrap_used)]
mod comum;

use comum::*;
use regras::Jogo;
use regras::agua::Agua;
use serde_json::Value;

fn casos() -> Value {
    serde_json::from_str(include_str!("dados/extra_gravado.json")).unwrap()
}

/// Roda o roteiro e devolve a maior diferença (planta, altura em L2; giro em radianos).
fn comparar(j: &mut Jogo, caso: &Value, dt: f64, id: i32, desde: u64) -> (f64, f64, f64) {
    let amostras = caso["samples"].as_array().unwrap();
    let ultimo = amostras.last().unwrap()["f"].as_u64().unwrap();
    let mut pior = (0.0_f64, 0.0_f64, 0.0_f64);
    let mut proxima = 0;
    for f in 0..=ultimo {
        let t = f as f64 * dt;
        for passo in caso["script"].as_array().unwrap() {
            if passo[0].as_u64() == Some(f) {
                receber(j, &passo[1].to_string(), t);
            }
        }
        j.passo(dt as f32, t + dt, &Plano);
        if f % 6 != 0 {
            continue;
        }
        let a: Vec<f64> = serde_json::from_value(amostras[proxima]["p"].clone()).unwrap();
        proxima += 1;
        if f < desde {
            continue;
        }
        let c = j.corpo(id).unwrap();
        let p = c.pos * 100.0;
        let giro = (c.giro - a[3]).rem_euclid(std::f64::consts::TAU);
        pior.0 = pior.0.max((p.x - a[0]).hypot(-p.z - a[1]));
        pior.1 = pior.1.max((p.y - a[2]).abs());
        pior.2 = pior.2.max(giro.min(std::f64::consts::TAU - giro));
    }
    assert_eq!(proxima, amostras.len());
    println!(
        "{proxima} amostras; maior diferença: planta {:.3}, altura {:.3} L2, giro {:.4} rad",
        pior.0, pior.1, pior.2
    );
    pior
}

fn andando() -> Jogo {
    let mut j = Jogo::novo();
    entrar(&mut j);
    receber(
        &mut j,
        r#"{"op":"charSheet","runSpeed":115,"walkSpeed":80,"speedMul":1.1,"running":true}"#,
        0.0,
    );
    j
}

#[test]
fn passageiro_de_barco_como_o_referencia() {
    let caso = casos();
    let mut j = Jogo::novo();
    entrar(&mut j);
    j.definir_conves(serde_json::from_value(caso["barco"]["conves"].clone()).unwrap());
    receber(
        &mut j,
        r#"{"op":"addPlayer","id":2,"name":"B","x":1000,"y":2000,"z":0}"#,
        0.0,
    );
    let pior = comparar(&mut j, &caso["barco"], caso["dt"].as_f64().unwrap(), 2, 0);
    assert!(
        pior.0 <= 0.01 && pior.1 <= 0.01 && pior.2 <= 0.001,
        "{pior:?}"
    );
}

#[test]
fn na_agua_o_passeio_e_o_do_referencia() {
    let caso = casos();
    let mut j = andando();
    let agua = Agua {
        altura: caso["nado"]["agua"].as_f64().unwrap(),
        rect: [-5000.0, -5000.0, 5000.0, 5000.0],
    };
    j.colocar_cena([-16384.0, -16384.0], vec![agua], None);
    let pior = comparar(&mut j, &caso["nado"], caso["dt"].as_f64().unwrap(), 1, 0);
    assert!(j.estado(1).nadando);
    // A arrancada é a do original, não a rampa do cliente anterior.
    assert!(pior.0 <= 20.0 && pior.2 <= 0.04, "{pior:?}");
}

/// O cliente anterior ignora o `flyTo`: os dois se encontram quando o `validate` chega. Aqui o corpo
/// já voou até lá.
#[test]
fn fly_to_termina_onde_o_referencia_acaba() {
    let caso = casos();
    let mut j = andando();
    let pior = comparar(&mut j, &caso["voo"], caso["dt"].as_f64().unwrap(), 1, 180);
    assert!(pior.0 <= 0.01, "{pior:?}");
}
