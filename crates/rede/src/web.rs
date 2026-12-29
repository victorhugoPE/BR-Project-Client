//! `WebSocket` do navegador, utilizável dentro de um Worker.
use crate::transporte::{EventoTransporte, Transporte};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;
use wasm_bindgen::JsCast;
use wasm_bindgen::closure::Closure;
use web_sys::{Event, MessageEvent, WebSocket};

type Fila = Rc<RefCell<VecDeque<EventoTransporte>>>;

struct Ligacao {
    ws: WebSocket,
    _ao_abrir: Closure<dyn FnMut(Event)>,
    _ao_fechar: Closure<dyn FnMut(Event)>,
    _ao_errar: Closure<dyn FnMut(Event)>,
    _ao_receber: Closure<dyn FnMut(MessageEvent)>,
}

#[derive(Default)]
pub struct SocketWeb {
    ligacao: Option<Ligacao>,
    fila: Fila,
    /// Chamada a cada chegada, para o laço acordar mesmo sem quadros (aba escondida).
    ao_chegar: Option<js_sys::Function>,
}

impl SocketWeb {
    #[must_use]
    pub fn novo(ao_chegar: Option<js_sys::Function>) -> Self {
        Self {
            ligacao: None,
            fila: Fila::default(),
            ao_chegar,
        }
    }

    fn aviso(&self, fila: &Fila, e: EventoTransporte) -> Closure<dyn FnMut(Event)> {
        let (fila, acordar) = (Rc::clone(fila), self.ao_chegar.clone());
        Closure::new(move |_: Event| {
            fila.borrow_mut().push_back(e.clone());
            chamar(acordar.as_ref());
        })
    }
}

fn chamar(f: Option<&js_sys::Function>) {
    if let Some(f) = f {
        // Erro do lado da página não pode derrubar o socket.
        let _ = f.call0(&wasm_bindgen::JsValue::NULL);
    }
}

impl Transporte for SocketWeb {
    fn abrir(&mut self, url: &str) {
        self.fechar();
        self.fila = Fila::default();
        let Ok(ws) = WebSocket::new(url) else {
            let mut fila = self.fila.borrow_mut();
            fila.push_back(EventoTransporte::Erro);
            fila.push_back(EventoTransporte::Fechou);
            return;
        };
        let ao_abrir = self.aviso(&self.fila, EventoTransporte::Abriu);
        let ao_fechar = self.aviso(&self.fila, EventoTransporte::Fechou);
        let ao_errar = self.aviso(&self.fila, EventoTransporte::Erro);
        let (fila, acordar) = (Rc::clone(&self.fila), self.ao_chegar.clone());
        let ao_receber = Closure::<dyn FnMut(MessageEvent)>::new(move |e: MessageEvent| {
            if let Some(t) = e.data().as_string() {
                fila.borrow_mut().push_back(EventoTransporte::Texto(t));
                chamar(acordar.as_ref());
            }
        });
        ws.set_onopen(Some(ao_abrir.as_ref().unchecked_ref()));
        ws.set_onclose(Some(ao_fechar.as_ref().unchecked_ref()));
        ws.set_onerror(Some(ao_errar.as_ref().unchecked_ref()));
        ws.set_onmessage(Some(ao_receber.as_ref().unchecked_ref()));
        self.ligacao = Some(Ligacao {
            ws,
            _ao_abrir: ao_abrir,
            _ao_fechar: ao_fechar,
            _ao_errar: ao_errar,
            _ao_receber: ao_receber,
        });
    }

    fn enviar(&mut self, texto: &str) -> bool {
        self.ligacao.as_ref().is_some_and(|l| {
            l.ws.ready_state() == WebSocket::OPEN && l.ws.send_with_str(texto).is_ok()
        })
    }

    fn fechar(&mut self) {
        if let Some(l) = self.ligacao.take() {
            // Desliga os avisos antes de fechar: o socket velho não fala mais nada.
            l.ws.set_onopen(None);
            l.ws.set_onclose(None);
            l.ws.set_onerror(None);
            l.ws.set_onmessage(None);
            let _ = l.ws.close();
        }
        self.fila.borrow_mut().clear();
    }

    fn proximo(&mut self) -> Option<EventoTransporte> {
        self.fila.borrow_mut().pop_front()
    }
}

impl Drop for SocketWeb {
    fn drop(&mut self) {
        self.fechar();
    }
}
