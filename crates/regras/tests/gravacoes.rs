//! Sessões gravadas no servidor de verdade (`verificacao/servidor-real`), fora do repositório.
//!   TEMPO=saida/x.json cargo test -p regras --test gravacoes tempo -- --ignored --nocapture
//!   SESSOES=saida/sessoes cargo test -p regras --test gravacoes conferencias -- --ignored --nocapture
//! `TEMPO` sai de `dados/gerar_tempo.mjs` (o JavaScript do cliente anterior sobre a mesma sessão).
#![allow(clippy::unwrap_used)]

use regras::{Cenario, Jogo, SemCena};
use serde_json::Value;
use std::collections::BTreeMap;

/// Chão plano, como na reprodução do JavaScript: as alturas do servidor viram zero.
struct Plano;

impl Cenario for Plano {
    fn altura_desenhada(&self, _x: f64, _y: f64, _z: f64) -> Option<f64> {
        Some(0.0)
    }
}

fn achatar(v: &mut Value) {
    if let Value::Object(campos) = v {
        for (nome, valor) in campos {
            if matches!(nome.as_str(), "z" | "tz" | "oz") {
                *valor = 0.into();
            } else {
                achatar(valor);
            }
        }
    }
}

fn entregar(j: &mut Jogo, texto: &str, agora: f64) {
    j.receber_recebida(&rede::interpretar(texto), agora);
    j.receber_texto(texto, agora);
}

fn graus(a: f64, b: f64) -> f64 {
    let d = (a - b).rem_euclid(360.0);
    d.min(360.0 - d)
}

/// Rumo do L2 (0 a 65535) a partir do giro do cliente anterior, em radianos.
fn rumo_do_referencia(giro: f64) -> f64 {
    (giro - std::f64::consts::FRAC_PI_2) * 65536.0 / std::f64::consts::TAU
}

#[derive(Default, Clone, Copy)]
struct Pior {
    unidades: f64,
    quadro: u64,
    graus: f64,
    quadro_graus: u64,
    amostras: u32,
    acima: u32,
}

#[test]
#[ignore = "precisa de TEMPO=<json de gerar_tempo.mjs>"]
fn tempo() {
    let caminho = std::env::var("TEMPO").unwrap();
    let caso: Value = serde_json::from_str(&std::fs::read_to_string(caminho).unwrap()).unwrap();
    let dt = caso["dt"].as_f64().unwrap();
    let eu = caso["eu"].as_i64().unwrap() as i32;
    let script = caso["script"].as_array().unwrap();
    let amostras = caso["amostras"].as_array().unwrap();
    let detalhar: Option<i32> = std::env::var("DETALHAR").ok().and_then(|v| v.parse().ok());
    let mut j = Jogo::novo();
    let (mut msg, mut proxima) = (0, 0);
    let mut piores: BTreeMap<i32, Pior> = BTreeMap::new();
    let mut lugares = Vec::new();
    for f in 0..caso["quadros"].as_u64().unwrap() {
        let t = f as f64 * dt;
        while msg < script.len() && script[msg][0].as_u64().unwrap() <= f {
            let m = &script[msg][1];
            if detalhar.is_some_and(|d| {
                ["id", "targetId", "casterId"]
                    .iter()
                    .any(|c| m[c].as_i64() == Some(i64::from(d)))
            }) {
                println!("  q{f} {m}");
            }
            let mut plana = m.clone();
            achatar(&mut plana);
            entregar(&mut j, &plana.to_string(), t);
            msg += 1;
        }
        j.passo(dt as f32, t + dt, &Plano);
        if proxima >= amostras.len() || amostras[proxima]["f"].as_u64() != Some(f) {
            continue;
        }
        let esperado = amostras[proxima]["s"].as_object().unwrap();
        proxima += 1;
        j.lugares(&mut lugares);
        lugares.extend(j.eu());
        for (id, a) in esperado {
            let id: i32 = id.parse().unwrap();
            let Some(l) = lugares.iter().find(|l| l.id == id) else {
                continue;
            };
            let d = (a[0].as_f64().unwrap() - f64::from(l.x))
                .hypot(a[1].as_f64().unwrap() - f64::from(l.y));
            let do_jogo = rumo_do_referencia(a[2].as_f64().unwrap());
            let g = graus(
                do_jogo * 360.0 / 65536.0,
                f64::from(l.rumo) * 360.0 / 65536.0,
            );
            let p = piores.entry(id).or_default();
            p.amostras += 1;
            p.acima += u32::from(d > 2.0);
            if d > p.unidades {
                (p.unidades, p.quadro) = (d, f);
            }
            if g > p.graus {
                (p.graus, p.quadro_graus) = (g, f);
            }
            if detalhar == Some(id) && (d > 2.0 || g > 5.0) {
                println!(
                    "q{f} do_jogo ({}, {}, {do_jogo:.0}) regras ({}, {}, {}) d={d:.1} g={g:.1}",
                    a[0], a[1], l.x, l.y, l.rumo
                );
            }
        }
    }
    let total: u32 = piores.values().map(|p| p.amostras).sum();
    let acima: u32 = piores.values().map(|p| p.acima).sum();
    println!(
        "{} seres, {total} amostras, {acima} acima de 2 unidades",
        piores.len()
    );
    let meu = piores.get(&eu).copied().unwrap_or_default();
    println!(
        "eu {eu}: {:.1} unidades (q{}), {:.1} graus (q{}), {} acima",
        meu.unidades, meu.quadro, meu.graus, meu.quadro_graus, meu.acima
    );
    let mut ordem: Vec<_> = piores.iter().filter(|(id, _)| **id != eu).collect();
    ordem.sort_by(|a, b| b.1.unidades.total_cmp(&a.1.unidades));
    for (id, p) in ordem.iter().take(5) {
        println!(
            "outro {id}: {:.1} unidades (q{}), {:.1} graus (q{}), {} de {} acima",
            p.unidades, p.quadro, p.graus, p.quadro_graus, p.acima, p.amostras
        );
    }
}

/// O que as regras têm de um ser, para comparar com o que o servidor disse dele.
fn diferencas(j: &mut Jogo, id: i32, v: &Value) -> Vec<String> {
    let mut saida = Vec::new();
    let Some(corpo) = j.corpo(id) else {
        return vec!["não existe nas regras".into()];
    };
    let [x, y, _] = regras::corpo::para_l2(corpo.pos);
    let num = |c: &str| v[c].as_f64();
    if let (Some(vx), Some(vy)) = (num("x"), num("y")) {
        let d = (vx - f64::from(x)).hypot(vy - f64::from(y));
        if d > 40.0 {
            saida.push(format!("posição a {d:.0} ({x},{y} x {vx},{vy})"));
        }
    }
    let morto = v["dead"].as_bool().unwrap_or(false);
    if corpo.morto != morto {
        saida.push(format!("morto {} x {morto}", corpo.morto));
    }
    if let Some(w @ (0 | 1)) = v["waitType"].as_i64()
        && corpo.tipo != contratos::cena::Tipo::Npc
        && corpo.sentado != (w == 0)
    {
        saida.push(format!("sentado {} x {}", corpo.sentado, w == 0));
    }
    let estado = j.estado(id);
    let montaria = v["mountType"].as_i64().unwrap_or(0) as i32;
    if estado.montaria.map_or(0, |m| m.0) != montaria {
        saida.push(format!("montaria {:?} x {montaria}", estado.montaria));
    }
    if let Some(a) = v["abnormal"].as_i64()
        && !morto
        && i64::from(estado.anormal.0) != a
    {
        saida.push(format!("abnormal {:#x} x {a:#x}", estado.anormal.0));
    }
    if let Some(mul) = num("speedMul")
        && let Some(base) = num(
            if v["running"].as_bool().unwrap_or(true) || v["running"].as_i64() == Some(1) {
                "runSpeed"
            } else {
                "walkSpeed"
            },
        )
    {
        let esperado = base * mul * 0.01;
        if (corpo.velocidade_base() - esperado).abs() > 0.02 {
            saida.push(format!(
                "velocidade {:.2} x {esperado:.2} m/s",
                corpo.velocidade_base()
            ));
        }
    }
    if let (Some(hp), Some((atual, _))) = (num("hp"), j.vida(id))
        && (f64::from(atual) - hp).abs() > 0.02 * num("maxHp").unwrap_or(hp).max(1.0)
    {
        saida.push(format!("vida {atual} x {hp}"));
    }
    let roupa = match j.aparencia(id) {
        Some(regras::Aparencia::Eu(p)) => p.paperdoll.clone(),
        Some(regras::Aparencia::Jogador(p)) => p.paperdoll.clone(),
        _ => None,
    };
    if let (Some(minha), Some(deles)) = (roupa, v["paperdoll"].as_object()) {
        for peca in ["rhand", "lhand", "head", "chest", "legs", "gloves", "feet"] {
            let de = |x: Option<&Value>| x.and_then(Value::as_i64).unwrap_or(0);
            let (a, b) = (de(minha.get(peca)), de(deles.get(peca)));
            if a != b {
                saida.push(format!("{peca} {a} x {b}"));
            }
        }
    }
    saida
}

#[test]
#[ignore = "precisa de SESSOES=<pasta de situacoes.mjs>"]
fn conferencias() {
    let pasta = std::env::var("SESSOES").unwrap();
    let mut arquivos: Vec<_> = std::fs::read_dir(pasta)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
        .collect();
    arquivos.sort();
    let (mut total, mut ruins) = (0, 0);
    for arquivo in arquivos {
        let nome = arquivo.file_stem().unwrap().to_string_lossy().into_owned();
        let linhas: Vec<Value> = std::fs::read_to_string(&arquivo)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        let mut jogos: BTreeMap<String, (Jogo, f64)> = BTreeMap::new();
        let t0 = linhas.first().and_then(|l| l["t"].as_f64()).unwrap_or(0.0);
        for l in &linhas {
            let quem = l["quem"].as_str().unwrap_or_default().to_owned();
            let t = (l["t"].as_f64().unwrap() - t0) / 1000.0;
            let (j, agora) = jogos
                .entry(quem.clone())
                .or_insert_with(|| (Jogo::novo(), t));
            while *agora + 0.1 < t {
                *agora += 0.1;
                j.passo(0.1, *agora, &SemCena);
            }
            match l["sentido"].as_str() {
                Some("recebe") => entregar(j, &l["msg"].to_string(), *agora),
                Some("confere") => {
                    let onde = l["msg"]["nome"].as_str().unwrap_or_default();
                    for (id, v) in l["msg"]["servidor"].as_object().unwrap() {
                        let id: i32 = id.parse().unwrap();
                        if v.as_object().is_none_or(serde_json::Map::is_empty) {
                            println!("{nome}/{onde} {quem}: o olheiro não viu {id}");
                            continue;
                        }
                        total += 1;
                        let d = diferencas(j, id, v);
                        if !d.is_empty() {
                            ruins += 1;
                            println!("DIFERE {nome}/{onde} {quem} id {id}: {}", d.join("; "));
                        }
                    }
                    for p in l["msg"]["portas"].as_array().into_iter().flatten() {
                        let porta = p["doorId"].as_i64();
                        let fechada = p["closed"].as_bool().unwrap_or(false)
                            || p["closed"].as_i64() == Some(1);
                        if let Some(minha) =
                            j.portas().find(|x| Some(i64::from(x.door_id)) == porta)
                        {
                            total += 1;
                            if minha.fechada != fechada {
                                ruins += 1;
                                println!(
                                    "DIFERE {nome}/{onde} porta {porta:?}: fechada {}",
                                    !fechada
                                );
                            }
                        }
                    }
                    let extras = (
                        j.mascotes().len(),
                        j.grupo().len(),
                        j.em_duelo(),
                        j.em_paz(),
                        j.meu_id().and_then(|id| j.placa(id)).map(|p| p.tipo),
                    );
                    println!(
                        "ok? {nome}/{onde} {quem}: mascotes {} grupo {} duelo {} paz {} loja {:?}",
                        extras.0, extras.1, extras.2, extras.3, extras.4
                    );
                }
                _ => {}
            }
        }
    }
    println!("{total} seres e portas conferidos, {ruins} diferentes");
}
