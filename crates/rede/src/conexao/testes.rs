#![allow(clippy::unwrap_used, clippy::panic)]
use super::*;
use crate::transporte::Memoria;

fn aberta() -> Conexao<Memoria> {
    let mut c = Conexao::nova(Memoria::default(), "aparelho");
    c.conectar("ws://x", 0.0);
    c.transporte.chega(EventoTransporte::Abriu);
    assert_eq!(
        c.proximo(0.0, true),
        Some(Evento::Estado(EstadoConexao::Aberta))
    );
    c
}

#[test]
fn nao_envia_antes_de_abrir_nem_manda_login_sozinho() {
    let mut c = Conexao::nova(Memoria::default(), "aparelho");
    c.conectar("ws://x", 0.0);
    assert!(!c.pedir(&Pedido::Respawn));
    c.transporte.chega(EventoTransporte::Abriu);
    c.proximo(0.0, true);
    assert!(c.transporte.enviados.is_empty());
}

#[test]
fn silencio_so_conta_depois_da_primeira_batida() {
    let mut c = aberta();
    assert_eq!(c.proximo(100.0, true), None);
    c.transporte.texto(r#"{"op":"hb"}"#);
    assert_eq!(
        c.proximo(100.0, true),
        None,
        "a batida não vai para a página"
    );
    assert_eq!(c.proximo(114.0, true), None);
    assert_eq!(c.proximo(118.0, true), Some(Evento::Silencio));
    assert_eq!(c.estado(), EstadoConexao::Fechada);
}

#[test]
fn aba_escondida_ganha_prazo_novo() {
    let mut c = aberta();
    c.transporte.texto(r#"{"op":"hb"}"#);
    c.proximo(0.0, true);
    assert_eq!(c.proximo(60.0, false), None);
    assert_eq!(c.proximo(70.0, true), None);
    assert_eq!(c.proximo(78.0, true), Some(Evento::Silencio));
}

#[test]
fn retomada_entra_pela_chave_uma_vez_so() {
    let mut c = aberta();
    c.transporte
        .texto(r#"{"op":"session","token":"t1","slot":2}"#);
    c.proximo(1.0, true);
    assert_eq!(c.retomada().unwrap().slot, 2);
    c.desconectar();
    c.reconectar(2.0);
    c.transporte.chega(EventoTransporte::Abriu);
    c.proximo(2.0, true);
    assert_eq!(
        c.transporte.enviados,
        vec![r#"{"op":"resume","token":"t1","deviceId":"aparelho"}"#]
    );
    assert!(c.retomada().is_none());
}

#[test]
fn entrada_duplicada_apaga_a_chave() {
    let mut c = aberta();
    c.transporte
        .texto(r#"{"op":"session","token":"t1","slot":0}"#);
    c.transporte
        .texto(r#"{"op":"disconnect","reason":"duplicate"}"#);
    c.proximo(1.0, true);
    c.proximo(1.0, true);
    assert!(c.retomada().is_none());
    assert_eq!(c.motivo_do_gateway(), Some("duplicate"));
}

#[test]
fn texto_segue_sem_mudanca_e_socket_velho_nao_fala() {
    let mut c = aberta();
    let t = r#"{"op":"market",  "data":1}"#;
    c.transporte.texto(t);
    assert_eq!(
        c.proximo(1.0, true),
        Some(Evento::Recebido {
            texto: t.into(),
            msg: Recebida::Outra
        })
    );
    c.transporte.texto(t);
    c.conectar("ws://y", 2.0);
    assert_eq!(c.proximo(2.0, true), None);
}

#[test]
fn registro_do_evento_nao_mostra_a_chave() {
    let mut c = aberta();
    c.transporte
        .texto(&r#"{"op":"session","T":"segredo123","slot":0}"#.replace('T', "token"));
    let e = c.proximo(1.0, true);
    let dito = format!("{e:?}");
    assert!(
        dito.contains("Recebido") && !dito.contains("segredo123"),
        "{dito}"
    );
}
