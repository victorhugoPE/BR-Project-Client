//! Defeitos provados pela revisão da etapa 2: barco, portas, voo.
#![allow(clippy::unwrap_used)]
mod comum;

use comum::*;
use contratos::pagina::{FasePonteiro, ParaMotor};
use glam::{Vec2, Vec3};
use rede::Pedido;
use regras::veiculo::Barco;
use regras::{Cenario, Jogo, Toque, toque::projetar};

fn tela(j: &mut Jogo) {
    let t = ParaMotor::Tamanho {
        largura: 915,
        altura: 412,
    };
    j.entrada(&t, &Plano, 0.0);
}

fn pronto() -> Jogo {
    let mut j = Jogo::novo();
    entrar(&mut j);
    tela(&mut j);
    correr(&mut j, 0.0, 0.1);
    j.saidas().for_each(drop);
    j
}

fn pedidos(j: &mut Jogo) -> Vec<Pedido> {
    j.saidas().collect()
}

/// Mar 5 cm abaixo do convés.
struct Mar;

impl Cenario for Mar {
    fn tracar(&self, o: Vec3, d: Vec3, alcance: f32) -> Option<Toque> {
        let t = (-0.05 - o.y) / d.y;
        (d.y < 0.0 && t >= 0.0 && t <= alcance).then(|| Toque {
            distancia: t,
            ponto: o + d * t,
            normal: Some(Vec3::Y),
        })
    }
}

/// Quadrado virado para cima, como dois triângulos do `ship_l01_deck.json`.
fn quadrado(x0: f64, x1: f64, meio: f64, z: f64) -> Vec<f64> {
    let (a, b) = (-meio, meio);
    vec![
        x0, a, z, x1, a, z, x1, b, z, //
        x0, a, z, x1, b, z, x0, b, z,
    ]
}

#[test]
fn clique_no_conves_de_cima_nao_desembarca() {
    let mut conves = quadrado(-600.0, 600.0, 600.0, 0.0);
    // Castelo 50 acima do passageiro, em cada lado.
    for lado in [(40.0, 200.0), (-200.0, -40.0)] {
        conves.extend(quadrado(lado.0, lado.1, 200.0, 50.0));
    }
    let barco = Barco::default();
    let mut vistos = 0;
    for alvo in [
        [60.0, 0.0, 50.0],
        [-60.0, 0.0, 50.0],
        [90.0, 0.0, 50.0],
        [-90.0, 0.0, 50.0],
    ] {
        let mut j = pronto();
        j.definir_conves(conves.clone());
        receber(
            &mut j,
            r#"{"op":"vehicleInfo","boatId":9,"x":0,"y":0,"z":0,"heading":0}"#,
            0.1,
        );
        receber(
            &mut j,
            r#"{"op":"vehicleGetOn","id":1,"boatId":9,"x":0,"y":0,"z":0}"#,
            0.1,
        );
        let mut t = 0.1;
        for _ in 0..90 {
            t += 1.0 / 60.0;
            j.passo(1.0 / 60.0, t, &Mar);
        }
        j.saidas().for_each(drop);
        let w = barco.para_o_mundo(alvo, 0.0);
        let cena = Vec3::new(w[0] as f32, (w[2] - 10.0) as f32, -w[1] as f32) * 0.01;
        let Some(p) = projetar(&j.camera(), Vec2::new(915.0, 412.0), cena) else {
            continue;
        };
        if p.cmplt(Vec2::ZERO).any() || p.x > 915.0 || p.y > 412.0 {
            continue;
        }
        vistos += 1;
        for fase in [FasePonteiro::Baixou, FasePonteiro::Soltou] {
            let r = ParaMotor::Ponteiro {
                fase,
                id: 1,
                x: p.x,
                y: p.y,
                botao: 0,
                toque: false,
            };
            j.entrada(&r, &Mar, t);
        }
        let s = pedidos(&mut j);
        assert!(
            matches!(s[..], [Pedido::MoveInVehicle { .. }]),
            "{alvo:?} -> {s:?}"
        );
    }
    assert!(vistos >= 2, "{vistos}");
}

const PORTA: &str = r#"{"doors":{"7":{"gltf":"props/a.gltf","mesh":"a","position":[0,0,0],"rotation":[0,0,0],
    "basePos":[0,0,0],"baseRot":[0,0,0],"keyPos":[0,0,0],"keyRot":[0,16384,0],"scale":[1,1,1],"moveTime":1}}}"#;

/// Porta fechada com a caixa dada (metros, em volta da origem).
fn com_porta(min: Vec3, max: Vec3) -> Jogo {
    let mut j = pronto();
    j.carregar_portas(PORTA).unwrap();
    receber(
        &mut j,
        r#"{"op":"doorInfo","objId":50,"doorId":7,"closed":true}"#,
        0.1,
    );
    j.definir_caixa_da_porta(7, min, max);
    j
}

#[test]
fn porta_fechada_nao_tapa_a_camera() {
    let livre = {
        let mut j = pronto();
        correr(&mut j, 0.1, 1.0);
        j.camera().olho.distance(j.camera().alvo)
    };
    // A câmera olha para +Z: parede 1 m atrás do jogador, na linha dela.
    let mut j = com_porta(Vec3::new(-5.0, -1.0, -1.1), Vec3::new(5.0, 6.0, -0.9));
    correr(&mut j, 0.1, 1.0);
    let d = j.camera().olho.distance(j.camera().alvo);
    assert!((d - livre).abs() < 1e-3, "{d} {livre}");
}

#[test]
fn porta_fechada_nao_esconde_nome() {
    let mut j = com_porta(Vec3::new(-20.0, -1.0, 5.0), Vec3::new(20.0, 20.0, 5.2));
    npc(&mut j, 7, 0, -2500);
    correr(&mut j, 0.1, 1.5);
    assert!(!j.estado(7).nome_escondido);
}

#[test]
fn manche_contra_porta_nao_reenvia_sem_parar() {
    let mut j = com_porta(Vec3::new(0.3, 0.0, -5.0), Vec3::new(0.5, 3.0, 5.0));
    j.entrada(&ParaMotor::Direcional { x: 1.0, y: 0.0 }, &Plano, 0.1);
    correr(&mut j, 0.1, 3.0);
    let n = pedidos(&mut j)
        .iter()
        .filter(|p| matches!(p, Pedido::MoveTo { .. }))
        .count();
    // O cliente anterior manda uma perna cheia e só outra quando ela está acabando.
    assert!(n <= 2, "{n}");
}

fn voar(j: &mut Jogo, tipo: i32, t: f64) {
    let m = format!(
        r#"{{"op":"flyTo","id":1,"x":0,"y":0,"z":16,"tx":600,"ty":0,"tz":16,"flyType":{tipo}}}"#
    );
    receber(j, &m, t);
}

#[test]
fn morrer_no_meio_do_voo_nao_deixa_o_corpo_no_ar() {
    let mut j = pronto();
    j.definir_voo_do_fly_to(true);
    voar(&mut j, 0, 0.1);
    let t = correr(&mut j, 0.1, 0.43);
    assert!(j.seres()[0].pes.y > 0.5);
    receber(&mut j, r#"{"op":"die","id":1}"#, t);
    correr(&mut j, t, 1.0);
    let p = j.seres()[0].pes;
    assert!(p.y.abs() < 1e-3 && (p.x - 6.0).abs() < 1e-3, "{p}");
}

#[test]
fn depois_do_voo_o_meu_corpo_fica_no_chao() {
    for tipo in [0, 1, 3] {
        let mut j = pronto();
        j.definir_voo_do_fly_to(true);
        voar(&mut j, tipo, 0.1);
        correr(&mut j, 0.1, 2.0);
        let p = j.seres()[0].pes;
        assert!(p.y.abs() < 1e-3, "{tipo}: {p}");
    }
}
