//! Estados do mundo que as mensagens ligam: montaria, efeitos, lojas, emotes, itens,
//! portas, habilidades, cursor, nomes, declive e tremor.
#![allow(clippy::unwrap_used, clippy::panic)]
mod comum;

use comum::*;
use contratos::pagina::ParaMotor;
use glam::Vec3;
use rede::Pedido;
use regras::{Anormal, Cenario, Cursor, Jogo, Pose, TipoAlvo, TipoLoja, Toque, WYVERN};

fn outro(j: &mut Jogo, id: i32, extra: &str) {
    let t = format!(r#"{{"op":"addPlayer","id":{id},"name":"p{id}","x":200,"y":0,"z":0{extra}}}"#);
    receber(j, &t, 0.0);
}

fn pronto() -> Jogo {
    let mut j = Jogo::novo();
    entrar(&mut j);
    let tela = ParaMotor::Tamanho {
        largura: 915,
        altura: 412,
    };
    j.entrada(&tela, &Plano, 0.0);
    correr(&mut j, 0.0, 0.1);
    j.saidas().for_each(drop);
    j
}

fn pedidos(j: &mut Jogo) -> Vec<Pedido> {
    j.saidas()
        .filter(|p| !matches!(p, Pedido::ValidatePosition { .. }))
        .collect()
}

fn tecla(j: &mut Jogo, codigo: &str, apertada: bool) {
    let r = ParaMotor::Tecla {
        codigo: codigo.into(),
        apertada,
    };
    j.entrada(&r, &Plano, 0.1);
}

#[test]
fn montaria_efeitos_loja_e_pesca_vem_no_add_player_e_mudam() {
    let mut j = pronto();
    outro(
        &mut j,
        5,
        r#","mountType":2,"mountNpcId":12621,"abnormal":1088,"store":3,"fishing":{"x":1,"y":2,"z":3}"#,
    );
    let e = j.estado(5);
    assert_eq!(e.montaria, Some((WYVERN, 12621)));
    assert!(e.voando && e.anormal.tem(Anormal::ATORDOADO) && e.anormal.congelado());
    assert_eq!(j.placa(5).unwrap().tipo, TipoLoja::Compra);
    assert!(matches!(e.pose, Pose::Pescando(_)));
    receber(&mut j, r#"{"op":"fishingEnd","id":5}"#, 0.2);
    receber(&mut j, r#"{"op":"ride","id":5,"riding":false}"#, 0.2);
    receber(
        &mut j,
        r#"{"op":"playerStore","id":5,"type":"sell","title":"oi"}"#,
        0.2,
    );
    assert_eq!(j.estado(5).pose, Pose::Normal);
    assert_eq!(j.estado(5).montaria, None);
    assert_eq!(j.placa(5).unwrap().titulo, "oi");
    outro(&mut j, 5, r#","store":0,"abnormal":0"#);
    assert!(j.placa(5).is_none());
    assert_eq!(j.estado(5).anormal, Anormal(0));
}

#[test]
fn emote_acaba_ao_andar_e_fingir_de_morto_vai_e_volta() {
    let mut j = pronto();
    outro(&mut j, 5, "");
    receber(&mut j, r#"{"op":"socialAction","id":5,"actionId":6}"#, 0.1);
    let t = correr(&mut j, 0.1, 0.5);
    assert!(matches!(j.estado(5).pose, Pose::Social(6, s) if s > 0.4));
    receber(&mut j, r#"{"op":"move","id":5,"tx":900,"ty":0,"tz":0}"#, t);
    let t = correr(&mut j, t, 0.1);
    assert_eq!(j.estado(5).pose, Pose::Normal);
    receber(&mut j, r#"{"op":"changeWait","id":5,"waitType":2}"#, t);
    assert_eq!(j.estado(5).pose, Pose::FingindoMorte);
    receber(&mut j, r#"{"op":"changeWait","id":5,"waitType":3}"#, t);
    assert_eq!(j.estado(5).pose, Pose::Normal);
}

/// Para o servidor, quem finge também está `alikeDead`; sentado (`waitType` 0) só o fingidor.
#[test]
fn fingir_de_morto_nao_e_morrer() {
    let mut j = pronto();
    outro(&mut j, 5, r#","dead":true,"waitType":0"#);
    assert_eq!(j.estado(5).pose, Pose::FingindoMorte);
    assert!(!j.corpo(5).unwrap().morto && !j.corpo(5).unwrap().sentado);
    outro(&mut j, 6, "");
    receber(&mut j, r#"{"op":"changeWait","id":6,"waitType":2}"#, 0.2);
    outro(&mut j, 6, r#","dead":true,"waitType":1"#);
    assert_eq!(j.estado(6).pose, Pose::FingindoMorte);
    assert!(!j.corpo(6).unwrap().morto);
    receber(&mut j, r#"{"op":"die","id":6}"#, 0.3);
    outro(&mut j, 6, r#","dead":true,"waitType":1"#);
    assert_eq!(j.estado(6).pose, Pose::Normal);
    assert!(j.corpo(6).unwrap().morto);
    outro(&mut j, 7, r#","dead":true,"waitType":1"#);
    assert!(j.corpo(7).unwrap().morto);
}

#[test]
fn item_arremessado_voa_e_e_pego() {
    let mut j = pronto();
    npc(&mut j, 7, 400, 0);
    receber(
        &mut j,
        r#"{"op":"addDrop","id":90,"itemId":57,"count":10,"x":300,"y":100,"z":0,"dropperId":7,"thrown":true}"#,
        0.1,
    );
    let saiu = j.quedas()[0].pos;
    assert!(saiu.y > 0.2);
    let t = correr(&mut j, 0.1, 2.0);
    let fim = j.quedas()[0].pos;
    assert!((fim - Vec3::new(3.0, 0.0, -1.0)).length() < 1e-3, "{fim}");
    receber(&mut j, r#"{"op":"getItem","id":1,"itemObjId":90}"#, t);
    let t = correr(&mut j, t, 0.5);
    assert!(matches!(j.estado(1).pose, Pose::Pegando(_)));
    let l = j.eu().unwrap();
    assert!(l.rumo > 100, "virou para o item: {}", l.rumo);
    correr(&mut j, t, 1.0);
    assert_eq!(j.estado(1).pose, Pose::Normal);
}

#[test]
fn wyvern_voa_na_altura_do_servidor() {
    let mut j = pronto();
    receber(
        &mut j,
        r#"{"op":"ride","id":1,"riding":true,"mountType":2,"npcId":12621}"#,
        0.1,
    );
    receber(
        &mut j,
        r#"{"op":"move","id":1,"x":0,"y":0,"z":0,"tx":300,"ty":0,"tz":500}"#,
        0.1,
    );
    correr(&mut j, 0.1, 6.0);
    assert!((j.eu().unwrap().z - 500).abs() <= 2, "{:?}", j.eu());
}

#[test]
fn fly_to_leva_ate_o_destino_em_pouco_tempo() {
    let mut j = pronto();
    j.definir_voo_do_fly_to(true);
    outro(&mut j, 5, "");
    receber(
        &mut j,
        r#"{"op":"flyTo","id":5,"x":200,"y":0,"z":0,"tx":800,"ty":0,"tz":0,"flyType":3}"#,
        0.1,
    );
    let t = correr(&mut j, 0.1, 0.25);
    let meio = j.corpo(5).unwrap().pos.x * 100.0;
    assert!(meio > 300.0 && meio < 700.0, "{meio}");
    correr(&mut j, t, 1.0);
    assert!((j.corpo(5).unwrap().pos.x - 8.0).abs() < 1e-6);
}

const PORTA: &str = r#"{"doors":{"7":{"gltf":"props/a.gltf","mesh":"a","position":[150,0,0],"rotation":[0,0,0],
    "basePos":[150,0,0],"baseRot":[0,0,0],"keyPos":[0,0,0],"keyRot":[0,16384,0],"scale":[1,1,1],"moveTime":1}}}"#;

#[test]
fn porta_abre_no_tempo_e_mostra_a_vida() {
    let mut j = pronto();
    j.carregar_portas(PORTA).unwrap();
    assert!(j.porta_assada("props/a.gltf", [150.0, 0.0, 0.0], [0.0; 3]));
    receber(
        &mut j,
        r#"{"op":"doorInfo","objId":50,"doorId":7,"closed":true,"showHp":true,"curHp":5,"maxHp":10}"#,
        0.1,
    );
    assert_eq!(j.portas().next().unwrap().vida, Some((5, 10)));
    receber(
        &mut j,
        r#"{"op":"doorStatus","objId":50,"doorId":7,"closed":false}"#,
        0.1,
    );
    correr(&mut j, 0.1, 1.2);
    assert_eq!(j.portas().next().unwrap().rotacao[1], 16384.0);
}

#[test]
fn habilidades_de_chao_e_beneficas() {
    let mut j = pronto();
    assert!(j.usar_habilidade(1011, TipoAlvo::Um, true, false, false));
    assert_eq!(
        pedidos(&mut j),
        vec![Pedido::UseSkill {
            skill_id: 1011,
            target_id: Some(1),
            ctrl: false,
            shift: false
        }]
    );
    j.usar_habilidade(99, TipoAlvo::Chao, false, false, false);
    assert_eq!(j.mirando(), Some(99));
    tocar(&mut j, 457.0, 300.0, 0.2);
    assert!(matches!(
        pedidos(&mut j)[..],
        [Pedido::SkillUseGround { skill_id: 99, .. }]
    ));
    assert_eq!(j.mirando(), None);
}

#[test]
fn cursor_ataque_forcado_assistencia_e_macros() {
    let mut j = pronto();
    npc(&mut j, 7, 0, 200);
    outro(&mut j, 5, "");
    correr(&mut j, 0.1, 0.1);
    let tela = |j: &Jogo, id| {
        let p = j.na_tela(id).unwrap();
        (p.x, p.y + 12.0)
    };
    let (x, y) = tela(&j, 7);
    assert_eq!(j.cursor(x, y), Cursor::Atacar);
    assert_eq!(j.cursor(2.0, 2.0), Cursor::Nenhum);
    assert_eq!(j.ser_sob(x, y), Some(7));
    assert_eq!(j.ser_sob(2.0, 2.0), None);
    j.clicar(5);
    tecla(&mut j, "ControlLeft", true);
    let (x, y) = tela(&j, 5);
    tocar(&mut j, x, y, 0.3);
    assert_eq!(pedidos(&mut j).last(), Some(&Pedido::Attack { id: 5 }));
    receber(
        &mut j,
        r#"{"op":"targetSelected","id":5,"targetId":7}"#,
        0.3,
    );
    assert!(j.executar_acao(6));
    assert_eq!(j.alvo(), Some(7));
    assert!(j.executar_acao(2));
    assert_eq!(pedidos(&mut j).last(), Some(&Pedido::Attack { id: 7 }));
    assert!(!j.executar_acao(12));
}

#[test]
fn grupo_mascote_relacao_barra_e_recarga() {
    let mut j = pronto();
    for t in [
        r#"{"op":"party","members":[{"id":5,"name":"a","hp":1,"maxHp":9}]}"#,
        r#"{"op":"partyPositions","list":[{"id":1,"x":0,"y":0,"z":0},{"id":5,"x":7,"y":8,"z":9}]}"#,
        r#"{"op":"petInfo","id":33,"summonType":2}"#,
        r#"{"op":"relationChanged","id":5,"relation":65536}"#,
        r#"{"op":"gauge","color":"cyan","time":20000,"maxTime":30000}"#,
        r#"{"op":"skillCoolTime","skills":[{"id":1011,"reuse":10,"remaining":4}]}"#,
    ] {
        receber(&mut j, t, 0.1);
    }
    assert_eq!((j.grupo().len(), j.posicoes_do_grupo().len()), (1, 1));
    assert_eq!(j.mascotes(), [33]);
    assert_eq!(j.icones_de_relacao(5), ["war_single"]);
    correr(&mut j, 0.1, 2.0);
    assert_eq!(j.barra().unwrap().cor, "cyan");
    assert!((j.barra().unwrap().resta - 18.0).abs() < 0.1);
    assert!((j.recarga(1011).unwrap().0 - 2.0).abs() < 0.1);
    receber(&mut j, r#"{"op":"petDelete","id":33}"#, 2.2);
    receber(&mut j, r#"{"op":"party","members":[]}"#, 2.2);
    assert!(j.mascotes().is_empty() && j.posicoes_do_grupo().is_empty());
}

/// Chão que sobe 30 % para +X.
struct Rampa;

impl Cenario for Rampa {
    fn altura_desenhada(&self, x: f64, _y: f64, _z: f64) -> Option<f64> {
        Some(x * 0.3)
    }
}

/// O cliente anterior não tem a normal do chão no roteador de altura: o corpo não inclina.
#[test]
fn corpo_nao_inclina_na_subida() {
    let mut j = pronto();
    receber(
        &mut j,
        r#"{"op":"move","id":1,"x":0,"y":0,"z":0,"tx":600,"ty":0,"tz":0}"#,
        0.1,
    );
    let mut t = 0.1;
    while t < 2.0 {
        t += 1.0 / 60.0;
        j.passo(1.0 / 60.0, t, &Rampa);
    }
    assert_eq!(j.estado(1).inclinacao, (0.0, 0.0));
}

/// Um muro que tapa qualquer linha de visão.
struct Muro;

impl Cenario for Muro {
    fn tracar(&self, o: Vec3, d: Vec3, alcance: f32) -> Option<Toque> {
        (alcance > 5.0).then_some(Toque {
            distancia: 5.0,
            ponto: o + d * 5.0,
            normal: None,
        })
    }
}

#[test]
fn longe_e_coberto_so_o_nome_some() {
    let mut j = pronto();
    npc(&mut j, 7, 2000, 0);
    let mut t = 0.1;
    while t < 2.0 {
        t += 1.0 / 60.0;
        j.passo(1.0 / 60.0, t, &Muro);
    }
    assert!(j.estado(7).nome_escondido);
    assert!(!j.seres().iter().find(|s| s.id == 7).unwrap().escondido);
    receber(&mut j, r#"{"op":"teleport","id":7,"x":150,"y":0,"z":0}"#, t);
    j.passo(1.0 / 60.0, t + 0.02, &Muro);
    assert!(!j.estado(7).nome_escondido);
}

#[test]
fn terremoto_sacode_a_camera_e_passa() {
    let mut j = pronto();
    let parada = j.camera();
    receber(
        &mut j,
        r#"{"op":"earthquake","x":0,"y":0,"z":0,"intensity":40,"duration":1}"#,
        0.1,
    );
    let t = correr(&mut j, 0.1, 0.2);
    assert!(j.camera().olho.distance(parada.olho) > 0.001);
    correr(&mut j, t, 2.0);
    assert!(j.camera().olho.distance(parada.olho) < 1e-4);
}

/// A ponte de Dion tem duas folhas: a sem `doorInfo` sumia e parecia aberta.
#[test]
fn porta_vizinha_aparece_fechada_antes_de_o_servidor_anunciar() {
    let mut j = pronto();
    let porta = |id: u32, x: i32, servidor: bool| {
        format!(
            r#""{id}":{{"gltf":"props/{id}.gltf","mesh":"a","position":[{x},0,0],"rotation":[0,0,0],
            "basePos":[{x},0,0],"baseRot":[0,0,0],"keyPos":[0,0,0],"keyRot":[0,16384,0],
            "scale":[1,1,1],"moveTime":1,"server":{servidor}}}"#
        )
    };
    let tabela = [
        porta(7, 150, true),
        porta(8, 900_000, true),
        porta(9, 150, false),
    ]
    .join(",");
    j.carregar_portas(&format!(r#"{{"doors":{{{tabela}}}}}"#))
        .unwrap();
    let vistas: Vec<_> = j.portas().map(|p| (p.door_id, p.fechada)).collect();
    assert_eq!(vistas, [(7, true)]);
}
