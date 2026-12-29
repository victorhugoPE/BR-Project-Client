//! No navegador (wgpu 31) soltar um `Buffer` ou uma `Texture` não libera nada: só `destroy()`,
//! senão a memória espera o coletor. Quem é o único dono de um recurso o guarda em [`Dono`].
use std::ops::Deref;

pub trait Liberavel {
    fn liberar(&self);
}

impl Liberavel for wgpu::Buffer {
    fn liberar(&self) {
        self.destroy();
    }
}

impl Liberavel for wgpu::Texture {
    fn liberar(&self) {
        self.destroy();
    }
}

/// Libera o recurso ao ser solto. Não usar em nada compartilhado, nem soltar no meio da
/// gravação de um quadro que o usa (depois do `submit` pode).
#[derive(Debug)]
pub struct Dono<T: Liberavel>(T);

impl<T: Liberavel> From<T> for Dono<T> {
    fn from(recurso: T) -> Self {
        Self(recurso)
    }
}

impl<T: Liberavel> Deref for Dono<T> {
    type Target = T;
    fn deref(&self) -> &T {
        &self.0
    }
}

impl<T: Liberavel> Drop for Dono<T> {
    fn drop(&mut self) {
        self.0.liberar();
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use std::cell::Cell;
    use std::rc::Rc;

    struct Conta(Rc<Cell<u32>>);
    impl Liberavel for Conta {
        fn liberar(&self) {
            self.0.set(self.0.get() + 1);
        }
    }

    #[test]
    fn libera_uma_vez_ao_soltar() {
        let n = Rc::new(Cell::new(0));
        let lista = vec![Dono::from(Conta(n.clone())), Dono::from(Conta(n.clone()))];
        assert_eq!(n.get(), 0);
        drop(lista);
        assert_eq!(n.get(), 2);
    }
}
