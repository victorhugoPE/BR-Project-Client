//! Casos de cliente anterior `remote-movement.test.mjs`.
use super::*;
use crate::cenario::Cenario;
use rede::mensagem::Andar;

struct Plano;
impl Cenario for Plano {
    fn altura_desenhada(&self, _x: f64, _y: f64, _z: f64) -> Option<f64> {
        Some(0.0)
    }
}

fn piso() -> (Chao, Plano) {
    (Chao::default(), Plano)
}

fn npc(x: i32) -> Corpo {
    let mut c = Corpo::novo(7, Tipo::Npc, l2(x, 0, 0), 0.0);
    c.correndo = false;
    c.aplicar_marcha(&Marcha {
        run_speed: Some(320.0),
        walk_speed: Some(160.0),
        ..Marcha::default()
    });
    c.aproximacao = 1.0;
    c
}

fn correr(c: &mut Corpo, s: f64, dt: f64, peao: Option<(DVec3, bool)>) {
    let (chao, cena) = piso();
    let p = Piso {
        chao: &chao,
        cena: &cena,
    };
    let mut t = 0.0;
    while t < s - 1e-9 {
        c.passo(dt, t, peao, &p);
        t += dt;
    }
}

fn mandar(c: &mut Corpo, origem: i32, destino: i32) {
    let (chao, cena) = piso();
    let m = Andar {
        id: 7,
        tx: destino,
        ty: 0,
        tz: 0,
        x: Some(origem),
        y: Some(0),
        z: Some(0),
    };
    c.ordem_de_andar(
        &m,
        &Piso {
            chao: &chao,
            cena: &cena,
        },
    );
}

#[test]
fn validar_abaixo_de_2m_absorve_e_acima_salta() {
    let (chao, cena) = piso();
    let p = Piso {
        chao: &chao,
        cena: &cena,
    };
    let mut c = npc(0);
    c.destino = Some(l2(1000, 0, 0));
    c.conferir(l2(150, 0, 0), &p);
    assert_eq!(c.pos.x, 0.0);
    assert!(c.destino.is_some() && c.corr_resta > 0.0);
    let mut parado = npc(0);
    parado.conferir(l2(50, 0, 0), &p);
    assert!(parado.destino.is_some() && parado.pos.x == 0.0);
    let mut longe = npc(0);
    longe.conferir(l2(300, 0, 0), &p);
    assert!((longe.pos.x - 3.0).abs() < 1e-9 && longe.destino.is_none());
}

#[test]
fn correcao_faz_chegar_junto_com_o_servidor() {
    // 10 m a 1,6 m/s = 6,25 s; o ser está 1 m atrás da origem.
    let mut c = npc(-100);
    mandar(&mut c, 0, 1000);
    let mut t = 0.0;
    while c.destino.is_some() && t < 20.0 {
        correr(&mut c, 0.1, 0.1, None);
        t += 0.1;
    }
    assert!((t - 6.25_f64).abs() <= 0.3, "{t}");
    assert!((c.pos.x - 10.0).abs() < 0.05);
}

#[test]
fn origem_so_corrige_acima_de_2m() {
    let mut c = npc(0);
    mandar(&mut c, 150, 1000);
    assert_eq!(c.pos.x, 0.0);
    mandar(&mut c, 500, 1000);
    assert!((c.pos.x - 5.0).abs() < 1e-9);
}

#[test]
fn sem_parada_entre_trechos_encadeados() {
    let mut c = npc(0);
    mandar(&mut c, 0, 100);
    correr(&mut c, 0.6, 0.05, None);
    while c.destino.is_some() {
        correr(&mut c, 0.05, 0.05, None);
    }
    assert_eq!(c.gesto, Gesto::Andando);
    mandar(&mut c, 100, 200);
    correr(&mut c, 0.05, 0.05, None);
    assert_eq!(c.gesto, Gesto::Andando);
    c.destino = None;
    c.folga_parado = 0.1;
    correr(&mut c, 0.2, 0.1, None);
    assert_eq!(c.gesto, Gesto::Parado);
}

#[test]
fn perseguicao_segue_o_peao_e_continua_armada() {
    for tipo in [Tipo::Npc, Tipo::Jogador] {
        let mut c = npc(-300);
        c.tipo = tipo;
        c.perseguindo = Some(9);
        let mut alvo = DVec3::ZERO;
        for _ in 0..80 {
            alvo.x += 0.1;
            correr(&mut c, 0.1, 0.1, Some((alvo, false)));
        }
        let folga = planar(c.pos, alvo);
        assert!(folga <= 1.15, "{tipo:?} {folga}");
        assert_eq!(c.perseguindo, Some(9));
        assert!(c.pos.x > 0.0);
    }
}

#[test]
fn vira_na_taxa_original_sem_saltar() {
    for tipo in [Tipo::Npc, Tipo::Eu] {
        let mut c = npc(0);
        c.tipo = tipo;
        c.giro_desejado = Some(1.0);
        correr(&mut c, 0.1, 0.1, None);
        assert!((c.giro - GIRO_POR_S * 0.1).abs() < 1e-9);
    }
}

/// `GetCurSpeed`: 0,4 s andando e depois correndo; a parada é seca, no ponto.
#[test]
fn arranca_andando_corre_e_para_no_ponto() {
    for tipo in [Tipo::Eu, Tipo::Jogador] {
        let mut c = Corpo::novo(1, tipo, DVec3::ZERO, 0.0);
        c.andar_para(DVec3::new(3.0, 0.0, 0.0), tipo == Tipo::Eu, false);
        correr(&mut c, 0.39, 0.01, None);
        assert_eq!(c.gesto, Gesto::Andando);
        assert!((c.pos.x - 0.39 * 0.8).abs() < 0.01, "{}", c.pos.x);
        correr(&mut c, 0.1, 0.01, None);
        assert_eq!(c.gesto, Gesto::Correndo);
        correr(&mut c, 3.0, 0.01, None);
        assert_eq!((c.pos.x, c.velocidade_atual()), (3.0, 0.0));
        assert_eq!(c.gesto, Gesto::Parado);
    }
}

/// O servidor manda o caminho aos pedaços: na emenda o passo não para nem recomeça andando.
#[test]
fn na_emenda_de_dois_trechos_segue_correndo() {
    let mut c = Corpo::novo(1, Tipo::Jogador, DVec3::ZERO, 0.0);
    c.andar_para(DVec3::new(1.0, 0.0, 0.0), false, false);
    while c.destino.is_some() {
        correr(&mut c, 0.01, 0.01, None);
    }
    correr(&mut c, 0.03, 0.01, None);
    assert_eq!(c.gesto, Gesto::Correndo);
    c.andar_para(DVec3::new(2.0, 0.0, 0.0), false, false);
    correr(&mut c, 0.02, 0.01, None);
    assert_eq!(c.gesto, Gesto::Correndo);
    assert!((c.velocidade_atual() - 1.15).abs() < 1e-9);
}

#[test]
fn parar_remoto_so_salta_acima_de_2m() {
    let (chao, cena) = piso();
    let p = Piso {
        chao: &chao,
        cena: &cena,
    };
    let mut perto = npc(0);
    perto.destino = Some(l2(1000, 0, 0));
    perto.parar_remoto(Some(l2(100, 0, 0)), &p);
    assert!(perto.destino.is_none() && perto.pos.x == 0.0);
    assert!(perto.deslize.is_some(), "1 m vira deslize");
    correr(&mut perto, 0.3, 0.1, None);
    assert!((perto.pos.x - 1.0).abs() < 1e-6);
    let mut longe = npc(0);
    longe.parar_remoto(Some(l2(500, 0, 0)), &p);
    assert!((longe.pos.x - 5.0).abs() < 1e-9);
}

#[test]
fn rumo_vai_e_volta() {
    for r in [0, 1, 16384, 32768, 65535] {
        assert_eq!(rumo_do_giro(giro_do_rumo(r)), r);
    }
}

/// Chão que sobe 30 % para +X.
struct Rampa;

impl Cenario for Rampa {
    fn altura_desenhada(&self, x: f64, _y: f64, _z: f64) -> Option<f64> {
        Some(x * 0.3)
    }
}

#[test]
fn conta_da_inclinacao_fica_guardada() {
    let chao = Chao::default();
    let p = Piso {
        chao: &chao,
        cena: &Rampa,
    };
    // Olhando para +X: subindo de frente, nariz para cima e sem rolar.
    let mut c = Corpo::novo(1, Tipo::Eu, DVec3::ZERO, std::f64::consts::FRAC_PI_2);
    for _ in 0..60 {
        c.inclinar_no_declive(0.1, &p);
    }
    assert!((c.inclinacao.0 - 0.3_f64.atan()).abs() < 0.02 && c.inclinacao.1.abs() < 1e-9);
}
