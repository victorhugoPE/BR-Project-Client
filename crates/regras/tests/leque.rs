#![allow(clippy::unwrap_used)]
//! Vários monstros no mesmo jogador: abrem em leque na tela, quietos, e o servidor não muda.
//! Medida de tempo: `cargo test -p regras --release --test leque -- --ignored --nocapture`
mod comum;

use comum::*;
use glam::Vec3;
use regras::geodata::{Geodata, Meta};
use regras::{Cenario, Jogo};
use std::collections::HashMap;
use std::time::Instant;

const QUADRO: f64 = 1.0 / 60.0;
/// Ketra's Head Guard (21346): raio 11, meia altura 38,5; a malha parada mede 28.
const KETRA_M: f64 = 0.28;
/// A pessoa parada mede menos que o raio da ficha (8): vale o da ficha.
const EU_M: f64 = 0.066;
/// 28 do Ketra, 8 meus e 6 de folga.
const DE_MIM_M: f32 = 0.42;
/// Braços podem se cruzar: 80% da soma das larguras.
const ENTRE_KETRAS_M: f32 = 0.448;

fn ketra(j: &mut Jogo, id: i32, x: i32, y: i32) {
    let t = format!(
        r#"{{"op":"addNpc","id":{id},"npcId":21346,"isAttackable":1,"x":{x},"y":{y},"z":0,"runSpeed":170,"walkSpeed":40,"speedMul":1,"running":true,"collisionRadius":11,"collisionHeight":38.5,"pAtkSpd":278}}"#
    );
    receber(j, &t, 0.0);
    j.definir_raio_desenhado(id, KETRA_M);
}

fn eu_e_ketras(quantos: i32, x: i32, y: i32) -> Jogo {
    let mut j = Jogo::novo();
    entrar(&mut j);
    j.definir_raio_desenhado(1, EU_M);
    for i in 0..quantos {
        ketra(&mut j, 10 + i, x, y);
    }
    j.passo(0.0, 0.0, &Plano);
    j
}

fn atacar(j: &mut Jogo, id: i32, t: f64) {
    let p = j.corpo(id).unwrap().pos;
    let texto = format!(
        r#"{{"op":"attack","id":{id},"targetId":1,"damage":1,"x":{},"y":{},"z":0}}"#,
        (p.x * 100.0) as i32,
        (-p.z * 100.0) as i32
    );
    receber(j, &texto, t);
}

fn andar(j: &mut Jogo, id: i32, de: [i32; 2], ate: [i32; 2], t: f64) {
    let texto = format!(
        r#"{{"op":"move","id":{id},"x":{},"y":{},"z":0,"tx":{},"ty":{},"tz":0}}"#,
        de[0], de[1], ate[0], ate[1]
    );
    receber(j, &texto, t);
}

fn planar(a: Vec3, b: Vec3) -> f32 {
    (a.x - b.x).hypot(a.z - b.z)
}

#[derive(Debug, Clone, Copy)]
struct Medida {
    /// Menor distância entre dois monstros e deles até mim.
    entre: f32,
    de_mim: f32,
    /// Maior passo de um monstro num quadro e o maior afastamento do ponto do servidor.
    passo: f32,
    longe: f32,
    /// Quantas vezes o afastamento de alguém inverteu de um quadro para o outro.
    vaivem: u32,
}

impl Medida {
    const NADA: Self = Self {
        entre: f32::MAX,
        de_mim: f32::MAX,
        passo: 0.0,
        longe: 0.0,
        vaivem: 0,
    };
}

fn onde(j: &Jogo) -> HashMap<i32, Vec3> {
    j.seres().iter().map(|s| (s.id, s.pes)).collect()
}

fn medir(j: &mut Jogo, t: &mut f64, segundos: f64, cena: &dyn Cenario) -> Medida {
    let mut m = Medida::NADA;
    let fim = *t + segundos;
    let mut giros: HashMap<i32, Vec3> = HashMap::new();
    let fora = |j: &Jogo, id| {
        let c = j.corpo(id).unwrap();
        (c.visto() - c.pos).as_vec3()
    };
    while *t < fim {
        let antes = onde(j);
        let fora_antes: HashMap<i32, Vec3> = antes.keys().map(|&i| (i, fora(j, i))).collect();
        *t += QUADRO;
        j.passo(QUADRO as f32, *t, cena);
        let eu = j.corpo(1).unwrap().visto().as_vec3();
        assert_eq!(eu, j.corpo(1).unwrap().pos.as_vec3(), "ninguém me empurra");
        let s = j.seres();
        for (i, a) in s.iter().enumerate().filter(|(_, a)| a.id != 1) {
            m.de_mim = m.de_mim.min(planar(a.pes, eu));
            m.longe = m
                .longe
                .max(planar(a.pes, j.corpo(a.id).unwrap().pos.as_vec3()));
            let d = fora(j, a.id) - fora_antes[&a.id];
            let era = giros.insert(a.id, d).unwrap_or_default();
            m.vaivem += u32::from(d.length().min(era.length()) > 2e-3 && d.dot(era) < 0.0);
            m.passo = m.passo.max(planar(a.pes, antes[&a.id]));
            for b in s[..i].iter().filter(|b| b.id != 1) {
                m.entre = m.entre.min(planar(a.pes, b.pes));
            }
        }
    }
    m
}

/// Quem encara alguém aparece virado para ele.
fn conferir_rumo(j: &Jogo) {
    let eu = j.corpo(1).unwrap().visto().as_vec3();
    for s in j.seres().iter().filter(|s| s.id != 1) {
        let quer = (eu - s.pes).with_y(0.0).normalize();
        let tem = Vec3::new(s.giro.sin(), 0.0, s.giro.cos());
        assert!(quer.dot(tem) > 0.98, "{} olha para {tem}, não {quer}", s.id);
    }
}

#[test]
fn empilhados_no_mesmo_ponto_abrem_em_leque_e_ficam_quietos() {
    for quantos in [1, 2, 6, 12] {
        // O servidor os para a 50 de mim, no mesmo ponto; depois, em cima de mim.
        for x in [50, 0] {
            let mut j = eu_e_ketras(quantos, x, 0);
            let mut t = 0.0;
            for id in 10..10 + quantos {
                atacar(&mut j, id, 0.0);
            }
            let abrindo = medir(&mut j, &mut t, 4.0, &Plano);
            let quieto = medir(&mut j, &mut t, 3.0, &Plano);
            println!("{quantos} a {x}: abrindo {abrindo:?}\n    quieto {quieto:?}");
            assert!(abrindo.passo < 0.04, "{quantos}: salto {}", abrindo.passo);
            assert!(abrindo.vaivem <= 2 * quantos as u32, "{quantos}: balança");
            assert!(quieto.passo < 1e-6, "{quantos}: treme {}", quieto.passo);
            assert!(
                quieto.de_mim > DE_MIM_M - 0.005,
                "{quantos}: {}",
                quieto.de_mim
            );
            assert!(quieto.entre > ENTRE_KETRAS_M - 0.005, "{quantos}");
            assert!(quieto.longe <= 1.5 + 1e-4);
            conferir_rumo(&j);
        }
    }
}

#[test]
fn seis_cabem_na_roda_ao_alcance_do_golpe() {
    let mut j = eu_e_ketras(6, 50, 0);
    let mut t = 0.0;
    for id in 10..16 {
        atacar(&mut j, id, 0.0);
    }
    medir(&mut j, &mut t, 5.0, &Plano);
    let mais_longe = j.seres().iter().map(|s| s.pes.length()).fold(0.0, f32::max);
    // O servidor aceita o golpe até 74: 40 de alcance, os raios da ficha (11 e 8) e 15.
    assert!(mais_longe < 0.80, "{mais_longe}");
}

/// Grupos ao acaso, de larguras diferentes, com metade parada a 40 a 59 de mim.
#[test]
fn qualquer_grupo_sossega() {
    let mut semente = 7_u32;
    let mut sorte = |ate: u32| {
        semente = semente.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (semente >> 8) % ate
    };
    for caso in 0..120 {
        let mut j = eu_e_ketras(0, 0, 0);
        let quantos = 2 + sorte(12) as i32;
        for id in 10..10 + quantos {
            let a = f64::from(sorte(628)) / 100.0;
            let r = f64::from(if id % 2 == 0 {
                40 + sorte(20)
            } else {
                sorte(150)
            });
            ketra(&mut j, id, (a.cos() * r) as i32, (a.sin() * r) as i32);
            j.definir_raio_desenhado(id, f64::from(10 + sorte(22)) / 100.0);
            atacar(&mut j, id, 0.0);
        }
        j.passo(0.0, 0.0, &Plano);
        let mut t = 0.0;
        medir(&mut j, &mut t, 8.0, &Plano);
        let quieto = medir(&mut j, &mut t, 1.0, &Plano);
        assert!(quieto.passo < 1e-4, "{caso} ({quantos}): {quieto:?}");
        assert!(quieto.vaivem == 0, "{caso} ({quantos}): {quieto:?}");
    }
}

/// Eu ando; os Ketras me seguem como o servidor manda: ordem nova até mim, parada a 50.
fn seguir(quantos: i32, meu: impl Fn(f64) -> [i32; 2], segundos: f64) -> Medida {
    let mut j = eu_e_ketras(quantos, 300, 0);
    let mut t = 0.0;
    let mut m = Medida::NADA;
    let mut n = 0;
    while t < segundos {
        let destino = meu(t);
        let em = |j: &Jogo, id| {
            let p = j.corpo(id).unwrap().pos;
            [(p.x * 100.0) as i32, (-p.z * 100.0) as i32]
        };
        let eu = em(&j, 1);
        if destino != eu {
            andar(&mut j, 1, eu, destino, t);
        }
        for id in 10..10 + quantos {
            let p = em(&j, id);
            let d = f64::from(p[0] - eu[0]).hypot(f64::from(p[1] - eu[1]));
            if d > 80.0 {
                andar(&mut j, id, p, eu, t);
            } else if d < 60.0 {
                let texto = format!(
                    r#"{{"op":"stopMove","id":{id},"x":{},"y":{},"z":0}}"#,
                    p[0], p[1]
                );
                receber(&mut j, &texto, t);
                if n % 8 == 0 {
                    atacar(&mut j, id, t);
                }
            }
        }
        n += 1;
        let parte = medir(&mut j, &mut t, 0.25, &Plano);
        // Eles partem do mesmo ponto: dá um tempo para abrirem.
        if t > 3.0 {
            m.entre = m.entre.min(parte.entre);
            m.de_mim = m.de_mim.min(parte.de_mim);
        }
        m.passo = m.passo.max(parte.passo);
        m.longe = m.longe.max(parte.longe);
        m.vaivem += parte.vaivem;
    }
    m
}

#[test]
fn andando_e_fugindo_ninguem_me_atravessa() {
    for quantos in [1, 2, 6, 12] {
        let reto = seguir(quantos, |_| [4000, 300], 12.0);
        let roda = seguir(
            quantos,
            |t| {
                let a = t * 0.8;
                [(a.cos() * 200.0) as i32, (a.sin() * 200.0) as i32]
            },
            12.0,
        );
        println!("{quantos} fugindo {reto:?}\n   em roda {roda:?}");
        for m in [reto, roda] {
            assert!(m.de_mim > DE_MIM_M - 0.005, "{quantos}: {}", m.de_mim);
            assert!(m.longe <= 1.5 + 1e-4);
            // 170 por segundo já são 2,8 cm por quadro.
            assert!(m.passo < 0.07, "{quantos}: salto {}", m.passo);
            assert!(m.vaivem <= 2 * quantos as u32, "{quantos}: {}", m.vaivem);
            assert!(m.entre > 0.41, "{quantos}: {}", m.entre);
        }
    }
}

#[test]
fn grupo_parado_longe_de_mim_tambem_se_separa() {
    let mut j = eu_e_ketras(3, 800, 800);
    let mut t = 0.0;
    medir(&mut j, &mut t, 3.0, &Plano);
    let quieto = medir(&mut j, &mut t, 1.0, &Plano);
    assert!(quieto.entre > ENTRE_KETRAS_M - 0.005, "{quieto:?}");
    assert!(quieto.passo < 1e-6);
}

#[test]
fn a_mesma_entrada_da_o_mesmo_resultado() {
    let rodar = || {
        let mut j = eu_e_ketras(12, 30, 10);
        for id in 10..22 {
            atacar(&mut j, id, 0.0);
        }
        medir(&mut j, &mut 0.0, 2.0, &Plano);
        onde(&j)
    };
    assert_eq!(rodar(), rodar());
}

#[test]
fn quem_nao_sai_do_lugar_fica() {
    let mut j = eu_e_ketras(1, 30, 0);
    receber(
        &mut j,
        r#"{"op":"addNpc","id":10,"npcId":18256,"isAttackable":1,"x":30,"y":0,"z":0,"runSpeed":0,"walkSpeed":0}"#,
        0.0,
    );
    let mut t = 0.0;
    medir(&mut j, &mut t, 1.0, &Plano);
    let c = j.corpo(10).unwrap();
    assert_eq!(c.visto(), c.pos);
}

#[test]
fn desenho_enorme_nao_joga_o_corpo_longe() {
    let mut j = eu_e_ketras(1, 30, 0);
    j.definir_raio_desenhado(10, 6.0);
    let mut t = 0.0;
    let m = medir(&mut j, &mut t, 3.0, &Plano);
    // Raio da ficha 11 mais 20 de sobra, mais os meus 8 e 6 de folga.
    assert!((j.corpo(10).unwrap().visto().x - 0.45).abs() < 0.01);
    assert!(m.longe < 0.2);
}

/// Laje de 1 m de largura; fora dela o chão está 3 m abaixo.
struct Laje;

impl Cenario for Laje {
    fn altura_desenhada(&self, _: f64, _: f64, z: f64) -> Option<f64> {
        Some(if z.abs() < 0.5 { 0.0 } else { -3.0 })
    }
}

#[test]
fn o_leque_nao_cai_do_barranco() {
    let mut j = eu_e_ketras(6, 50, 0);
    for id in 10..16 {
        atacar(&mut j, id, 0.0);
    }
    let mut t = 0.0;
    medir(&mut j, &mut t, 5.0, &Laje);
    let quieto = medir(&mut j, &mut t, 1.0, &Laje);
    println!("na laje {quieto:?}");
    assert!(quieto.passo < 1e-3, "treme na beira: {}", quieto.passo);
    for s in j.seres() {
        assert!(s.pes.z.abs() < 0.5 && s.pes.y.abs() < 0.01, "{}", s.pes);
    }
}

/// Chão plano de 512 por 512 em volta de mim, com um muro que começa em y = 32.
fn com_muro() -> Geodata {
    const BLOCOS: i32 = 4;
    let mut b = vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0];
    for _ in 0..BLOCOS {
        for by in 0..BLOCOS {
            b.push(2);
            for _ in 0..8 {
                for y in 0..8 {
                    // Sul (y+) é o bit 4.
                    let passa: u16 = match by * 8 + y {
                        17 => 15 & !4,
                        18.. => 0,
                        _ => 15,
                    };
                    b.push(1);
                    b.extend_from_slice(&passa.to_le_bytes());
                }
            }
        }
    }
    let meta = Meta {
        origin: [-256.0; 2],
        cells: BLOCOS * 8,
        blocks: BLOCOS,
        ..Meta::default()
    };
    Geodata::nova(meta, b).unwrap()
}

#[test]
fn o_leque_nao_atravessa_o_muro() {
    let abrir = |muro: bool| {
        let mut j = eu_e_ketras(8, 50, 10);
        if muro {
            j.colocar_geodata(com_muro());
        }
        for id in 10..18 {
            atacar(&mut j, id, 0.0);
        }
        let mut t = 0.0;
        medir(&mut j, &mut t, 5.0, &Plano);
        let quieto = medir(&mut j, &mut t, 1.0, &Plano);
        assert!(quieto.passo < 2e-3, "treme no muro: {}", quieto.passo);
        j.seres().iter().map(|s| -s.pes.z).fold(0.0, f32::max)
    };
    assert!(abrir(false) > 0.4, "sem o muro alguém passaria");
    let ate = abrir(true);
    assert!(ate <= 0.32, "foi até {ate}");
}

#[test]
#[ignore = "medida de tempo"]
fn custo_com_60_e_150_corpos() {
    for (quantos, junto) in [(60, false), (150, false), (60, true), (150, true)] {
        let mut j = Jogo::novo();
        entrar(&mut j);
        for i in 0..quantos {
            // Grupos de seis em pontos de uma grade, ou todos no mesmo ponto.
            let g = if junto { 0 } else { i / 6 };
            ketra(&mut j, 10 + i, (g % 5) * 300 - 600, (g / 5) * 300 - 600);
        }
        for (nome, quadros) in [("abrindo", 60), ("depois", 600)] {
            let mut t = if nome == "abrindo" { 0.0 } else { 1.0 };
            let (mut total, mut pior) = (0.0, 0.0_f64);
            for q in 0..quadros {
                if q % 60 == 0 {
                    for i in 0..quantos / 3 {
                        let p = j.corpo(10 + i).unwrap().pos;
                        let de = [(p.x * 100.0) as i32, (-p.z * 100.0) as i32];
                        andar(&mut j, 10 + i, de, [de[0] + 80, de[1] + 40], t);
                    }
                }
                t += QUADRO;
                let antes = Instant::now();
                j.passo(QUADRO as f32, t, &Plano);
                let d = antes.elapsed().as_secs_f64() * 1e6;
                total += d;
                pior = pior.max(d);
            }
            println!(
                "{quantos} corpos, juntos {junto}, {nome}: {:.1} us por passo, pior {pior:.0}",
                total / f64::from(quadros)
            );
        }
    }
}
