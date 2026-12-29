//! Seleção, criação, vitrine e retrato: as telas da página desenhadas pelo motor.
use super::{GRAFICOS, carga, enviar};
use crate::carga::Pedido;
use crate::povo::Chave;
use crate::ser::{SerPronto, imagem};
use contratos::pagina::DoMotor;
use contratos::saguao::{Ficha, ParaSaguao};
use saguao::Figura;
use std::cell::RefCell;
use web_sys::OffscreenCanvas;

type Pedido3d = (ParaSaguao, Option<OffscreenCanvas>);

thread_local! {
    /// O que a página pediu enquanto a placa voltava de uma queda.
    static FILA: RefCell<Vec<Pedido3d>> = const { RefCell::new(Vec::new()) };
}

/// Guarda para depois; de cada tela, só a última câmera, e gesto velho não vale.
fn esperar(recado: ParaSaguao, tela: Option<OffscreenCanvas>) {
    FILA.with_borrow_mut(|f| match &recado {
        ParaSaguao::Toque { .. } | ParaSaguao::Roda { .. } => {}
        ParaSaguao::Cenario { tela: nova, .. } => {
            f.retain(|(r, _)| !matches!(r, ParaSaguao::Cenario { tela, .. } if tela == nova));
            f.push((recado, tela));
        }
        _ => f.push((recado, tela)),
    });
}

pub(super) fn atender_a_fila() {
    for (recado, tela) in FILA.take() {
        receber(recado, tela);
    }
}

/// Um recado das telas; `tela` vem junto só de `telaNova`.
pub(super) fn receber(recado: ParaSaguao, tela: Option<OffscreenCanvas>) {
    if GRAFICOS.with_borrow(Option::is_none) {
        esperar(recado, tela);
        return;
    }
    GRAFICOS.with_borrow_mut(|g| {
        let Some(g) = g else { return };
        match &recado {
            ParaSaguao::TelaNova { tela: id, .. } => {
                if let Some(c) = tela
                    && let Err(e) = g.superficies.ligar(*id, c)
                {
                    log::warn!("tela {id}: {e}");
                }
            }
            ParaSaguao::TelaFechada { tela: id } => g.superficies.desligar(*id),
            _ => {}
        }
        g.saguao.receber(recado);
    });
}

/// Uma vez por quadro: pede os corpos, anda, avisa e desenha as telas que mudaram.
pub(super) fn quadro(dt: f32) {
    let mut pedidos = Vec::new();
    let mut eventos = Vec::new();
    GRAFICOS.with_borrow_mut(|g| {
        let Some(g) = g else { return };
        pedidos = g.saguao.pedidos();
        g.saguao.avancar(dt);
        eventos = g.saguao.eventos();
        g.superficies.desenhar(&g.placa, &mut g.saguao);
    });
    for ficha in pedidos {
        carga::pedir_a_carga(Pedido::Ser {
            chave: Chave::Saguao(ficha),
        });
    }
    for recado in eventos {
        enviar(&DoMotor::Saguao { recado });
    }
}

pub(super) fn chegou(ficha: Ficha, ser: Option<SerPronto>) {
    let figura = ser.map(|ser| {
        let texturas = ser
            .texturas
            .iter()
            .filter_map(|(nome, t)| Some((nome.clone(), imagem(t)?)))
            .collect();
        Figura {
            aparencia: ser.aparencia(),
            texturas,
        }
    });
    GRAFICOS.with_borrow_mut(|g| {
        let Some(g) = g else { return };
        match figura {
            Some(f) => g.saguao.entregar(ficha, f),
            None => g.saguao.falhou(ficha),
        }
    });
}
