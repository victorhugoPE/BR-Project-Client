#![allow(dead_code)]
//! Chão plano desenhado em y = 0 e atalhos para falar com o `Jogo`.
use contratos::pagina::{FasePonteiro, ParaMotor};
use glam::Vec3;
use rede::interpretar;
use regras::{Cenario, Jogo, Toque};

pub struct Plano;

impl Cenario for Plano {
    fn altura_desenhada(&self, _x: f64, _y: f64, _z: f64) -> Option<f64> {
        Some(0.0)
    }

    fn tracar(&self, o: Vec3, d: Vec3, alcance: f32) -> Option<Toque> {
        let t = -o.y / d.y;
        (d.y < 0.0 && t >= 0.0 && t <= alcance).then(|| Toque {
            distancia: t,
            ponto: o + d * t,
            normal: Some(Vec3::Y),
        })
    }
}

pub fn receber(j: &mut Jogo, texto: &str, agora: f64) {
    j.receber_recebida(&interpretar(texto), agora);
}

pub fn entrar(j: &mut Jogo) {
    receber(
        j,
        r#"{"op":"enterWorld","char":{"id":1,"name":"Eu","x":0,"y":0,"z":16,"heading":0}}"#,
        0.0,
    );
}

pub fn npc(j: &mut Jogo, id: i32, x: i32, y: i32) {
    let t = format!(
        r#"{{"op":"addNpc","id":{id},"npcId":20001,"isAttackable":1,"x":{x},"y":{y},"z":0,"runSpeed":120,"walkSpeed":40,"speedMul":1,"running":true,"collisionRadius":12,"collisionHeight":26,"pAtkSpd":272}}"#
    );
    receber(j, &t, 0.0);
}

pub fn correr(j: &mut Jogo, de: f64, segundos: f64) -> f64 {
    let dt = 1.0 / 60.0;
    let mut t = de;
    while t < de + segundos {
        t += dt;
        j.passo(dt as f32, t, &Plano);
    }
    t
}

pub fn tocar(j: &mut Jogo, x: f32, y: f32, t: f64) {
    for fase in [FasePonteiro::Baixou, FasePonteiro::Soltou] {
        let r = ParaMotor::Ponteiro {
            fase,
            id: 1,
            x,
            y,
            botao: 0,
            toque: false,
        };
        j.entrada(&r, &Plano, t);
    }
}
