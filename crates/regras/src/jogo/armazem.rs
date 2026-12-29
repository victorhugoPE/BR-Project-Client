//! Os seres, em vetor contínuo, com a aparência como veio na última mensagem.
use crate::corpo::Corpo;
use rede::mensagem::{Jogador, Npc, Personagem};
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq)]
pub enum Aparencia {
    Eu(Box<Personagem>),
    Jogador(Box<Jogador>),
    Npc(Box<Npc>),
}

#[derive(Debug, Default)]
pub(crate) struct Armazem {
    pub lista: Vec<Corpo>,
    indice: HashMap<i32, usize>,
    aparencias: HashMap<i32, Aparencia>,
}

impl Armazem {
    pub fn indice(&self, id: i32) -> Option<usize> {
        self.indice.get(&id).copied()
    }

    pub fn ver(&self, id: i32) -> Option<&Corpo> {
        self.indice(id).and_then(|i| self.lista.get(i))
    }

    pub fn mudar(&mut self, id: i32) -> Option<&mut Corpo> {
        let i = self.indice(id)?;
        self.lista.get_mut(i)
    }

    pub fn aparencia(&self, id: i32) -> Option<&Aparencia> {
        self.aparencias.get(&id)
    }

    pub fn aparencia_mut(&mut self, id: i32) -> Option<&mut Aparencia> {
        self.aparencias.get_mut(&id)
    }

    pub fn vestir(&mut self, id: i32, a: Aparencia) {
        self.aparencias.insert(id, a);
    }

    pub fn colocar(&mut self, c: Corpo) {
        match self.indice(c.id) {
            Some(i) => self.lista[i] = c,
            None => {
                self.indice.insert(c.id, self.lista.len());
                self.lista.push(c);
            }
        }
    }

    pub fn tirar(&mut self, id: i32) {
        self.aparencias.remove(&id);
        let Some(i) = self.indice.remove(&id) else {
            return;
        };
        self.lista.swap_remove(i);
        if let Some(c) = self.lista.get(i) {
            self.indice.insert(c.id, i);
        }
    }

    pub fn limpar(&mut self) {
        self.lista.clear();
        self.indice.clear();
        self.aparencias.clear();
    }
}
