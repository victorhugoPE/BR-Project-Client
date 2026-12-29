#![allow(clippy::unwrap_used)]
//! Jogador e NPC não passam um por dentro do outro na tela; a posição do servidor não muda.
mod comum;

use comum::*;
use glam::Vec3;
use regras::{Cenario, Jogo};

const QUADRO: f64 = 1.0 / 60.0;
/// Eu sem raio informado (8), o monstro de `comum::npc` (12) e 6 de folga.
const JUNTOS_M: f32 = 0.26;
/// Um dedo de tolerância: a rampa é suave.
const FOLGA_M: f32 = 0.01;

fn pes(j: &Jogo, id: i32) -> Vec3 {
    j.seres().iter().find(|s| s.id == id).unwrap().pes
}

fn planar(a: Vec3, b: Vec3) -> f32 {
    (a.x - b.x).hypot(a.z - b.z)
}

fn mandar(j: &mut Jogo, id: i32, de: [i32; 2], ate: [i32; 2], t: f64) {
    let texto = format!(
        r#"{{"op":"move","id":{id},"x":{},"y":{},"z":0,"tx":{},"ty":{},"tz":0}}"#,
        de[0], de[1], ate[0], ate[1]
    );
    receber(j, &texto, t);
}

struct Viagem {
    /// Menor distância entre os dois, na tela e no servidor.
    na_tela: f32,
    no_servidor: f64,
    /// Maior passo de um quadro de cada um (m).
    maior_passo: [f32; 2],
}

fn viajar(j: &mut Jogo, segundos: f64, cena: &dyn Cenario) -> Viagem {
    let mut v = Viagem {
        na_tela: f32::MAX,
        no_servidor: f64::MAX,
        maior_passo: [0.0; 2],
    };
    let mut t = 0.0;
    j.passo(0.0, t, cena);
    while t < segundos {
        let antes = [pes(j, 1), pes(j, 2)];
        t += QUADRO;
        j.passo(QUADRO as f32, t, cena);
        let agora = [pes(j, 1), pes(j, 2)];
        for i in 0..2 {
            v.maior_passo[i] = v.maior_passo[i].max(planar(antes[i], agora[i]));
        }
        v.na_tela = v.na_tela.min(planar(agora[0], agora[1]));
        let (a, b) = (j.corpo(1).unwrap().pos, j.corpo(2).unwrap().pos);
        v.no_servidor = v.no_servidor.min((a.x - b.x).hypot(a.z - b.z));
    }
    v
}

fn dois(x: i32, y: i32) -> Jogo {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, x, y);
    j
}

/// Morador: não é atacável, não sai do lugar por mim.
fn eu_e_um_morador(x: i32, y: i32) -> Jogo {
    let mut j = dois(x, y);
    receber(
        &mut j,
        r#"{"op":"addNpc","id":2,"npcId":20001,"isAttackable":0,"x":0,"y":0,"z":0}"#,
        0.0,
    );
    j
}

#[test]
fn o_monstro_parado_sai_do_meu_caminho_e_volta() {
    for lado in [-9, 0, 4] {
        let mut j = dois(200, lado);
        mandar(&mut j, 1, [0, 0], [400, 0], 0.0);
        let monstro = Vec3::new(2.0, 0.0, -lado as f32 / 100.0);
        let v = viajar(&mut j, 6.0, &Plano);
        assert!(v.no_servidor < 0.1, "a ordem do servidor não muda");
        assert!(v.na_tela > JUNTOS_M - FOLGA_M, "{lado}: {}", v.na_tela);
        // 115 uu/s dão 1,9 cm por quadro.
        assert!(v.maior_passo[0] < 0.0195, "eu senti: {}", v.maior_passo[0]);
        assert_eq!(pes(&j, 1), j.corpo(1).unwrap().pos.as_vec3());
        assert!(v.maior_passo[1] < 0.04, "salto de {}", v.maior_passo[1]);
        assert!(planar(pes(&j, 2), monstro) < 0.01, "volta");
    }
}

#[test]
fn eu_contorno_o_morador_parado() {
    for lado in [-9, 0, 4] {
        let mut j = eu_e_um_morador(200, lado);
        mandar(&mut j, 1, [0, 0], [400, 0], 0.0);
        let monstro = Vec3::new(2.0, 0.0, -lado as f32 / 100.0);
        let v = viajar(&mut j, 5.0, &Plano);
        assert!(v.no_servidor < 0.1, "a ordem do servidor não muda");
        assert!(v.na_tela > JUNTOS_M - FOLGA_M, "{lado}: {}", v.na_tela);
        assert!(v.maior_passo[1] < 1e-6, "o monstro parado não escorrega");
        // 115 uu/s dão 1,9 cm por quadro.
        assert!(v.maior_passo[0] < 0.045, "salto de {}", v.maior_passo[0]);
        assert!(planar(pes(&j, 2), monstro) < 1e-4);
        assert!(planar(pes(&j, 1), Vec3::new(4.0, 0.0, 0.0)) < 0.01, "volta");
    }
}

#[test]
fn o_monstro_que_cruza_por_mim_e_quem_desvia() {
    let mut j = dois(200, 1);
    mandar(&mut j, 2, [200, 1], [-200, 1], 0.0);
    let v = viajar(&mut j, 5.0, &Plano);
    assert!(v.no_servidor < 0.05);
    assert!(v.na_tela > JUNTOS_M - FOLGA_M, "{}", v.na_tela);
    assert!(v.maior_passo[0] < 1e-6, "eu parado não escorrego");
}

#[test]
fn de_frente_cada_um_vai_para_um_lado() {
    let mut j = dois(300, 0);
    mandar(&mut j, 1, [0, 0], [300, 0], 0.0);
    mandar(&mut j, 2, [300, 0], [0, 0], 0.0);
    let v = viajar(&mut j, 5.0, &Plano);
    assert!(v.no_servidor < 0.05);
    assert!(v.na_tela > JUNTOS_M - 0.02, "{}", v.na_tela);
    assert!(v.maior_passo[0] < 0.0195, "quem cede é o monstro");
}

#[test]
fn atacar_um_chefe_grande_acaba_na_borda_dele() {
    let mut j = dois(400, 0);
    receber(
        &mut j,
        r#"{"op":"addNpc","id":2,"npcId":25050,"isAttackable":1,"x":400,"y":0,"z":0,"runSpeed":120,"collisionRadius":60,"collisionHeight":80}"#,
        0.0,
    );
    receber(
        &mut j,
        r#"{"op":"moveToPawn","id":1,"targetId":2,"distance":40,"x":0,"y":0,"z":0}"#,
        0.0,
    );
    let v = viajar(&mut j, 6.0, &Plano);
    assert!(v.no_servidor < 0.45);
    let d = planar(pes(&j, 1), pes(&j, 2));
    assert!((d - 0.74).abs() < 0.01, "parou a {d}");
    assert!(
        pes(&j, 2).z.abs() < 0.02,
        "recua de frente, sem dar a volta"
    );
    assert!(v.maior_passo[0] < 0.0195);
}

#[test]
fn o_monstro_que_vem_me_atacar_nao_me_empurra_nem_da_a_volta() {
    let mut j = dois(300, 0);
    mandar(&mut j, 2, [300, 0], [0, 0], 0.0);
    let mut lado = 0.0_f32;
    let mut t = 0.0;
    while t < 4.0 {
        t += QUADRO;
        j.passo(QUADRO as f32, t, &Plano);
        lado = lado.max(pes(&j, 2).z.abs());
    }
    assert!(pes(&j, 1).length() < 1e-6);
    assert!(lado < 0.01, "desviou {lado}");
    assert!((planar(pes(&j, 1), pes(&j, 2)) - JUNTOS_M).abs() < FOLGA_M);
}

#[test]
fn morto_nao_atrapalha() {
    let mut j = dois(200, 0);
    receber(&mut j, r#"{"op":"die","id":2}"#, 0.0);
    mandar(&mut j, 1, [0, 0], [400, 0], 0.0);
    let v = viajar(&mut j, 5.0, &Plano);
    assert!(v.na_tela < 0.05);
}

/// Passarela de 30 cm: fora dela o chão está 3 m abaixo.
struct Passarela;

impl Cenario for Passarela {
    fn altura_desenhada(&self, _: f64, _: f64, z: f64) -> Option<f64> {
        Some(if z.abs() < 0.15 { 0.0 } else { -3.0 })
    }
}

#[test]
fn nao_desvia_para_o_vazio() {
    let mut j = eu_e_um_morador(200, 0);
    mandar(&mut j, 1, [0, 0], [400, 0], 0.0);
    let mut t = 0.0;
    j.passo(0.0, t, &Passarela);
    while t < 5.0 {
        let antes = pes(&j, 1);
        t += QUADRO;
        j.passo(QUADRO as f32, t, &Passarela);
        let p = pes(&j, 1);
        assert!(planar(antes, p) < 0.045, "treme na beira: {antes} {p}");
        assert!(p.z.abs() < 0.15 && p.y.abs() < 0.01, "{p}");
    }
}

#[test]
fn quem_nao_encosta_em_ninguem_fica_no_ponto_do_servidor() {
    let mut j = dois(200, 60);
    mandar(&mut j, 1, [0, 0], [400, 0], 0.0);
    let mut t = 0.0;
    while t < 4.0 {
        t += QUADRO;
        j.passo(QUADRO as f32, t, &Plano);
        assert_eq!(pes(&j, 1), j.corpo(1).unwrap().pos.as_vec3());
    }
}

#[test]
fn teleporte_nao_arrasta_o_desvio() {
    let mut j = eu_e_um_morador(200, 0);
    mandar(&mut j, 1, [0, 0], [400, 0], 0.0);
    viajar(&mut j, 1.75, &Plano);
    assert!(pes(&j, 1).z.abs() > 0.1, "estava desviando");
    receber(
        &mut j,
        r#"{"op":"teleport","id":1,"x":5000,"y":5000,"z":0}"#,
        1.75,
    );
    j.passo(QUADRO as f32, 1.75 + QUADRO, &Plano);
    assert_eq!(pes(&j, 1), j.corpo(1).unwrap().pos.as_vec3());
}

#[test]
fn cercado_por_monstros_ninguem_fica_tremendo() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    for i in 0..8 {
        let a = f64::from(i) * std::f64::consts::TAU / 8.0;
        let [x, y] = [a.cos(), a.sin()].map(|v| (v * 300.0) as i32);
        npc(&mut j, 10 + i, x, y);
        // Todos param encostados demais, a 10 uu do meu centro.
        mandar(&mut j, 10 + i, [x, y], [x / 30, y / 30], 0.0);
    }
    let mut t = correr(&mut j, 0.0, 5.0);
    assert!(pes(&j, 1).length() < 1e-6, "ninguém me empurra");
    for _ in 0..60 {
        let antes: Vec<Vec3> = j.seres().iter().map(|s| s.pes).collect();
        t += QUADRO;
        j.passo(QUADRO as f32, t, &Plano);
        for (s, a) in j.seres().iter().zip(&antes) {
            assert!(planar(s.pes, *a) < 1e-5, "{} treme", s.id);
            assert!(s.id == 1 || s.pes.length() > JUNTOS_M - FOLGA_M);
        }
    }
    // E saio do cerco: o servidor deixa, a tela acompanha.
    mandar(&mut j, 1, [0, 0], [500, 40], t);
    correr(&mut j, t, 6.0);
    assert!(planar(pes(&j, 1), Vec3::new(5.0, 0.0, -0.4)) < 0.01);
}

#[test]
fn investida_encostado_no_morador_nao_salta() {
    let mut j = eu_e_um_morador(100, 0);
    j.definir_voo_do_fly_to(true);
    mandar(&mut j, 1, [0, 0], [100, 0], 0.0);
    let mut t = correr(&mut j, 0.0, 3.0);
    let encostado = pes(&j, 1);
    assert!(planar(encostado, pes(&j, 2)) > JUNTOS_M - FOLGA_M);
    receber(
        &mut j,
        r#"{"op":"flyTo","id":1,"x":100,"y":0,"z":0,"tx":100,"ty":300,"tz":0,"flyType":3}"#,
        t,
    );
    t += QUADRO;
    j.passo(QUADRO as f32, t, &Plano);
    let p = pes(&j, 1);
    // A investida anda até uns 15 cm por quadro; o desvio não pode sumir junto.
    assert!((p.x - encostado.x).abs() < 0.05, "{encostado} {p}");
}

#[test]
fn morto_levado_para_longe_perde_o_desvio() {
    let mut j = eu_e_um_morador(100, 0);
    mandar(&mut j, 1, [0, 0], [100, 0], 0.0);
    let t = correr(&mut j, 0.0, 3.0);
    receber(&mut j, r#"{"op":"die","id":1}"#, t);
    receber(
        &mut j,
        r#"{"op":"teleport","id":1,"x":5000,"y":5000,"z":0}"#,
        t,
    );
    j.passo(QUADRO as f32, t + QUADRO, &Plano);
    assert_eq!(pes(&j, 1), j.corpo(1).unwrap().pos.as_vec3());
}
