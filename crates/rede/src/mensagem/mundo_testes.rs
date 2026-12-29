#![allow(clippy::unwrap_used, clippy::panic)]
use super::*;
use crate::mensagem::{Recebida, Servidor, interpretar};

fn mundo(t: &str) -> DoMundo {
    match interpretar(t) {
        Recebida::Mensagem(Servidor::Mundo(m)) => *m,
        outra => panic!("{t} -> {outra:?}"),
    }
}

#[test]
fn le_o_formato_do_gateway() {
    assert_eq!(
        mundo(r#"{"op":"titleUpdate","id":5,"title":"x"}"#),
        DoMundo::Titulo {
            id: 5,
            title: "x".into()
        }
    );
    let DoMundo::Cinema(c) = mundo(
        r#"{"op":"specialCamera","id":9,"dist":300,"yaw":180,"pitch":-10,"time":2000,"duration":4000,"turn":90,"rise":30,"widescreen":true,"relative":false}"#,
    ) else {
        panic!()
    };
    assert_eq!((c.id, c.dist, c.pitch, c.relative), (9, 300, -10, false));
    assert_eq!(mundo(r#"{"op":"normalCamera"}"#), DoMundo::CameraNormal);
    assert_eq!(
        mundo(r#"{"op":"allyCrest","id":3,"data":null}"#),
        DoMundo::Brasao {
            tipo: TipoBrasao::Alianca,
            id: 3,
            data: None
        }
    );
    assert_eq!(interpretar(r#"{"op":"titleUpdate"}"#), Recebida::Invalida);
    assert_eq!(interpretar(r#"{"op":"questList"}"#), Recebida::Outra);
}

#[test]
fn detalhes_so_das_mensagens_que_os_tem() {
    let d = detalhes(r#"{"op":"addPlayer","id":5,"crestId":2,"hero":true,"cubics":[1]}"#).unwrap();
    assert_eq!(
        (d.id, d.crest_id, d.hero, d.cubics),
        (5, Some(2), Some(true), Some(vec![1]))
    );
    let d = detalhes(r#"{"op":"enterWorld","char":{"id":7,"cubics":[4]}}"#).unwrap();
    assert_eq!((d.id, d.cubics), (7, Some(vec![4])));
    let d = detalhes(r#"{"op":"fishingEnd","id":5,"win":false}"#).unwrap();
    assert_eq!(d.win, Some(false));
    assert!(detalhes(r#"{"op":"move","id":5}"#).is_none());
    assert!(detalhes("[").is_none());
}

#[test]
fn le_o_gatilho_de_evento_do_mapa() {
    assert_eq!(
        mundo(r#"{"op":"eventTrigger","id":1921001,"on":true}"#),
        DoMundo::Evento {
            id: 1921001,
            ligado: true
        }
    );
    assert_eq!(
        interpretar(r#"{"op":"eventTrigger","on":true}"#),
        Recebida::Invalida
    );
}
