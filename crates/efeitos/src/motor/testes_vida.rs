//! Quando um efeito começa, repete e acaba.
use super::*;
use crate::voo::Voo;
use std::cell::Cell;

/// Um só corpo para qualquer id; só existe o osso dito em `osso`.
struct Palco {
    morto: bool,
    npc: bool,
    ritmo: f32,
    osso: &'static str,
    pes: Cell<f32>,
}

impl Palco {
    fn novo() -> Self {
        Self {
            morto: false,
            npc: true,
            ritmo: 1.0,
            osso: "",
            pes: Cell::new(0.0),
        }
    }
}

impl Cena for Palco {
    fn corpo(&self, _: i32) -> Option<Corpo> {
        Some(Corpo {
            pes: Vec3::X * self.pes.get(),
            giro: 0.0,
            raio: 0.09,
            altura: 0.23,
            morto: self.morto,
            npc: self.npc,
            arma: 0,
            escudo: false,
        })
    }

    fn osso(&self, _: i32, nome: &str) -> Option<(Vec3, Quat)> {
        (nome == self.osso).then_some((Vec3::Y * 2.0, Quat::IDENTITY))
    }

    fn ritmo_de_conjuracao(&self, _: i32) -> f32 {
        self.ritmo
    }
}

/// Magias sem objeto visual, com o plano do cliente original. Cada classe não tem emissores.
fn motor() -> Motor {
    let mut m = Motor::default();
    m.registro = Some(Vec::new());
    m.tabelas
        .classes(
            br#"{"a_u002_a":{"emitters":[]},"e_u091_aura":{"emitters":[]},
            "meio":{"emitters":[]},"uniao":{"emitters":[]}}"#,
        )
        .unwrap();
    m.tabelas
        .magias(
            br#"{"format":"l2-interlude-skill-vfx-v2","fx":[],"fxn":[],"fxp":[],"tex":[],"msh":[],
            "objects":{},"bindings":{"426":{"levels":[1],"path":"none"},
            "427":{"levels":[1],"path":"none"},"1419":{"levels":[1],"path":"none"},
            "1":{"levels":[1],"path":"none"}}}"#,
        )
        .unwrap();
    m.tabelas
        .nativas(
            br#"{"legacy":{"426":{"channel":[{"cls":"meio","on":"caster"}]},
            "427":{"channel":[{"cls":"meio","on":"caster"}]},
            "1419":{"union":[{"cls":"uniao","on":"target"}]},
            "1":{"init":[]}},"transient":{}}"#,
            br#"{"shots":{}}"#,
            br#"{"426":{"levels":[1],"style":3},"427":{"levels":[1],"style":13},
            "1419":{"levels":[1],"style":12},"1":{"levels":[1],"style":2}}"#,
        )
        .unwrap();
    m
}

fn nascidos(m: &Motor, nome: &str) -> usize {
    m.registro.iter().flatten().filter(|r| r.0 == nome).count()
}

fn conjurar(m: &mut Motor, cena: &Palco, quem: i32, id: u32, duracao: f32) {
    let ev = Evento::Conjurar {
        conjurador: quem,
        alvo: 2,
        id,
        nivel: 1,
        duracao,
    };
    m.receber(&ev, cena);
}

#[test]
fn faiscas_de_atordoado_somem_quando_o_estado_acaba() {
    let (mut m, cena) = (motor(), Palco::novo());
    m.estado(1, 0x40, false);
    m.avancar(0.1, &cena);
    assert_eq!(m.efeitos.len(), 1);
    m.estado(1, 0, false);
    assert!(m.efeitos.is_empty(), "ficou o que já tinha nascido");
}

#[test]
fn brilho_na_arma_usa_o_osso_do_monstro_so_em_monstro() {
    let lugar = || Lugar::Osso {
        ator: 1,
        nome: "Weapon_R_Bone".to_owned(),
        giro: 0.0,
    };
    let mut cena = Palco {
        osso: "Sword Bone",
        ..Palco::novo()
    };
    let mut e = Efeito::novo("x".to_owned(), &[], 0, lugar());
    assert!(e.colocar(&cena, 0.0));
    assert_eq!(e.pos, Vec3::Y * 2.0);
    cena.npc = false;
    assert!(!e.colocar(&cena, 0.0), "jogador só tem o osso exato");
    cena.npc = true;
    cena.osso = "Shield Bone";
    assert!(!e.colocar(&cena, 0.0), "escudo não é a mão direita");
}

#[test]
fn aura_de_heroi_segue_no_morto_sem_renascer_a_cada_quadro() {
    let mut m = motor();
    let cena = Palco {
        morto: true,
        ..Palco::novo()
    };
    m.estado(1, 0, true);
    for _ in 0..5 {
        m.avancar(0.1, &cena);
    }
    assert_eq!(nascidos(&m, "e_u091_aura"), 1);
    assert_eq!(m.efeitos.len(), 1);
    cena.pes.set(3.0);
    m.avancar(0.1, &cena);
    assert!((m.efeitos[0].pos.x - 3.0).abs() < 1e-5);
}

#[test]
fn meio_da_magia_segue_a_velocidade_de_quem_conjura() {
    let cena = Palco {
        ritmo: 2.0,
        ..Palco::novo()
    };
    // Com o dobro da velocidade o meio cai em 1,43 s; o estilo 13 fica em 2,87 s.
    for (id, esperados) in [(426, 1), (427, 0)] {
        let mut m = motor();
        conjurar(&mut m, &cena, 1, id, 10.0);
        m.avancar(1.5, &cena);
        assert_eq!(nascidos(&m, "meio"), esperados, "magia {id}");
    }
}

#[test]
fn magia_de_chao_repete_o_efeito_a_cada_pulso_sem_acumular() {
    let (mut m, cena) = (motor(), Palco::novo());
    conjurar(&mut m, &cena, 1, 1419, 15.0);
    let pulso = Evento::Lancar {
        conjurador: 1,
        alvo: 2,
        id: 1419,
    };
    m.receber(&pulso, &cena);
    m.receber(&pulso, &cena);
    assert_eq!(nascidos(&m, "uniao"), 2);
    assert_eq!(m.efeitos.iter().filter(|e| e.nome == "uniao").count(), 1);
}

#[test]
fn voltar_para_a_aba_descarta_o_vencido_e_guarda_o_que_nao_venceu() {
    let (mut m, cena) = (motor(), Palco::novo());
    conjurar(&mut m, &cena, 1, 1, 2.0);
    conjurar(&mut m, &cena, 3, 1, 60.0);
    m.receber(
        &Evento::Golpe(Golpe {
            atacante: 4,
            alvo: 2,
            dano: 10,
            atraso: 1.0,
            errou: false,
            critico: false,
            soulshot: false,
            grau: 0,
            escudo: false,
        }),
        &cena,
    );
    let voo = Voo::novo(Vec3::ZERO, 2, Vec3::X * 5.0, None, None, 0.5);
    let mut tiro = Efeito::novo("tiro".to_owned(), &[], 0, Lugar::Voo(voo));
    tiro.lancamento = Some(99);
    m.por(tiro);
    m.estado(1, 0x40, false);

    m.descartar_vencidos(10.0, &cena);
    m.avancar(0.0, &cena);

    assert!(!m.marcos.iter().any(|k| matches!(k, Marco::Tiro { .. })));
    assert!(m.numeros.vivos.is_empty() && m.pendentes.is_empty());
    assert!(!m.efeitos.iter().any(|e| e.nome == "tiro"));
    assert_eq!(nascidos(&m, "a_u002_a"), 1, "o estado continua");

    // A magia longa ainda sai na hora certa, e a nova também.
    conjurar(&mut m, &cena, 1, 1, 2.0);
    m.avancar(2.0, &cena);
    let tiros = |m: &Motor| {
        m.marcos
            .iter()
            .filter_map(|k| match k {
                Marco::Tiro { conjurador, .. } => Some(*conjurador),
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(tiros(&m), [1]);
    m.avancar(48.0, &cena);
    assert_eq!(tiros(&m), [1, 3]);
}
