//! Mensagens que mudam o mundo e que o motor não lia: títulos, brasões, câmeras do servidor,
//! observador, pesca, céu, cercas, zona. Formatos do cliente anterior (`gateway/src`, `areas/*`).
#![allow(clippy::unwrap_used, clippy::panic)]
mod comum;

use comum::*;
use contratos::cena::Gesto;
use contratos::pagina::{FasePonteiro, ParaMotor};
use rede::Pedido;
use regras::{Jogo, Pose, TipoBrasao, TipoLoja};

fn pronto() -> Jogo {
    let mut j = Jogo::novo();
    entrar(&mut j);
    let t = ParaMotor::Tamanho {
        largura: 915,
        altura: 412,
    };
    j.entrada(&t, &Plano, 0.0);
    correr(&mut j, 0.0, 0.1);
    j.saidas().for_each(drop);
    j
}

/// Como o app deve ligar: a mensagem interpretada e depois o texto.
fn chegar(j: &mut Jogo, texto: &str, agora: f64) {
    receber(j, texto, agora);
    j.receber_texto(texto, agora);
}

fn outro(j: &mut Jogo, id: i32, extra: &str) {
    let t = format!(r#"{{"op":"addPlayer","id":{id},"name":"p{id}","x":200,"y":0,"z":0{extra}}}"#);
    chegar(j, &t, 0.1);
}

fn meu_ser(j: &Jogo) -> contratos::cena::Ser {
    *j.seres().iter().find(|s| s.id == 1).unwrap()
}

fn perto(a: f32, b: f32) -> bool {
    (a - b).abs() < 1e-3
}

#[test]
fn titulo_brasao_heroi_e_cubicos() {
    let mut j = pronto();
    outro(
        &mut j,
        5,
        r#","title":"Velho","crestId":9,"allyCrestId":8,"hero":true,"cubics":[1,3]"#,
    );
    assert_eq!(j.titulo(5), Some("Velho"));
    assert_eq!(j.brasoes(5), (9, 8));
    assert!(j.heroi(5));
    assert_eq!(j.cubicos(5), [1, 3]);
    chegar(&mut j, r#"{"op":"titleUpdate","id":5,"title":"Novo"}"#, 0.2);
    assert_eq!(j.titulo(5), Some("Novo"));
    chegar(&mut j, r#"{"op":"titleUpdate","id":1,"title":"Meu"}"#, 0.2);
    assert_eq!(j.titulo(1), Some("Meu"));
    chegar(&mut j, r#"{"op":"clanCrest","id":9,"data":"QUJD"}"#, 0.2);
    assert_eq!(j.imagem_do_brasao(TipoBrasao::Cla, 9), Some("QUJD"));
    assert_eq!(j.imagem_do_brasao(TipoBrasao::Alianca, 9), None);
    chegar(&mut j, r#"{"op":"clanCrest","id":9,"data":null}"#, 0.2);
    assert_eq!(j.imagem_do_brasao(TipoBrasao::Cla, 9), None);
    chegar(&mut j, r#"{"op":"remove","id":5}"#, 0.3);
    assert_eq!(
        (j.titulo(5), j.brasoes(5), j.heroi(5)),
        (None, (0, 0), false)
    );
}

#[test]
fn ficha_propria_leva_montaria_titulo_e_brasao() {
    let mut j = pronto();
    chegar(
        &mut j,
        r#"{"op":"charSheet","title":"Eu mesmo","crestId":3,"allyCrestId":0,"hero":false,"cubics":[2],"mountType":1,"mountNpcId":12526,"team":0}"#,
        0.2,
    );
    assert_eq!(j.titulo(1), Some("Eu mesmo"));
    assert_eq!(j.brasoes(1), (3, 0));
    assert_eq!(j.cubicos(1), [2]);
    assert_eq!(j.estado(1).montaria, Some((1, 12526)));
}

#[test]
fn nome_do_mascote_e_npc_que_para_de_ser_atacavel() {
    let mut j = pronto();
    npc(&mut j, 7, 100, 0);
    chegar(&mut j, r#"{"op":"petInfo","id":7,"name":"Rex"}"#, 0.2);
    let nome = |j: &Jogo| match j.aparencia(7) {
        Some(regras::Aparencia::Npc(n)) => n.name.clone(),
        _ => panic!("sem npc"),
    };
    assert_eq!(nome(&j), "Rex");
    npc(&mut j, 7, 100, 0);
    assert_eq!(nome(&j), "Rex", "o addNpc repetido não desfaz o nome");
    assert_eq!(j.corpo(7).unwrap().atacavel, Some(true));
    chegar(
        &mut j,
        r#"{"op":"serverObject","id":7,"isAttackable":false}"#,
        0.2,
    );
    assert_eq!(j.corpo(7).unwrap().atacavel, Some(false));
}

#[test]
fn oficina_de_outro_tem_placa() {
    let mut j = pronto();
    outro(&mut j, 5, "");
    chegar(
        &mut j,
        r#"{"op":"recipeShopTitle","id":5,"title":"Forja"}"#,
        0.2,
    );
    let p = j.placa(5).unwrap();
    assert_eq!((p.tipo, p.titulo.as_str()), (TipoLoja::Manufatura, "Forja"));
}

#[test]
fn pesca_faz_gesto_para_ao_andar_e_termina_com_emote() {
    let mut j = pronto();
    outro(&mut j, 5, "");
    let comeca = r#"{"op":"fishingStart","id":5,"x":300,"y":0,"z":0}"#;
    chegar(&mut j, comeca, 0.2);
    assert_eq!(j.corpo(5).unwrap().gesto, Gesto::Atacando);
    chegar(&mut j, r#"{"op":"fishingHp","id":5,"anim":2}"#, 0.3);
    assert_eq!(j.corpo(5).unwrap().gesto, Gesto::Conjurando);
    chegar(&mut j, r#"{"op":"fishingEnd","id":5,"win":true}"#, 0.4);
    correr(&mut j, 0.4, 0.05);
    assert!(
        matches!(j.estado(5).pose, Pose::Social(3, _)),
        "{:?}",
        j.estado(5).pose
    );
    chegar(&mut j, comeca, 2.0);
    chegar(&mut j, r#"{"op":"fishingEnd","id":5,"win":false}"#, 2.1);
    correr(&mut j, 2.1, 0.05);
    assert!(matches!(j.estado(5).pose, Pose::Social(13, _)));
    chegar(&mut j, comeca, 3.0);
    chegar(
        &mut j,
        r#"{"op":"move","id":5,"x":200,"y":0,"z":0,"tx":400,"ty":0,"tz":0}"#,
        3.1,
    );
    correr(&mut j, 3.1, 0.05);
    assert!(!matches!(j.estado(5).pose, Pose::Pescando(_)));
}

const CENA: &str = r#"{"op":"specialCamera","id":1,"dist":1000,"yaw":0,"pitch":0,"time":0,"duration":5000,"turn":0,"rise":0,"widescreen":true,"relative":false}"#;

#[test]
fn camera_cinematografica_volta_sozinha_por_morte_e_por_normal_camera() {
    let mut j = pronto();
    let casa = j.camera();
    chegar(&mut j, CENA, 0.1);
    let t = correr(&mut j, 0.1, 0.1);
    let c = j.camera();
    assert!(j.em_cena());
    // 10 m atrás no L2 -X, na altura do foco.
    assert!(
        perto(c.olho.x, -10.0) && c.olho.y >= c.alvo.y - 1e-3,
        "{c:?}"
    );
    // 5 s + 1,5 s de folga.
    let t = correr(&mut j, t, 6.5);
    assert!(!j.em_cena());
    assert!((j.camera().olho - casa.olho).length() < 0.05);
    for fim in [
        r#"{"op":"normalCamera"}"#,
        r#"{"op":"die","id":1}"#,
        r#"{"op":"teleport","id":1,"x":0,"y":0,"z":16}"#,
    ] {
        chegar(&mut j, CENA, t);
        assert!(j.em_cena());
        chegar(&mut j, fim, t);
        assert!(!j.em_cena(), "{fim}");
    }
}

#[test]
fn pular_cena_derruba_as_tomadas_seguintes_e_objeto_desconhecido_nao_filma() {
    let mut j = pronto();
    chegar(&mut j, &CENA.replace(r#""id":1"#, r#""id":999"#), 0.1);
    assert!(!j.em_cena());
    chegar(&mut j, CENA, 0.1);
    j.pular_cena();
    assert!(!j.em_cena());
    chegar(&mut j, CENA, 0.2);
    assert!(!j.em_cena());
    chegar(&mut j, CENA, 8.0);
    assert!(j.em_cena());
}

#[test]
fn primeira_pessoa_esconde_o_meu_corpo() {
    let mut j = pronto();
    chegar(&mut j, r#"{"op":"cameraMode","mode":1}"#, 0.1);
    correr(&mut j, 0.1, 0.1);
    assert!(meu_ser(&j).escondido);
    let pes = meu_ser(&j).pes;
    let c = j.camera();
    assert!(perto(c.olho.x, pes.x) && perto(c.olho.z, pes.z) && c.olho.y > pes.y + 0.1);
    chegar(&mut j, r#"{"op":"cameraMode","mode":0}"#, 0.3);
    correr(&mut j, 0.3, 0.1);
    assert!(!meu_ser(&j).escondido);
}

#[test]
fn observador_olha_longe_sem_mandar_pedidos() {
    let mut j = pronto();
    npc(&mut j, 7, 100, 0);
    chegar(
        &mut j,
        r#"{"op":"observerStart","x":0,"y":0,"z":0,"yaw":0,"pitch":0}"#,
        0.1,
    );
    let t = correr(&mut j, 0.1, 0.1);
    assert!(j.observando() && meu_ser(&j).escondido);
    let antes = j.camera().alvo;
    j.proximo_alvo();
    j.atacar_alvo();
    tocar(&mut j, 700.0, 300.0, t);
    let t = correr(&mut j, t, 0.5);
    assert_eq!(j.saidas().collect::<Vec<Pedido>>(), []);
    assert!(
        (j.camera().alvo - antes).length() > 0.2,
        "o toque move a câmera"
    );
    for fim in [
        r#"{"op":"observerEnd","x":0,"y":0,"z":0}"#,
        r#"{"op":"olyMode","mode":0}"#,
    ] {
        chegar(&mut j, r#"{"op":"olyMode","mode":3}"#, t);
        assert!(j.observando());
        chegar(&mut j, fim, t);
        assert!(!j.observando(), "{fim}");
    }
    chegar(&mut j, r#"{"op":"observerStart"}"#, t);
    j.parar_de_observar();
    assert!(!j.observando());
    chegar(&mut j, r#"{"op":"observerStart"}"#, t);
    chegar(&mut j, r#"{"op":"die","id":1}"#, t);
    correr(&mut j, t, 0.1);
    assert!(!j.observando(), "morrer devolve o personagem");
}

#[test]
fn zona_de_paz_ceu_e_cercas() {
    let mut j = pronto();
    chegar(&mut j, r#"{"op":"zone","code":12,"peace":true}"#, 0.1);
    assert!(j.em_paz());
    chegar(
        &mut j,
        r#"{"op":"clientSetTime","minutes":720,"ratio":6}"#,
        1.0,
    );
    chegar(&mut j, r#"{"op":"ssqSky","value":257}"#, 1.0);
    chegar(&mut j, r#"{"op":"redSky","duration":10}"#, 1.0);
    let ceu = j.ceu();
    assert_eq!((ceu.hora, ceu.sete_selos), (Some((720, 6, 1.0)), Some(257)));
    assert!(ceu.vermelho_ate > 10.0);
    let cerca = |id| {
        format!(r#"{{"op":"fence","id":{id},"type":2,"x":0,"y":0,"z":0,"sizeX":200,"sizeY":100}}"#)
    };
    let topo = |j: &Jogo| {
        j.linhas_das_cercas()
            .iter()
            .map(|l| l[1].y)
            .fold(0.0, f32::max)
    };
    chegar(&mut j, &cerca(1), 1.0);
    assert!(perto(topo(&j), 0.48));
    chegar(&mut j, &cerca(2), 1.0);
    chegar(&mut j, &cerca(3), 1.0);
    assert!(perto(topo(&j), 0.72));
    for id in 1..=3 {
        chegar(&mut j, &format!(r#"{{"op":"remove","id":{id}}}"#), 1.0);
    }
    assert!(j.linhas_das_cercas().is_empty());
}

#[test]
fn desenho_do_gm_substitui_por_nome_e_apaga_vazio() {
    let mut j = pronto();
    let d = |n: &str, pontos: &str| {
        format!(r#"{{"op":"primitive","name":"{n}","points":{pontos},"lines":[]}}"#)
    };
    chegar(&mut j, &d("a", "[[1,2,3,255]]"), 0.1);
    chegar(&mut j, &d("a", "[[1,2,3,255],[4,5,6,255]]"), 0.1);
    assert_eq!(j.desenhos().count(), 1);
    chegar(&mut j, &d("a", "[]"), 0.1);
    assert_eq!(j.desenhos().count(), 0);
    for i in 0..40 {
        chegar(&mut j, &d(&format!("n{i}"), "[[1,2,3,255]]"), 0.1);
    }
    assert_eq!(j.desenhos().count(), 32);
}

#[test]
fn tutorial_armado_avisa_o_giro_e_a_roda_uma_vez() {
    let mut j = pronto();
    let roda = ParaMotor::Roda { delta: 1.0 };
    j.entrada(&roda, &Plano, 0.1);
    assert_eq!(j.saidas().count(), 0);
    chegar(&mut j, r#"{"op":"tutorialEvent","eventId":6}"#, 0.1);
    j.entrada(&roda, &Plano, 0.1);
    j.entrada(&roda, &Plano, 0.1);
    for (fase, x) in [
        (FasePonteiro::Baixou, 100.0),
        (FasePonteiro::Moveu, 200.0),
        (FasePonteiro::Moveu, 300.0),
        (FasePonteiro::Soltou, 300.0),
    ] {
        let r = ParaMotor::Ponteiro {
            fase,
            id: 1,
            x,
            y: 100.0,
            botao: 0,
            toque: true,
        };
        j.entrada(&r, &Plano, 0.2);
    }
    let pedidos: Vec<String> = j.saidas().map(|p| p.texto()).collect();
    assert_eq!(
        pedidos,
        [
            r#"{"op":"tutorialEvent","eventId":4}"#,
            r#"{"op":"tutorialEvent","eventId":2}"#
        ]
    );
}

#[test]
fn mensagem_malformada_nao_derruba() {
    let mut j = pronto();
    for t in [
        r#"{"op":"titleUpdate"}"#,
        r#"{"op":"clanCrest","id":"x","data":5}"#,
        r#"{"op":"specialCamera","id":1,"dist":1e99,"time":-5,"duration":"nunca"}"#,
        r#"{"op":"fence","id":1,"type":2,"x":2147483647,"y":-2147483648,"z":2147483647,"sizeX":2147483647,"sizeY":2147483647}"#,
        r#"{"op":"primitive","name":"a","points":[[1]],"lines":"x"}"#,
        r#"{"op":"redSky","duration":-9}"#,
        r#"{"op":"charSheet","cubics":"x","mountType":"y"}"#,
        r#"{"op":"addPlayer","cubics":[1,2]}"#,
        r#"{"op":"petInfo"}"#,
        "{",
    ] {
        chegar(&mut j, t, 0.2);
        correr(&mut j, 0.2, 0.05);
        let _ = j.linhas_das_cercas();
    }
    assert!(j.camera().olho.is_finite());
}

#[test]
fn ficha_muda_aparencia_e_provador_veste_por_5_segundos() {
    let mut j = pronto();
    chegar(
        &mut j,
        r#"{"op":"charSheet","hairStyle":3,"hairColor":2,"face":1,"paperdoll":{"rhand":5,"chest":10}}"#,
        0.2,
    );
    let Some(regras::Aparencia::Eu(p)) = j.aparencia(1) else {
        panic!("sem aparência")
    };
    assert_eq!((p.hair_style, p.hair_color, p.face), (3, 2, 1));
    let peca = |d: &rede::mensagem::Paperdoll, k: &str| d[k].as_i64().unwrap();
    let r = j.roupa_nova().unwrap();
    assert_eq!((peca(&r, "rhand"), peca(&r, "chest")), (5, 10));
    assert!(j.roupa_nova().is_none());
    chegar(
        &mut j,
        r#"{"op":"previewInfo","items":{"chest":99,"rhand":0,"under":7}}"#,
        0.3,
    );
    let r = j.roupa_nova().unwrap();
    assert_eq!((peca(&r, "rhand"), peca(&r, "chest")), (5, 99));
    assert!(!r.contains_key("under"));
    correr(&mut j, 0.3, 4.8);
    assert!(j.roupa_nova().is_none());
    correr(&mut j, 5.1, 0.5);
    assert_eq!(peca(&j.roupa_nova().unwrap(), "chest"), 10);
}

#[test]
fn o_evento_do_mapa_fica_ligado_ate_desligarem_ou_trocar_de_personagem() {
    let mut j = pronto();
    let gatilho = |id: i32, on: bool| format!(r#"{{"op":"eventTrigger","id":{id},"on":{on}}}"#);
    chegar(&mut j, &gatilho(2418001, true), 0.1);
    chegar(&mut j, &gatilho(2418002, true), 0.1);
    chegar(&mut j, &gatilho(2418001, true), 0.1);
    assert_eq!(j.eventos(), [2418001, 2418002]);
    chegar(&mut j, &gatilho(2418001, false), 0.2);
    assert_eq!(j.eventos(), [2418002]);
    entrar(&mut j);
    assert!(j.eventos().is_empty());
}
