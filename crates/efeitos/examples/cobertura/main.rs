//! Os mesmos casos de `ferramentas/cobertura-do_jogo.mjs` na linha do tempo do motor, sem desenho, e a
//! diferença entre o que cada lado pediu.
//!   cargo run -p efeitos --release --example cobertura -- <pasta com cena.json, casos.json, do_jogo.json>
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
use efeitos::{Cena, Corpo, Evento, Motor, Nivel};
use glam::{Quat, Vec3};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const DADOS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo");
const PASSO: f32 = 0.1;

struct Ser {
    id: i32,
    corpo: Corpo,
    ossos: Vec<(String, Vec3, Quat)>,
}
struct Palco(Vec<Ser>);

impl Cena for Palco {
    fn corpo(&self, id: i32) -> Option<Corpo> {
        self.0.iter().find(|s| s.id == id).map(|s| s.corpo)
    }
    fn osso(&self, id: i32, nome: &str) -> Option<(Vec3, Quat)> {
        let s = self.0.iter().find(|s| s.id == id)?;
        s.ossos.iter().find(|o| o.0 == nome).map(|o| (o.1, o.2))
    }
}

fn f(v: &Value) -> f32 {
    v.as_f64().unwrap_or(0.0) as f32
}
fn v3(v: &Value) -> Vec3 {
    Vec3::new(f(&v[0]), f(&v[1]), f(&v[2]))
}

fn ler(caminho: &std::path::Path) -> Value {
    serde_json::from_slice(&std::fs::read(caminho).unwrap()).unwrap()
}

fn tabelas(m: &mut Motor) {
    let d = |n: &str| std::fs::read(format!("{DADOS}/assets/gamedata/{n}")).unwrap();
    m.tabelas.classes(&d("effectclasses.json")).unwrap();
    m.tabelas.magias(&d("skillvfx.json")).unwrap();
    m.tabelas
        .nativas(
            &d("skillfx-native.json"),
            &d("soulshot.json"),
            &d("skillanim.json"),
        )
        .unwrap();
}

/// Nome curto e minúsculo de classe, ou `fx{n}` e onde.
fn chave(nome: &str, onde: &str) -> String {
    let curto = nome.rsplit('.').next().unwrap_or(nome).to_lowercase();
    format!("{curto}{}{onde}", if onde.is_empty() { "" } else { "@" })
}

fn rodar(
    m: &mut Motor,
    palco: &Palco,
    eu: i32,
    alvo: i32,
    extras: &[i32],
    id: u32,
    nivel: u32,
) -> Vec<String> {
    m.limpar();
    m.registro = Some(Vec::new());
    m.receber(
        &Evento::Conjurar {
            conjurador: eu,
            alvo,
            id,
            nivel,
            duracao: 1.5,
        },
        palco,
    );
    for i in 1..=41 {
        if i == 13 {
            for &a in std::iter::once(&alvo).chain(extras) {
                m.receber(
                    &Evento::Lancar {
                        conjurador: eu,
                        alvo: a,
                        id,
                    },
                    palco,
                );
            }
        }
        m.avancar(PASSO, palco);
    }
    let mut achados: Vec<String> = m
        .registro
        .take()
        .unwrap_or_default()
        .iter()
        .map(|(nome, ator, voa)| {
            let onde = match (nome.starts_with("fx"), voa, ator) {
                (false, ..) => "",
                (_, true, _) => "v",
                (_, _, Some(a)) if *a == eu => "c",
                _ => "t",
            };
            chave(nome, onde)
        })
        .collect();
    achados.sort();
    achados
}

fn main() {
    let pasta = std::path::PathBuf::from(std::env::args().nth(1).expect("pasta"));
    let cena = ler(&pasta.join("cena.json"));
    let eu = cena["eu"].as_i64().unwrap() as i32;
    let seres: Vec<Ser> = cena["seres"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| {
            let id = s["id"].as_i64().unwrap() as i32;
            Ser {
                id,
                corpo: Corpo {
                    pes: v3(&s["pes"]),
                    giro: f(&s["giro"]),
                    raio: f(&s["raio"]),
                    altura: f(&s["altura"]),
                    morto: false,
                    npc: id != eu,
                    arma: s["arma"].as_u64().unwrap_or(0) as u8,
                    escudo: false,
                },
                ossos: s["ossos"]
                    .as_object()
                    .unwrap()
                    .iter()
                    .map(|(n, o)| {
                        let q = &o["giro"];
                        (
                            n.clone(),
                            v3(&o["pos"]),
                            Quat::from_xyzw(f(&q[0]), f(&q[1]), f(&q[2]), f(&q[3])),
                        )
                    })
                    .collect(),
            }
        })
        .collect();
    let mobs: Vec<i32> = seres.iter().map(|s| s.id).filter(|&i| i != eu).collect();
    let palco = Palco(seres);
    let mut m = Motor::default();
    m.nivel = Nivel::Alto;
    m.eu = eu;
    tabelas(&mut m);

    let do_jogo = ler(&pasta.join("do_jogo.json"));
    let (mut iguais, mut diferencas, mut erros) = (0, Vec::new(), 0);
    let mut por_nome: BTreeMap<String, (i32, i32)> = BTreeMap::new();
    for c in do_jogo.as_array().unwrap() {
        let (id, nivel) = (
            c["id"].as_u64().unwrap() as u32,
            c["nivel"].as_u64().unwrap() as u32,
        );
        let cenario = c["cenario"].as_str().unwrap();
        let (alvo, extras): (i32, &[i32]) = match cenario {
            "si" => (eu, &[]),
            "alvo" => (mobs[0], &[]),
            _ => (mobs[0], &mobs[1..]),
        };
        erros += i32::from(c["ok"] != json!(true));
        let mut dele: Vec<String> = c["efeitos"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| chave(e["nome"].as_str().unwrap(), e["onde"].as_str().unwrap()))
            .collect();
        dele.sort();
        let meu = rodar(&mut m, &palco, eu, alvo, extras, id, nivel);
        if meu == dele {
            iguais += 1;
            continue;
        }
        let mut so_referencia = dele.clone();
        let mut so_meu = Vec::new();
        for n in &meu {
            match so_referencia.iter().position(|x| x == n) {
                Some(i) => {
                    so_referencia.remove(i);
                }
                None => so_meu.push(n.clone()),
            }
        }
        for n in &so_referencia {
            por_nome.entry(n.clone()).or_default().0 += 1;
        }
        for n in &so_meu {
            por_nome.entry(n.clone()).or_default().1 += 1;
        }
        diferencas.push(json!({"id": id, "nivel": nivel, "cenario": cenario, "soAnterior": so_referencia, "soNovo": so_meu, "ok": c["ok"]}));
    }
    std::fs::write(
        pasta.join("diferencas.json"),
        serde_json::to_vec_pretty(&diferencas).unwrap(),
    )
    .unwrap();
    let total = do_jogo.as_array().unwrap().len();
    println!(
        "casos {total}, iguais {iguais}, diferentes {}, erros no cliente anterior {erros}",
        diferencas.len()
    );
    let mut nomes: Vec<_> = por_nome.into_iter().collect();
    nomes.sort_by_key(|(_, (a, b))| -(a + b));
    for (n, (a, b)) in nomes.iter().take(30) {
        println!("  {n}: só no cliente anterior {a}, só no novo {b}");
    }
}
