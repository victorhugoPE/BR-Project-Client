//! O que faltava em relação ao cliente anterior: tronos, mascote, arma, avisos, tremor, arremesso e cursor.
//! Também o que o desenho lê de `Ser`: o gesto recomeça a cada golpe e o ritmo da animação.
#![allow(clippy::unwrap_used)]
mod comum;

use comum::*;
use contratos::cena::Gesto;
use contratos::pagina::ParaMotor;
use rede::Pedido;
use regras::{Aviso, Cursor, Jogo, TipoAlvo};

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

fn todos(j: &mut Jogo, mensagens: &[&str]) {
    for m in mensagens {
        receber(j, m, 0.1);
    }
}

#[test]
fn sentar_junto_do_trono_mira_ele_e_quem_senta_aparece_nele() {
    let mut j = pronto();
    todos(
        &mut j,
        &[r#"{"op":"staticObject","staticId":1,"objId":70,"x":100,"y":0,"z":0}"#],
    );
    assert!(j.executar_acao(0));
    let s: Vec<_> = j.saidas().collect();
    assert_eq!(
        s,
        [Pedido::Target { id: 70 }, Pedido::Action { action_id: 0 }]
    );

    todos(
        &mut j,
        &[
            r#"{"op":"changeWait","id":1,"waitType":0}"#,
            r#"{"op":"chairSit","id":1,"staticId":1,"x":100,"y":0,"z":50}"#,
        ],
    );
    let t = correr(&mut j, 0.1, 1.0);
    let p = j.seres()[0].pes;
    assert!((p.x - 1.0).abs() < 1e-6 && (p.y - 0.5).abs() < 1e-6, "{p}");
    receber(&mut j, r#"{"op":"changeWait","id":1,"waitType":1}"#, t);
    correr(&mut j, t, 0.1);
    assert!(j.seres()[0].pes.length() < 1e-6);
}

#[test]
fn mascote_pega_o_item_mais_perto_dele() {
    let mut j = pronto();
    assert!(j.executar_acao(18));
    assert_eq!(j.avisos().collect::<Vec<_>>(), [Aviso::SemMascote]);
    todos(&mut j, &[r#"{"op":"petInfo","id":33}"#]);
    npc(&mut j, 33, 1000, 0);
    todos(
        &mut j,
        &[
            r#"{"op":"addDrop","id":20,"itemId":57,"count":1,"x":0,"y":0,"z":0}"#,
            r#"{"op":"addDrop","id":21,"itemId":57,"count":1,"x":1150,"y":0,"z":0}"#,
        ],
    );
    assert!(j.executar_acao(18));
    assert_eq!(
        j.saidas().collect::<Vec<_>>(),
        [Pedido::PetPickup { item_id: 21 }]
    );
    assert_eq!(
        Pedido::PetPickup { item_id: 21 }.texto(),
        r#"{"op":"petPickup","itemId":21}"#
    );
}

#[test]
fn habilidade_sem_a_arma_certa_nao_sai() {
    let mut j = pronto();
    j.carregar_armas(
        r#"{"weapons":{"3":["SWORD","SHIELD"]}}"#,
        r#"{"weapon":{"1":"SWORD","4":"BOW"},"shield":{"18":1}}"#,
    )
    .unwrap();
    todos(
        &mut j,
        &[r#"{"op":"itemList","items":[{"objectId":9,"itemId":4,"slot":128,"equipped":true}]}"#],
    );
    assert!(!j.habilidade_permitida(3) && j.habilidade_permitida(4));
    assert!(!j.usar_habilidade(3, TipoAlvo::Um, false, false, false));
    assert!(j.saidas().next().is_none());
    for (item, slot) in [(1, 128), (18, 256)] {
        let m = format!(
            r#"{{"op":"invUpdate","updated":[{{"change":"modify","objectId":9,"itemId":{item},"slot":{slot},"equipped":true}}]}}"#
        );
        receber(&mut j, &m, 0.1);
        assert!(j.habilidade_permitida(3), "{item}");
    }
    todos(
        &mut j,
        &[r#"{"op":"invUpdate","updated":[{"change":"remove","objectId":9}]}"#],
    );
    assert!(!j.habilidade_permitida(3));
}

#[test]
fn sem_alvo_por_perto_avisa() {
    let mut j = pronto();
    j.proximo_alvo();
    assert_eq!(j.avisos().collect::<Vec<_>>(), [Aviso::NenhumAlvoPorPerto]);
    npc(&mut j, 7, 0, 200);
    j.proximo_alvo();
    j.proximo_alvo();
    assert_eq!(
        j.avisos().collect::<Vec<_>>(),
        [Aviso::NenhumOutroAlvoPorPerto]
    );
}

#[test]
fn com_menos_movimento_a_camera_nao_treme() {
    for (menos, treme) in [(false, true), (true, false)] {
        let mut j = pronto();
        j.definir_menos_movimento(menos);
        let antes = j.camera().olho;
        todos(
            &mut j,
            &[r#"{"op":"earthquake","x":0,"y":0,"z":0,"intensity":40,"duration":3}"#],
        );
        correr(&mut j, 0.1, 0.1);
        assert_eq!(j.camera().olho != antes, treme);
    }
}

#[test]
fn so_os_tipos_de_arremesso_voam() {
    let mut j = pronto();
    j.carregar_quedas(r#"{"items":{"57":{"at":5,"m":[0]},"1":{"at":1,"m":[0]}}}"#)
        .unwrap();
    for (id, item) in [(20, 57), (21, 1), (22, 999)] {
        let m = format!(
            r#"{{"op":"addDrop","id":{id},"itemId":{item},"count":1,"x":300,"y":0,"z":0,"thrown":true}}"#
        );
        receber(&mut j, &m, 0.1);
    }
    let alturas: Vec<_> = j.quedas().iter().map(|q| q.pos.y > 0.1).collect();
    assert_eq!(alturas, [false, true, false]);
}

#[test]
fn cursor_de_ataque_no_monstro_de_conversa_no_npc_e_seta_no_jogador() {
    let ver = |chega: &str| {
        let mut j = pronto();
        todos(&mut j, &[chega]);
        correr(&mut j, 0.1, 0.1);
        let p = j.na_tela(7).unwrap();
        j.cursor(p.x, p.y + 12.0)
    };
    let npc = |atacavel: i32| {
        format!(
            r#"{{"op":"addNpc","id":7,"npcId":20001,"isAttackable":{atacavel},"x":0,"y":200,"z":0,"collisionRadius":12,"collisionHeight":26}}"#
        )
    };
    assert_eq!(ver(&npc(1)), Cursor::Atacar);
    assert_eq!(ver(&npc(0)), Cursor::Interagir);
    let jogador = r#"{"op":"addPlayer","id":7,"name":"B","x":0,"y":200,"z":0}"#;
    assert_eq!(ver(jogador), Cursor::Nenhum);
}

#[test]
fn cada_golpe_recomeca_o_gesto_e_leva_o_ritmo_do_servidor() {
    let mut j = pronto();
    npc(&mut j, 7, 0, 100);
    let golpe = r#"{"op":"attack","id":7,"targetId":1,"hitDelay":500}"#;
    receber(
        &mut j,
        r#"{"op":"addNpc","id":7,"npcId":20001,"atkSpdMul":1.3}"#,
        0.1,
    );
    receber(&mut j, golpe, 0.1);
    let t = correr(&mut j, 0.1, 0.9);
    let ser = |j: &Jogo| *j.seres().iter().find(|s| s.id == 7).unwrap();
    assert!(ser(&j).tempo_gesto > 0.8);
    receber(&mut j, golpe, t);
    correr(&mut j, t, 0.05);
    assert_eq!(ser(&j).gesto, Gesto::Atacando);
    assert!(ser(&j).tempo_gesto < 0.1 && (ser(&j).ritmo - 1.3).abs() < 1e-6);
}

#[test]
fn ritmo_de_andar_e_correr_e_o_do_referencia() {
    // Ritmo = multiplicador x velocidade real / velocidade do clipe (base x multiplicador).
    for (correndo, gesto) in [(true, Gesto::Correndo), (false, Gesto::Andando)] {
        let mut j = pronto();
        npc(&mut j, 7, 0, 200);
        let m = format!(
            r#"{{"op":"addNpc","id":7,"npcId":20001,"speedMul":1.5,"running":{correndo}}}"#
        );
        receber(&mut j, &m, 0.1);
        receber(
            &mut j,
            r#"{"op":"move","id":7,"x":0,"y":200,"z":0,"tx":2000,"ty":200,"tz":0}"#,
            0.1,
        );
        correr(&mut j, 0.1, 0.5);
        let s = *j.seres().iter().find(|s| s.id == 7).unwrap();
        assert_eq!(s.gesto, gesto);
        assert!((s.ritmo - 1.5).abs() < 1e-3, "{}", s.ritmo);
    }
}
