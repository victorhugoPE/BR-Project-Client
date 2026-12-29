//! Prazo de inatividade: o que conta é o silêncio, não o tempo total. Num celular lento um
//! chunk de 4 MB ou um pacote de 15 MB leva minutos, chegando o tempo todo.
use super::Parte;

/// O temporizador que aborta o pedido quando dispara.
pub trait Relogio {
    fn armar(&mut self, ms: u32);
    fn desarmar(&mut self);
}

/// Armado ao nascer e desarmado quando largado.
pub struct Prazo<R: Relogio> {
    relogio: R,
    ms: u32,
}

impl<R: Relogio> Prazo<R> {
    #[must_use]
    pub fn novo(mut relogio: R, ms: u32) -> Self {
        relogio.armar(ms);
        Self { relogio, ms }
    }

    /// Chegou alguma coisa: o prazo recomeça.
    pub fn rearmar(&mut self) {
        self.relogio.desarmar();
        self.relogio.armar(self.ms);
    }
}

impl<R: Relogio> Drop for Prazo<R> {
    fn drop(&mut self) {
        self.relogio.desarmar();
    }
}

/// Lê um corpo pedaço a pedaço, avisando `parte`. `proximo` acrescenta o pedaço seguinte ao
/// fim de `corpo` e devolve `false` quando acabou.
pub async fn ler_corpo<R: Relogio, E>(
    prazo: &mut Prazo<R>,
    mut proximo: impl AsyncFnMut(&mut Vec<u8>) -> Result<bool, E>,
    mut corpo: Vec<u8>,
    parte: Option<&Parte>,
) -> Result<Vec<u8>, E> {
    loop {
        let inicio = corpo.len();
        if !proximo(&mut corpo).await? {
            return Ok(corpo);
        }
        prazo.rearmar();
        if let Some(parte) = parte {
            parte(&corpo[inicio..]);
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use futures_executor::block_on;
    use std::cell::Cell;
    use std::rc::Rc;

    #[derive(Clone, Default)]
    struct Falso {
        agora: Rc<Cell<u64>>,
        dispara: Rc<Cell<Option<u64>>>,
    }

    impl Relogio for Falso {
        fn armar(&mut self, ms: u32) {
            self.dispara.set(Some(self.agora.get() + u64::from(ms)));
        }
        fn desarmar(&mut self) {
            self.dispara.set(None);
        }
    }

    impl Falso {
        /// Passa `ms`; `Err` se o temporizador disparou no caminho (o `fetch` abortaria).
        fn passar(&self, ms: u64) -> Result<(), &'static str> {
            self.agora.set(self.agora.get() + ms);
            match self.dispara.get() {
                Some(d) if d <= self.agora.get() => Err("abortado"),
                _ => Ok(()),
            }
        }
    }

    fn ler(f: &Falso, esperas: &[u64]) -> Result<Vec<u8>, &'static str> {
        let mut prazo = Prazo::novo(f.clone(), 45_000);
        let mut resto = esperas.iter();
        block_on(ler_corpo(
            &mut prazo,
            async |corpo: &mut Vec<u8>| {
                let Some(&ms) = resto.next() else {
                    return Ok(false);
                };
                f.passar(ms)?;
                corpo.push(1);
                Ok(true)
            },
            Vec::new(),
            None,
        ))
    }

    #[test]
    fn download_lento_que_nao_para_termina() {
        let f = Falso::default();
        assert_eq!(ler(&f, &[10_000; 100]).unwrap().len(), 100);
        assert_eq!(f.agora.get(), 1_000_000);
        assert_eq!(f.dispara.get(), None, "temporizador esquecido");
    }

    #[test]
    fn silencio_alem_do_prazo_aborta() {
        let f = Falso::default();
        assert_eq!(ler(&f, &[1000, 44_999, 45_000]), Err("abortado"));
        assert_eq!(f.dispara.get(), None);
    }
}
