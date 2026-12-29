//! Cancelamento quando o jogador já foi embora. Largar o future é o que cancela de fato.
use crate::erro::Erro;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::future::{Future, poll_fn};
use std::pin::pin;
use std::rc::Rc;
use std::task::{Poll, Waker};

#[derive(Default)]
struct Estado {
    feito: Cell<bool>,
    proxima: Cell<u64>,
    /// Uma por `correr` em andamento: quem termina ou é largado tira a sua.
    esperas: RefCell<HashMap<u64, Waker>>,
}

struct Espera<'a> {
    estado: &'a Estado,
    senha: u64,
}

impl Drop for Espera<'_> {
    fn drop(&mut self) {
        self.estado.esperas.borrow_mut().remove(&self.senha);
    }
}

#[derive(Clone, Default)]
pub struct Cancelamento(Rc<Estado>);

impl Cancelamento {
    #[must_use]
    pub fn novo() -> Self {
        Self::default()
    }

    pub fn cancelar(&self) {
        self.0.feito.set(true);
        for (_, w) in self.0.esperas.take() {
            w.wake();
        }
    }

    #[must_use]
    pub fn cancelado(&self) -> bool {
        self.0.feito.get()
    }

    pub fn conferir(&self) -> Result<(), Erro> {
        if self.cancelado() {
            Err(Erro::Cancelado)
        } else {
            Ok(())
        }
    }

    /// Roda `f` até o fim, ou larga e devolve `Cancelado`.
    pub async fn correr<T>(&self, f: impl Future<Output = Result<T, Erro>>) -> Result<T, Erro> {
        let mut f = pin!(f);
        self.0.proxima.set(self.0.proxima.get() + 1);
        let espera = Espera {
            estado: &self.0,
            senha: self.0.proxima.get(),
        };
        poll_fn(|cx| {
            if self.cancelado() {
                return Poll::Ready(Err(Erro::Cancelado));
            }
            let saida = f.as_mut().poll(cx);
            if saida.is_pending() {
                espera
                    .estado
                    .esperas
                    .borrow_mut()
                    .insert(espera.senha, cx.waker().clone());
            }
            saida
        })
        .await
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use std::task::Context;

    #[test]
    fn quem_termina_ou_e_largado_nao_deixa_espera() {
        let c = Cancelamento::novo();
        let mut cx = Context::from_waker(Waker::noop());
        for _ in 0..100 {
            let mut f = Box::pin(c.correr(std::future::pending::<Result<(), Erro>>()));
            assert!(f.as_mut().poll(&mut cx).is_pending());
        }
        assert!(c.0.esperas.borrow().is_empty());
    }
}
