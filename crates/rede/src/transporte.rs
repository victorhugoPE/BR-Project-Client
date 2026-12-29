//! O fio. Quem implementa descarta, ao fechar, tudo o que era do socket antigo.
use std::collections::VecDeque;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EventoTransporte {
    Abriu,
    Texto(String),
    Fechou,
    Erro,
}

pub trait Transporte {
    fn abrir(&mut self, url: &str);
    /// Falso se o socket não está aberto.
    fn enviar(&mut self, texto: &str) -> bool;
    fn fechar(&mut self);
    fn proximo(&mut self) -> Option<EventoTransporte>;
}

/// Transporte em memória, para testes.
#[derive(Debug, Default)]
pub struct Memoria {
    pub url: String,
    pub aberto: bool,
    pub enviados: Vec<String>,
    fila: VecDeque<EventoTransporte>,
}

impl Memoria {
    pub fn chega(&mut self, e: EventoTransporte) {
        match e {
            EventoTransporte::Abriu => self.aberto = true,
            EventoTransporte::Fechou => self.aberto = false,
            _ => {}
        }
        self.fila.push_back(e);
    }

    pub fn texto(&mut self, t: &str) {
        self.chega(EventoTransporte::Texto(t.to_owned()));
    }
}

impl Transporte for Memoria {
    fn abrir(&mut self, url: &str) {
        url.clone_into(&mut self.url);
    }

    fn enviar(&mut self, texto: &str) -> bool {
        if self.aberto {
            self.enviados.push(texto.to_owned());
        }
        self.aberto
    }

    fn fechar(&mut self) {
        self.aberto = false;
        self.fila.clear();
    }

    fn proximo(&mut self) -> Option<EventoTransporte> {
        self.fila.pop_front()
    }
}
