//! Mensagens e toques ao acaso sobre a geodata real do cliente anterior: nenhum pânico nem número inválido.
//! Corpo abaixo do chão só é contado: as ordens sorteadas atravessam morros que o servidor
//! contornaria, e aí a regra de andar (a do cliente anterior) mantém a altura. `FUZZ_SEGUNDOS=120 cargo test -p regras --test fuzz -- --ignored --nocapture`
#![allow(clippy::unwrap_used)]
mod comum;

use comum::{entrar, receber};
use contratos::pagina::{FasePonteiro, ParaMotor};
use regras::geodata::Geodata;
use regras::{Jogo, SemCena};
use std::collections::BTreeMap;
use std::process::Command;
use std::time::{Duration, Instant};

const MAPAS: [(&str, [f64; 2]); 4] = [
    ("21_19", [46900.0, 51500.0]),
    ("22_22", [82700.0, 148_600.0]),
    ("19_16", [-19000.0, -49000.0]),
    ("21_25", [52000.0, 245_000.0]),
];

struct Sorte(u64);

impl Sorte {
    fn n(&mut self, m: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % m
    }

    fn i(&mut self, a: i32, b: i32) -> i32 {
        a + self.n((b - a + 1) as u64) as i32
    }
}

fn do_jogo() -> String {
    std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").to_owned())
}

fn geodata(mapa: &str) -> Geodata {
    let pasta = format!("{}/assets/world/{mapa}", do_jogo());
    let meta = std::fs::read(format!("{pasta}/geodata.json")).unwrap();
    let v: serde_json::Value = serde_json::from_slice(&meta).unwrap();
    let nome = v["layers"][0]["zstd"]["data"].as_str().unwrap();
    let saida = Command::new("zstd")
        .args(["-dcq", &format!("{pasta}/{nome}")])
        .output()
        .unwrap();
    assert!(saida.status.success(), "zstd falhou");
    Geodata::de_json(&meta, saida.stdout).unwrap()
}

/// Célula de onde se sai andando, em volta de `c`.
fn ponto(g: &Geodata, r: &mut Sorte, c: [f64; 2], raio: i32) -> [i32; 3] {
    for _ in 0..10_000 {
        let x = c[0] + f64::from(r.i(-raio, raio));
        let y = c[1] + f64::from(r.i(-raio, raio));
        let camadas: Vec<_> = g.camadas(x, y).iter().collect();
        if camadas.is_empty() {
            continue;
        }
        let k = camadas[r.n(camadas.len() as u64) as usize];
        if k.nswe != 0 {
            return [x as i32, y as i32, k.altura + 16];
        }
    }
    [c[0] as i32, c[1] as i32, 0]
}

fn mensagem(r: &mut Sorte, [x, y, z]: [i32; 3], [a, b, c]: [i32; 3], eu: [i32; 3]) -> String {
    let (id, alvo) = (r.i(1, 8), r.i(1, 8));
    let pos = format!(r#""x":{x},"y":{y},"z":{z}"#);
    let para = format!(r#""tx":{a},"ty":{b},"tz":{c}"#);
    match r.n(34) {
        0 => format!(
            // O id 1 é o meu: o servidor nunca o dá a um NPC.
            r#"{{"op":"addNpc","id":{},"npcId":2000{},"isAttackable":1,{pos},"runSpeed":120,"walkSpeed":40}}"#,
            id.max(2),
            r.n(2)
        ),
        1 => format!(
            r#"{{"op":"addPlayer","id":{id},"name":"p{id}",{pos},"mountType":{},"mountNpcId":12526,"store":{}}}"#,
            r.n(3),
            r.n(4)
        ),
        2 | 3 => format!(r#"{{"op":"move","id":{id},{pos},{para}}}"#),
        4 => format!(
            r#"{{"op":"moveToPawn","id":{id},"targetId":{alvo},"distance":{},{pos}}}"#,
            r.i(0, 100)
        ),
        5 => format!(r#"{{"op":"stopMove","id":{id},{pos}}}"#),
        6 => format!(r#"{{"op":"validate","id":{id},{pos}}}"#),
        7 if r.n(6) == 0 => format!(r#"{{"op":"teleport","id":{id},{pos}}}"#),
        8 => format!(
            r#"{{"op":"attack","id":{id},"targetId":{alvo},{pos},"hitDelay":{}}}"#,
            r.i(0, 900)
        ),
        9 => format!(r#"{{"op":"die","id":{id}}}"#),
        10 | 11 => format!(r#"{{"op":"revive","id":{id}}}"#),
        12 => format!(
            r#"{{"op":"flyTo","id":{id},"x":{},"y":{},"z":{},{para},"flyType":{}}}"#,
            eu[0],
            eu[1],
            eu[2] + 16,
            r.n(4)
        ),
        13 => format!(
            r#"{{"op":"ride","id":{id},"riding":{},"mountType":{},"npcId":12621}}"#,
            r.n(2) == 0,
            1 + r.n(2)
        ),
        14 => format!(r#"{{"op":"changeWait","id":{id},"waitType":{}}}"#, r.n(4)),
        15 => format!(r#"{{"op":"remove","id":{alvo}}}"#),
        16 => format!(
            r#"{{"op":"skillCast","casterId":{id},"targetId":{alvo},"skillId":3,"hitTime":{}}}"#,
            r.i(0, 3000)
        ),
        17 => format!(
            r#"{{"op":"addDrop","id":{},"itemId":57,"count":1,{pos},"thrown":{},"dropperId":{alvo}}}"#,
            r.i(20, 40),
            r.n(2) == 0
        ),
        18 => format!(r#"{{"op":"remove","id":{}}}"#, r.i(20, 40)),
        19 => format!(r#"{{"op":"staticObject","staticId":1,"objId":900,{pos}}}"#),
        20 => format!(r#"{{"op":"chairSit","id":{id},"staticId":1,{pos}}}"#),
        21 => format!(
            r#"{{"op":"socialAction","id":{id},"actionId":{}}}"#,
            r.i(1, 16)
        ),
        22 => format!(r#"{{"op":"petInfo","id":{id}}}"#),
        23 => format!(r#"{{"op":"target_ok","id":{alvo}}}"#),
        24 => format!(r#"{{"op":"vehicleInfo","boatId":99,{pos},"heading":0}}"#),
        25 => format!(r#"{{"op":"vehicleGetOn","id":{id},"boatId":99,"x":0,"y":0,"z":0}}"#),
        26 => format!(r#"{{"op":"vehicleGetOff","id":{id},"boatId":99,{pos}}}"#),
        _ => String::new(),
    }
}

/// Uma partida de `passos` quadros; devolve o primeiro caso de cada defeito.
fn partida(g: &Geodata, mapa: &str, c: [f64; 2], semente: u64, passos: u32) -> Vec<String> {
    let mut r = Sorte(semente.wrapping_mul(2_654_435_761) | 1);
    let mut j = Jogo::novo();
    j.colocar_geodata(g.clone());
    entrar(&mut j);
    let [x, y, z] = ponto(g, &mut r, c, 1500);
    receber(
        &mut j,
        &format!(r#"{{"op":"teleport","id":1,"x":{x},"y":{y},"z":{z}}}"#),
        0.0,
    );
    let tamanho = ParaMotor::Tamanho {
        largura: 915,
        altura: 412,
    };
    j.entrada(&tamanho, &SemCena, 0.0);
    let masmorra = mapa == "19_16" || mapa == "21_25";
    let mut t = 0.0;
    let mut achados = BTreeMap::<&str, String>::new();
    for passo in 0..passos {
        let eu = j.eu().unwrap();
        let perto = [f64::from(eu.x), f64::from(eu.y)];
        let de = ponto(g, &mut r, perto, 600);
        let ate = ponto(g, &mut r, perto, 600);
        let mut feito = String::new();
        match r.n(16) {
            0 => {
                let d = ParaMotor::Direcional {
                    x: r.i(-1, 1) as f32,
                    y: r.i(-1, 1) as f32,
                };
                j.entrada(&d, &SemCena, t);
            }
            1 => {
                let (px, py) = (r.i(0, 915) as f32, r.i(0, 412) as f32);
                let _ = j.cursor(px, py);
                for fase in [FasePonteiro::Baixou, FasePonteiro::Soltou] {
                    let p = ParaMotor::Ponteiro {
                        fase,
                        id: 1,
                        x: px,
                        y: py,
                        botao: 0,
                        toque: true,
                    };
                    j.entrada(&p, &SemCena, t);
                }
            }
            2 => {
                j.executar_acao([0, 2, 4, 5, 6, 18][r.n(6) as usize]);
            }
            _ => {
                feito = mensagem(&mut r, de, ate, [eu.x, eu.y, eu.z]);
                if !feito.is_empty() {
                    receber(&mut j, &feito, t);
                }
            }
        }
        let dt = if r.n(200) == 0 {
            8.0
        } else {
            (1 + r.n(6)) as f64 / 60.0
        };
        t += dt;
        j.passo(dt as f32, t, &SemCena);
        j.saidas().for_each(drop);
        j.avisos().for_each(drop);
        let camera = j.camera();
        assert!(
            camera.olho.is_finite() && camera.alvo.is_finite(),
            "câmera, {mapa} semente {semente} passo {passo}: {feito}"
        );
        for s in j.seres() {
            assert!(
                s.pes.is_finite() && s.giro.is_finite() && s.ritmo.is_finite(),
                "{s:?}"
            );
            let estado = j.estado(s.id);
            if masmorra || estado.voando || estado.embarcado {
                continue;
            }
            let [lx, ly, lz] = [s.pes.x, -s.pes.z, s.pes.y].map(|v| f64::from(v) * 100.0);
            if g.cobre(lx, ly)
                && let Some(chao) = g.mais_baixa(lx, ly)
                && lz < chao - 80.0
                // Com o Z do servidor abaixo do chão o cliente anterior também fica embaixo (o sorteio dá
                // alturas de outro ponto); o defeito é descer sem o servidor mandar.
                && j.corpo(s.id).unwrap().server_z.is_none_or(|z| z * 100.0 >= chao - 80.0)
            {
                let morto = j.corpo(s.id).unwrap().morto;
                let chave = if morto {
                    "morto abaixo do chão"
                } else {
                    "abaixo do chão"
                };
                achados.entry(chave).or_insert_with(|| {
                    format!("{mapa} semente {semente} passo {passo} id {} z={lz:.0} chão={chao} última={feito}", s.id)
                });
            }
        }
    }
    achados
        .into_iter()
        .map(|(k, v)| format!("{k}: {v}"))
        .collect()
}

#[test]
#[ignore = "precisa da geodata do cliente anterior e do zstd"]
fn ao_acaso_na_geodata_real() {
    let segundos = std::env::var("FUZZ_SEGUNDOS")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(10);
    let mapas: Vec<_> = MAPAS
        .iter()
        .map(|&(nome, c)| {
            let g = geodata(nome);
            let o = g.meta().origin;
            let c = if g.cobre(c[0], c[1]) {
                c
            } else {
                [o[0] + 16384.0, o[1] + 16384.0]
            };
            (nome, c, g)
        })
        .collect();
    let comeco = Instant::now();
    let (mut partidas, mut abaixo) = (0_u64, BTreeMap::<String, (u32, String)>::new());
    while comeco.elapsed() < Duration::from_secs(segundos) {
        let (nome, c, g) = &mapas[(partidas % 4) as usize];
        for achado in partida(g, nome, *c, partidas + 1, 6000) {
            let chave = achado.split(':').next().unwrap_or_default().to_owned();
            abaixo.entry(chave).or_insert((0, achado)).0 += 1;
        }
        partidas += 1;
    }
    println!("{partidas} partidas de 6000 quadros em {segundos} s");
    for (n, exemplo) in abaixo.values() {
        println!("{n}x {exemplo}");
    }
}
