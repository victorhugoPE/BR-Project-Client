//! O mesmo roteiro de mensagens no JavaScript do cliente anterior (gravado por `dados/gerar.mjs`)
//! e aqui; erro em unidades L2.
#![allow(clippy::unwrap_used)]
mod comum;

use comum::*;
use regras::Jogo;
use serde_json::Value;

fn folga(amostra: &Value, l: (i32, i32)) -> f64 {
    let x = amostra[0].as_f64().unwrap();
    let y = amostra[1].as_f64().unwrap();
    (x - f64::from(l.0)).hypot(y - f64::from(l.1))
}

#[test]
fn andar_como_o_referencia() {
    let caso: Value = serde_json::from_str(include_str!("dados/movimento_gravado.json")).unwrap();
    let dt = caso["dt"].as_f64().unwrap();
    let mut j = Jogo::novo();
    entrar(&mut j);
    receber(
        &mut j,
        r#"{"op":"charSheet","runSpeed":115,"walkSpeed":80,"speedMul":1.1,"running":true}"#,
        0.0,
    );
    npc(&mut j, 2, 1000, 0);
    receber(
        &mut j,
        r#"{"op":"addNpc","id":2,"npcId":20001,"runSpeed":120,"walkSpeed":40,"speedMul":1.1,"running":true}"#,
        0.0,
    );
    let amostras = caso["samples"].as_array().unwrap();
    let mut proxima = 0;
    let (mut pior_eu, mut pior_npc) = (0.0_f64, 0.0_f64);
    let mut lugares = Vec::new();
    for f in 0..caso["frames"].as_u64().unwrap() {
        let t = f as f64 * dt;
        for passo in caso["script"].as_array().unwrap() {
            if passo[0].as_u64() == Some(f) {
                receber(&mut j, &passo[1].to_string(), t);
            }
        }
        j.passo(dt as f32, t + dt, &Plano);
        if f % 6 == 0 {
            let a = &amostras[proxima];
            proxima += 1;
            let eu = j.eu().unwrap();
            j.lugares(&mut lugares);
            let n = &lugares[0];
            let (e, m) = (folga(&a["eu"], (eu.x, eu.y)), folga(&a["npc"], (n.x, n.y)));
            pior_eu = pior_eu.max(e);
            pior_npc = pior_npc.max(m);
        }
    }
    println!(
        "{proxima} amostras; maior diferença: eu {pior_eu:.2}, monstro {pior_npc:.2} unidades L2"
    );
    assert_eq!(proxima, amostras.len());
    // `Lugar` é inteiro: até 0,71 é arredondamento.
    // O cliente anterior arranca e freia com uma rampa dele; aqui é a do original (`arranca_andando...`).
    assert!(pior_eu <= 20.0, "eu {pior_eu}");
    assert!(pior_npc <= 1.0, "monstro {pior_npc}");
}
