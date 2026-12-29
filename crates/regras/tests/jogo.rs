#![allow(clippy::unwrap_used, clippy::panic)]
mod comum;

use comum::*;
use contratos::cena::{Gesto, Tipo};
use contratos::pagina::ParaMotor;
use glam::Vec2;
use rede::Pedido;
use regras::Jogo;
use regras::toque::projetar;

fn tela(j: &mut Jogo) {
    j.entrada(
        &ParaMotor::Tamanho {
            largura: 915,
            altura: 412,
        },
        &Plano,
        0.0,
    );
}

fn ser(j: &Jogo, id: i32) -> contratos::cena::Ser {
    *j.seres().iter().find(|s| s.id == id).unwrap()
}

#[test]
fn entra_e_desenha() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 300, 0);
    correr(&mut j, 0.0, 0.1);
    assert_eq!(ser(&j, 1).tipo, Tipo::Eu);
    assert_eq!(ser(&j, 2).tipo, Tipo::Npc);
    assert!((ser(&j, 2).pes.x - 3.0).abs() < 1e-4);
    assert_eq!(j.mapa(), "20_18");
    let c = j.camera();
    assert!(c.olho.y > c.alvo.y && c.olho.distance(c.alvo) > 1.9);
}

#[test]
fn clique_no_chao_pede_o_caminho_e_o_eco_faz_andar() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    tela(&mut j);
    let t = correr(&mut j, 0.0, 0.1);
    tocar(&mut j, 457.0, 300.0, t);
    let pedido = j.saidas().next().unwrap();
    let Pedido::MoveTo {
        x, y, z, ox, oy, ..
    } = pedido
    else {
        panic!("{pedido:?}")
    };
    assert_eq!((ox, oy, z), (0, 0, 0));
    assert!(j.destino_clicado().is_some());
    let eco = format!(r#"{{"op":"move","id":1,"tx":{x},"ty":{y},"tz":16,"x":0,"y":0,"z":16}}"#);
    receber(&mut j, &eco, t);
    let t = correr(&mut j, t, 0.2);
    assert_eq!(ser(&j, 1).gesto, Gesto::Andando, "arranca andando");
    let t = correr(&mut j, t, 0.3);
    assert_eq!(ser(&j, 1).gesto, Gesto::Correndo);
    correr(&mut j, t, 8.0);
    let eu = j.eu().unwrap();
    assert!((eu.x - x).abs() <= 1 && (eu.y - y).abs() <= 1, "{eu:?}");
    assert_eq!(ser(&j, 1).gesto, Gesto::Parado);
    assert!(j.destino_clicado().is_none());
    let avisos: Vec<_> = j
        .saidas()
        .filter(|p| matches!(p, Pedido::ValidatePosition { .. }))
        .collect();
    assert!(!avisos.is_empty(), "avisa ao parar e a cada 1,2 s");
}

#[test]
fn manche_manda_pernas_e_para_ao_soltar() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    j.entrada(&ParaMotor::Direcional { x: 0.0, y: -1.0 }, &Plano, 0.0);
    let t = correr(&mut j, 0.0, 0.05);
    let Some(Pedido::MoveTo { y, .. }) = j.saidas().next() else {
        panic!()
    };
    // A câmera nasce olhando para +Z da cena, que é -Y do L2.
    assert!((-321..=-319).contains(&y), "{y}");
    j.entrada(&ParaMotor::Direcional { x: 0.0, y: 0.0 }, &Plano, t);
    correr(&mut j, t, 0.02);
    assert!(matches!(
        j.saidas().next(),
        Some(Pedido::MoveTo { x: 0, y: 0, .. })
    ));
}

#[test]
fn primeiro_toque_seleciona_o_segundo_ataca() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    tela(&mut j);
    npc(&mut j, 2, 0, -300);
    let t = correr(&mut j, 0.0, 0.1);
    let meio = ser(&j, 2).pes + glam::Vec3::Y * 0.26;
    let p = projetar(&j.camera(), Vec2::new(915.0, 412.0), meio).unwrap();
    tocar(&mut j, p.x, p.y, t);
    assert_eq!(j.saidas().next(), Some(Pedido::Target { id: 2 }));
    assert_eq!(j.tocou(), Some(Some(2)));
    tocar(&mut j, p.x, p.y, t);
    assert_eq!(j.saidas().next(), Some(Pedido::Attack { id: 2 }));
}

#[test]
fn golpe_morte_e_retorno() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 40, 0);
    receber(&mut j, r#"{"op":"autoAttack","id":2,"on":true}"#, 0.0);
    receber(
        &mut j,
        r#"{"op":"attack","id":2,"targetId":1,"damage":5,"hitDelay":600,"attackType":"NONE","x":40,"y":0,"z":0}"#,
        0.0,
    );
    let t = correr(&mut j, 0.0, 0.3);
    assert_eq!(ser(&j, 2).gesto, Gesto::Atacando);
    assert!((ser(&j, 2).tempo_gesto - 0.3).abs() < 0.05);
    assert!(j.golpe(2).is_some());
    let t = correr(&mut j, t, 1.2);
    assert_eq!(ser(&j, 2).gesto, Gesto::ParadoEmCombate);
    receber(&mut j, r#"{"op":"die","id":2}"#, t);
    let t = correr(&mut j, t, 0.1);
    assert_eq!(ser(&j, 2).gesto, Gesto::Morto);
    receber(&mut j, r#"{"op":"revive","id":2}"#, t);
    correr(&mut j, t, 0.1);
    assert_ne!(ser(&j, 2).gesto, Gesto::Morto);
}

#[test]
fn andar_ate_o_peao_para_no_alcance() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 600, 0);
    receber(
        &mut j,
        r#"{"op":"moveToPawn","id":1,"targetId":2,"distance":100,"x":0,"y":0,"z":16}"#,
        0.0,
    );
    correr(&mut j, 0.0, 8.0);
    // Como no cliente anterior, o atrito ainda desliza uns 12 depois do ponto de parada (99).
    assert!((495..=515).contains(&j.eu().unwrap().x), "{:?}", j.eu());
}

#[test]
fn ordem_antes_do_npc_vale_quando_ele_nasce() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    receber(
        &mut j,
        r#"{"op":"move","id":2,"tx":1000,"ty":0,"tz":0,"x":0,"y":0,"z":0}"#,
        0.0,
    );
    npc(&mut j, 2, 500, 0);
    correr(&mut j, 0.0, 0.5);
    assert!(ser(&j, 2).pes.x > 5.3);
}

#[test]
fn salto_do_servidor_e_teleporte() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    receber(
        &mut j,
        r#"{"op":"validate","id":1,"x":150,"y":0,"z":16}"#,
        0.0,
    );
    assert_eq!(j.eu().unwrap().x, 0);
    receber(
        &mut j,
        r#"{"op":"validate","id":1,"x":250,"y":0,"z":16}"#,
        0.0,
    );
    assert_eq!(j.eu().unwrap().x, 250);
    receber(
        &mut j,
        r#"{"op":"teleport","id":1,"x":82000,"y":148000,"z":-3448}"#,
        0.0,
    );
    let eu = j.eu().unwrap();
    assert_eq!((eu.x, eu.y), (82000, 148000));
    assert_eq!(j.mapa(), "22_22");
}

#[test]
fn proximo_alvo_anda_pela_distancia_e_remover_limpa() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 200, 0);
    npc(&mut j, 3, 400, 0);
    npc(&mut j, 4, 2000, 0);
    let mut ordem = vec![];
    for _ in 0..3 {
        j.proximo_alvo();
        ordem.push(j.alvo().unwrap());
    }
    assert_eq!(ordem, [2, 3, 2]);
    receber(&mut j, r#"{"op":"remove","id":2}"#, 0.0);
    assert_eq!(j.alvo(), None);
    correr(&mut j, 0.0, 0.1);
    assert_eq!(j.seres().len(), 3);
}

struct Coberto;
impl regras::Cenario for Coberto {}

#[test]
fn atras_da_parede_some_so_com_a_cena_concordando() {
    // Parede na coluna 40 (L2 x = 640..656), monstro a 800 e jogador em 8.
    let mut bin = vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0];
    for bx in 0..8 {
        for _ in 0..8 {
            bin.extend([1_u8]);
            for x in 0..8 {
                for _ in 0..8 {
                    let nswe: u16 = if bx * 8 + x == 40 { 14 } else { 15 };
                    bin.extend_from_slice(&nswe.to_le_bytes());
                }
            }
        }
    }
    let meta = regras::geodata::Meta {
        cells: 64,
        blocks: 8,
        ..Default::default()
    };
    let mut j = Jogo::novo();
    j.colocar_geodata(regras::geodata::Geodata::nova(meta, bin).unwrap());
    entrar(&mut j);
    npc(&mut j, 2, 800, 8);
    let mut t = 0.0;
    for _ in 0..120 {
        t += 0.02;
        j.passo(0.02, t, &Coberto);
    }
    assert!(ser(&j, 2).escondido);
    j.entrada(&ParaMotor::Alvo { id: Some(2) }, &Coberto, t);
    j.passo(0.02, t + 0.02, &Coberto);
    assert!(!ser(&j, 2).escondido, "o alvo nunca some");
}

/// Opção "Field of view" (cliente anterior `windows-extra.js`): ângulo vertical em graus; o padrão da janela é 65.
#[test]
fn opcao_de_campo_de_visao_muda_a_camera() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    tela(&mut j);
    let opcao = |valor: serde_json::Value| ParaMotor::Opcao {
        chave: "fov".into(),
        valor,
    };
    let graus = |j: &mut Jogo, agora: f64| {
        j.passo(0.016, agora, &Plano);
        j.camera().abertura.to_degrees()
    };
    j.entrada(&opcao(65.into()), &Plano, 0.1);
    assert!((graus(&mut j, 0.2) - 65.0).abs() < 1e-3);
    tela(&mut j);
    assert!(
        (graus(&mut j, 0.3) - 65.0).abs() < 1e-3,
        "o tamanho da tela não desfaz"
    );
    j.entrada(&opcao("lixo".into()), &Plano, 0.4);
    assert!((graus(&mut j, 0.5) - 65.0).abs() < 1e-3);
}

/// Como no cliente anterior: ao entrar em Elven a câmera sai girada -66,8 graus pelo acompanhamento.
#[test]
fn camera_entra_girada_como_no_referencia() {
    let mut j = regras::Jogo::novo();
    j.receber_recebida(
        &rede::interpretar(
            r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":46588,"y":60503,"z":-3540}}"#,
        ),
        0.0,
    );
    j.passo(0.016, 0.1, &regras::SemCena);
    let graus = j.giro_camera().to_degrees();
    assert!((graus + 66.8).abs() < 0.3, "{graus}");
}

/// Ângulo de `de` até `para` como os dois aparecem na tela.
fn rumo_na_tela(j: &Jogo, de: i32, para: i32) -> f32 {
    let d = ser(j, para).pes - ser(j, de).pes;
    d.x.atan2(d.z)
}

fn desvio_de_rumo(j: &Jogo, de: i32, para: i32) -> f32 {
    let d = ser(j, de).giro - rumo_na_tela(j, de, para);
    d.sin().atan2(d.cos()).abs()
}

#[test]
fn o_monstro_acompanha_o_alvo_durante_o_golpe_e_a_magia() {
    for acao in [
        r#"{"op":"attack","id":2,"targetId":3,"damage":1,"hitDelay":1000}"#,
        r#"{"op":"skillCast","casterId":2,"targetId":3,"skillId":4100,"level":1,"hitTime":3000}"#,
    ] {
        for (atordoado, vira) in [(false, true), (true, false)] {
            let mut j = Jogo::novo();
            entrar(&mut j);
            npc(&mut j, 2, 300, 0);
            receber(
                &mut j,
                r#"{"op":"addPlayer","id":3,"name":"b","x":300,"y":200,"z":0}"#,
                0.0,
            );
            let t = correr(&mut j, 0.0, 0.1);
            receber(&mut j, acao, t);
            let t = correr(&mut j, t, 0.4);
            assert!(desvio_de_rumo(&j, 2, 3) < 0.05, "{acao}");
            if atordoado {
                receber(
                    &mut j,
                    r#"{"op":"addNpc","id":2,"npcId":20001,"x":300,"y":0,"z":0,"abnormal":64}"#,
                    t,
                );
            }
            let antes = ser(&j, 2).giro;
            receber(&mut j, r#"{"op":"teleport","id":3,"x":500,"y":0,"z":0}"#, t);
            let t2 = correr(&mut j, t, 1.0 / 60.0);
            assert!(
                (ser(&j, 2).giro - antes).abs() < 0.2,
                "giro suave, sem salto"
            );
            correr(&mut j, t2, 0.3);
            if vira {
                assert!(desvio_de_rumo(&j, 2, 3) < 0.05, "{acao}");
            } else {
                assert!((ser(&j, 2).giro - antes).abs() < 1e-3, "atordoado: {acao}");
            }
        }
    }
}

/// Magia em si mesmo não vira o monstro para o alvo antigo.
#[test]
fn a_magia_em_si_mesmo_nao_vira_o_monstro() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 300, 0);
    receber(
        &mut j,
        r#"{"op":"addPlayer","id":3,"name":"b","x":300,"y":200,"z":0}"#,
        0.0,
    );
    let t = correr(&mut j, 0.0, 0.1);
    receber(
        &mut j,
        r#"{"op":"attack","id":2,"targetId":3,"damage":1,"hitDelay":300}"#,
        t,
    );
    let t = correr(&mut j, t, 1.0);
    let antes = ser(&j, 2).giro;
    receber(&mut j, r#"{"op":"teleport","id":3,"x":500,"y":0,"z":0}"#, t);
    receber(
        &mut j,
        r#"{"op":"skillCast","casterId":2,"targetId":2,"skillId":4100,"level":1,"hitTime":3000}"#,
        t,
    );
    correr(&mut j, t, 0.5);
    assert!((ser(&j, 2).giro - antes).abs() < 1e-3);
}
