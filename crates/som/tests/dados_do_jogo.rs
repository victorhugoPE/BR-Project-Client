//! As decisões do motor contra as do `gamesound.js` do cliente anterior, para os mesmos acontecimentos.
//!   cargo test -p som --test do_jogo -- --ignored --nocapture
#![allow(clippy::unwrap_used, clippy::panic)]
use glam::Vec3;
use serde_json::{Value, json};
use som::banco::Banco;
use som::{Batida, Comando, Sons};
use std::io::Write;
use std::process::{Command, Stdio};

const DADOS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo");

fn do_referencia(eventos: &[Value]) -> Vec<Vec<Value>> {
    let mut filho = Command::new("node")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/ferramentas/brpc-decisoes.mjs"
        ))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    filho
        .stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(eventos).unwrap())
        .unwrap();
    let r = filho.wait_with_output().unwrap();
    assert!(r.status.success());
    serde_json::from_slice(&r.stdout).unwrap()
}

/// (opções de som, (volume, alcance)).
type Esperado = Vec<(Vec<String>, Option<(f32, f32)>)>;

/// (som, (volume, alcance)); `None` é som de interface.
fn do_motor(banco: &Banco, e: &Value) -> Vec<(String, Option<(f32, f32)>)> {
    let mut s = Sons::novo();
    s.banco = banco.clone();
    s.eu = 1;
    let n = |k: &str| e[k].as_u64().unwrap_or(0) as u32;
    let voz = e["voz"].as_u64().map(|v| v as u8);
    let pos = Vec3::ZERO;
    match e["op"].as_str().unwrap() {
        "conjurar" => _ = s.conjurar(1, n("id"), n("nivel"), pos, voz),
        "tiro" => _ = s.tiro(n("id"), n("nivel"), pos, voz),
        "impacto" => _ = s.impacto(n("id"), n("nivel"), pos),
        "social" => _ = s.social(n("acao") as i32, pos),
        "golpe" => {
            s.seguir_npc(2, n("alvo"));
            s.seguir_npc(3, n("atacante"));
            s.definir_arma(n("arma"));
            s.ataque(
                if n("atacante") > 0 { 3 } else { 1 },
                2,
                Batida::default(),
                0.0,
                pos,
            );
        }
        "morte" => {
            s.seguir_npc(2, n("alvo"));
            s.morte(2, pos);
        }
        "equipar" => s.equipar(n("arma")),
        o => panic!("{o}"),
    }
    s.comandos()
        .filter_map(|c| match c {
            Comando::Tocar {
                som,
                pos,
                ganho,
                alcance,
                ..
            } => Some((som, pos.map(|_| ((ganho * 255.0).round(), alcance)))),
            _ => None,
        })
        .collect()
}

#[test]
#[ignore = "lê o cliente anterior e roda o node"]
fn mesmas_decisoes_que_o_referencia() {
    let banco = std::fs::read(format!("{DADOS}/assets/audio/bindings.json")).unwrap();
    let b: Value = serde_json::from_slice(&banco).unwrap();
    let carregado = Banco::carregar(&banco).unwrap();
    let chaves = |v: &Value| {
        let mut k: Vec<u32> = v
            .as_object()
            .unwrap()
            .keys()
            .filter_map(|k| k.parse().ok())
            .collect();
        k.sort_unstable();
        k
    };
    let (magias, npcs, armas) = (
        chaves(&b["skillSoundRows"]),
        chaves(&b["npc"]),
        chaves(&b["weapon"]),
    );
    let mut eventos = vec![
        json!({"op":"social","acao":15}),
        json!({"op":"social","acao":16}),
    ];
    // Todas as linhas de som, nas três fases, com uma voz diferente a cada magia.
    for (i, id) in magias.iter().chain(&[2320, 2094, 2036]).enumerate() {
        let niveis: Vec<u64> = b["skillSoundRows"][id.to_string()]
            .as_array()
            .map(|l| l.iter().filter_map(|l| l["level"].as_u64()).collect())
            .unwrap_or_default();
        for nivel in [niveis.first(), niveis.last(), Some(&2), Some(&200)]
            .into_iter()
            .flatten()
        {
            for op in ["conjurar", "tiro", "impacto"] {
                let voz = (op != "impacto").then_some(i % 14);
                eventos.push(json!({"op":op,"id":id,"nivel":nivel,"voz":voz}));
            }
        }
    }
    for (i, npc) in npcs.iter().step_by(17).enumerate() {
        let arma = armas[i * 7 % armas.len()];
        eventos.push(json!({"op":"golpe","alvo":npc,"atacante":0,"arma":arma}));
        eventos.push(json!({"op":"golpe","alvo":0,"atacante":npc,"arma":0}));
        eventos.push(json!({"op":"morte","alvo":npc}));
        eventos.push(json!({"op":"equipar","arma":arma}));
    }
    let do_jogo = do_referencia(&eventos);
    let mut diferentes = 0;
    let mut com_som = 0;
    for (e, esperado) in eventos.iter().zip(&do_jogo) {
        // Onde o cliente anterior sorteia uma variante, o gravador entrega todas as opções.
        let esperado: Esperado = esperado
            .iter()
            .map(|t| {
                let onde = t["ui"].is_null().then(|| {
                    let v = t["volume"].as_f64().unwrap_or(250.0) as f32;
                    (
                        v.round(),
                        som::regras::alcance(t["raio"].as_f64().unwrap_or(80.0) as f32),
                    )
                });
                let sons = match t["opcoes"].as_array() {
                    Some(o) => o
                        .iter()
                        .filter_map(|x| x.as_str().map(str::to_owned))
                        .collect(),
                    None => vec![t["som"].as_str().unwrap().to_owned()],
                };
                (sons, onde)
            })
            .collect();
        let meu = do_motor(&carregado, e);
        com_som += usize::from(!esperado.is_empty());
        let igual = meu.len() == esperado.len()
            && meu
                .iter()
                .zip(&esperado)
                .all(|(m, e)| e.0.contains(&m.0) && m.1 == e.1);
        if !igual {
            diferentes += 1;
            if diferentes <= 8 {
                println!("{e}\n  do_jogo  {esperado:?}\n  novo {meu:?}");
            }
        }
    }
    println!(
        "{} acontecimentos, {com_som} com som, {diferentes} diferentes",
        eventos.len()
    );
    assert_eq!(diferentes, 0);
}
