#![allow(clippy::unwrap_used, clippy::panic)]
use super::*;

fn msg(t: &str) -> Servidor {
    match interpretar(t) {
        Recebida::Mensagem(m) => m,
        outra => panic!("{t} -> {outra:?}"),
    }
}

#[test]
fn entrada_no_mundo_com_raca_numero_ou_nome() {
    for raca in ["1", "\"Human\""] {
        let t = format!(
            r#"{{"op":"enterWorld","char":{{"id":7,"name":"A","race":{raca},"x":1,"y":-2,"z":3,"heading":32768,"paperdoll":{{"rhand":2369}}}}}}"#
        );
        let Servidor::EntrarNoMundo(c) = msg(&t) else {
            panic!()
        };
        assert_eq!((c.id, c.x, c.y, c.z, c.heading), (7, 1, -2, 3, 32768));
        assert!(c.paperdoll.unwrap().contains_key("rhand"));
    }
}

#[test]
fn npc_com_campos_nulos_e_tipos_errados() {
    let Servidor::Npc(n) = msg(
        r#"{"op":"addNpc","id":5,"npcId":20001,"level":null,"isAttackable":1,"runSpeed":120,"walkSpeed":"x","running":false,"dead":0,"x":10.0}"#,
    ) else {
        panic!()
    };
    assert_eq!(n.level, None);
    assert_eq!(n.combat, None);
    assert_eq!(n.is_attackable, Some(true));
    assert_eq!(n.marcha.run_speed, Some(120.0));
    assert_eq!(n.marcha.walk_speed, None);
    assert_eq!(n.marcha.running, Some(false));
    assert!(!n.dead);
    assert_eq!(n.x, 10);
}

#[test]
fn andar_sem_origem() {
    let Servidor::Andar(a) = msg(r#"{"op":"move","id":1,"tx":5,"ty":6,"tz":7}"#) else {
        panic!()
    };
    assert_eq!((a.tx, a.x), (5, None));
}

#[test]
fn lixo_nunca_derruba() {
    let fundo = format!("{}{}", "[".repeat(10_000), "]".repeat(10_000));
    for t in [
        "",
        "{",
        "null",
        "[]",
        "7",
        r#"{"op":3}"#,
        r#"{"op":"move"}"#,
        r#"{"op":"move","id":{}}x"#,
        r#"{"op":"enterWorld"}"#,
        r#"{"op":"enterWorld","char":5}"#,
        fundo.as_str(),
    ] {
        assert_eq!(interpretar(t), Recebida::Invalida, "{t:.60}");
    }
    assert_eq!(interpretar(r#"{"op":"market","data":{}}"#), Recebida::Outra);
    assert_eq!(interpretar(r#"{"op":"hb"}"#), Recebida::Batida);
}

#[test]
fn a_chave_de_retomada_nao_aparece_em_registro() {
    let m = msg(r#"{"op":"session","token":"segredo","slot":1}"#);
    assert!(!format!("{m:?}").contains("segredo"));
}

#[test]
fn estados_do_mundo() {
    let Servidor::PortaEstado(p) = msg(
        r#"{"op":"doorStatus","objId":9,"doorId":17220001,"closed":false,"damage":2,"curHp":5,"maxHp":10}"#,
    ) else {
        panic!()
    };
    assert_eq!((p.door_id, p.closed, p.damage), (17_220_001, false, 2));
    assert!(matches!(
        msg(r#"{"op":"vehicleGetOn","id":1,"boatId":2,"x":3,"y":4,"z":5}"#),
        Servidor::Embarcou(r) if r.boat_id == 2 && r.z == 5
    ));
    assert!(matches!(
        msg(r#"{"op":"playerStore","id":4,"type":"buy","title":"x","items":[]}"#),
        Servidor::LojaDeOutro(l) if l.tipo == "buy"
    ));
    assert!(matches!(
        msg(r#"{"op":"party","members":[{"id":3,"name":"a","hp":1,"maxHp":2,"leader":true}]}"#),
        Servidor::Grupo(g) if g.members[0].leader
    ));
}

#[test]
fn saguao_com_ate_sete() {
    let um = |i| {
        format!(
            r#"{{"slot":{i},"name":"p{i}","classId":18,"race":1,"level":3,"paperdoll":{{"rhand":1}}}}"#
        )
    };
    let lista = (0..9).map(um).collect::<Vec<_>>().join(",");
    let l = personagens(&format!(r#"{{"op":"auth_ok","chars":[{lista}]}}"#)).unwrap();
    assert_eq!((l.len(), l[6].slot, l[6].race.as_str()), (7, 6, "1"));
    assert!(personagens(r#"{"op":"login_fail"}"#).is_none());
}

#[test]
fn npc_diz_se_esta_em_combate() {
    let Servidor::Npc(n) = msg(r#"{"op":"addNpc","id":5,"npcId":20001,"combat":1}"#) else {
        panic!()
    };
    assert_eq!(n.combat, Some(true));
}
