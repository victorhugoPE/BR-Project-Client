#![allow(clippy::unwrap_used, clippy::panic)]
use crate::cena::{Cena, Corpo};
use crate::evento::Evento;
use crate::motor::Motor;
use glam::Vec3;
use serde_json::{Value, json};

const DONO: i32 = 1;
const ALVO: i32 = 2;
const LONGE: Vec3 = Vec3::new(6.0, 0.0, 0.0);

struct Dois;
impl Cena for Dois {
    fn corpo(&self, id: i32) -> Option<Corpo> {
        Some(Corpo {
            pes: if id == ALVO { LONGE } else { Vec3::ZERO },
            giro: 0.0,
            raio: 0.09,
            altura: 0.23,
            morto: false,
            npc: id == ALVO,
            arma: 0,
            escudo: false,
        })
    }
}

const CLASSES: [&str; 16] = [
    "s_u013_x",
    "s_u013_a",
    "m_u000_c",
    "m_u000_d",
    "m_u037_d",
    "m_u037_e",
    "m_u003_c",
    "m_u003_b",
    "m_u001_b",
    "m_u007_b",
    "m_u018_b",
    "s_u011_a",
    "ph_hate_ta",
    "m_u013_c",
    "s_u013_d",
    "e_u096_cubic",
];

fn motor(cubico: u8) -> Motor {
    let mut m = Motor::default();
    m.eu = DONO;
    let classes: serde_json::Map<String, Value> = CLASSES
        .iter()
        .map(|c| {
            let e = json!({"emitters": [{"type": "SpriteEmitter", "texture": "P.t", "lifetime": [30.0, 30.0],
                "maxParticles": 1, "particlesPerSecond": 100.0, "autoSpawning": false}]});
            ((*c).to_owned(), e)
        })
        .collect();
    m.tabelas
        .classes(&serde_json::to_vec(&classes).unwrap())
        .unwrap();
    m.tabelas.nativo = json!({"legacy": {
        "4049": {"explosion": [{"cls": "m_u000_d", "on": "projectile"}]},
        "4165": {"explosion": [{"cls": "m_u037_e", "on": "projectile"}]}
    }});
    m.cubicos(&Dois, DONO, &[cubico]);
    for _ in 0..100 {
        m.avancar(0.05, &Dois);
    }
    m.registro = Some(Vec::new());
    m
}

fn tiro(m: &mut Motor, id: u32) {
    let ev = Evento::Conjurar {
        conjurador: DONO,
        alvo: ALVO,
        id,
        nivel: 1,
        duracao: 2.0,
    };
    m.receber(&ev, &Dois);
}

fn passar(m: &mut Motor, segundos: f32) {
    for _ in 0..(segundos / 0.05).round() as u32 {
        m.avancar(0.05, &Dois);
    }
}

/// (nome, voando) de tudo o que entrou em cena.
fn entrou(m: &Motor) -> Vec<(&str, bool)> {
    m.registro
        .iter()
        .flatten()
        .map(|(n, _, v)| (n.as_str(), *v))
        .collect()
}

fn lugar(m: &Motor, nome: &str) -> Vec3 {
    let e = m.efeitos.iter().find(|e| e.nome == nome);
    e.unwrap_or_else(|| panic!("{nome} não está em cena")).pos
}

#[test]
fn o_cubico_pisca_e_o_projetil_sai_dele_e_estoura_no_alvo() {
    for (id, cubico, projetil, estouro) in [
        (4049, 1, "m_u000_c", "m_u000_d"),
        (4165, 7, "m_u037_d", "m_u037_e"),
    ] {
        let mut m = motor(cubico);
        let esfera = m.cubicos[0].cubicos[0].pos;
        tiro(&mut m, id);
        assert_eq!(entrou(&m), [("s_u013_x", false)]);
        assert!(lugar(&m, "s_u013_x").distance(esfera) < 0.05);
        passar(&mut m, 1.9);
        assert_eq!(entrou(&m).len(), 1, "antes da hora");
        passar(&mut m, 0.1);
        assert_eq!(entrou(&m)[1], (projetil, true));
        // Voa na reta do cúbico ao alvo, não na do dono (meia altura abaixo).
        let (voando, reta) = (
            lugar(&m, projetil) - esfera,
            LONGE + Vec3::Y * 0.23 - esfera,
        );
        assert!(voando.reject_from(reta).length() < 0.05, "{voando}");
        passar(&mut m, 2.0);
        assert_eq!(entrou(&m)[2..], [(estouro, false)]);
        assert!(lugar(&m, estouro).distance(LONGE) < 0.5);
    }
}

#[test]
fn os_demais_golpes_aparecem_no_alvo() {
    for (id, cubico, classe) in [
        (4051, 3, "m_u001_b"),
        (4052, 4, "m_u007_b"),
        (4164, 6, "m_u007_b"),
        (4053, 5, "m_u018_b"),
        (4054, 5, "m_u018_b"),
        (4055, 5, "m_u018_b"),
        (4166, 8, "s_u011_a"),
        (5115, 9, "ph_hate_ta"),
        (5116, 9, "m_u013_c"),
    ] {
        let mut m = motor(cubico);
        tiro(&mut m, id);
        passar(&mut m, 2.0);
        assert_eq!(
            entrou(&m),
            [("s_u013_x", false), (classe, false)],
            "magia {id}"
        );
        let onde = lugar(&m, classe);
        assert!((onde.x - LONGE.x).abs() < 0.2, "magia {id}: {onde}");
        assert!(m.casts.is_empty(), "o dono não conjura");
    }
}

#[test]
fn o_dreno_estoura_no_alvo_e_duas_bolas_voltam_ao_dono() {
    let mut m = motor(2);
    tiro(&mut m, 4050);
    passar(&mut m, 1.8);
    assert_eq!(
        entrou(&m)[1..],
        [("m_u003_c", false), ("m_u003_b", true), ("m_u003_b", true)]
    );
    let bolas: Vec<Vec3> = m
        .efeitos
        .iter()
        .filter(|e| e.nome == "m_u003_b")
        .map(|e| e.pos)
        .collect();
    assert!(bolas.iter().all(|p| p.distance(LONGE) < 0.5), "{bolas:?}");
    assert!(bolas[0].distance(bolas[1]) > 0.05, "uma em cima da outra");
    passar(&mut m, 0.3);
    for e in m.efeitos.iter().filter(|e| e.nome == "m_u003_b") {
        assert!(e.pos.x < LONGE.x - 0.1, "indo ao dono: {}", e.pos);
    }
}

#[test]
fn cubico_que_sumiu_nao_atira() {
    let mut m = motor(1);
    tiro(&mut m, 4049);
    m.cubicos(&Dois, DONO, &[]);
    passar(&mut m, 3.0);
    assert_eq!(entrou(&m), [("s_u013_x", false)]);
}

#[test]
fn voltar_para_a_aba_nao_solta_o_golpe_que_venceu() {
    let mut m = motor(4);
    tiro(&mut m, 4052);
    m.descartar_vencidos(10.0, &Dois);
    m.avancar(0.05, &Dois);
    assert!(!m.efeitos.iter().any(|e| e.nome == "m_u007_b"));
    // O que ainda não venceu sai na hora.
    tiro(&mut m, 4052);
    m.descartar_vencidos(1.0, &Dois);
    for _ in 0..20 {
        m.avancar(0.05, &Dois);
    }
    assert!(m.efeitos.iter().any(|e| e.nome == "m_u007_b"));
}
