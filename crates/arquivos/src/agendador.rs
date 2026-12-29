//! Fila única de downloads, com as prioridades e os limites do cliente anterior (`streamer/request-scheduler.js`).
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::future::Future;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll, Waker};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Prioridade {
    /// Trava o jogador: sem isto ele não entra.
    P0,
    /// Completa o mapa atual.
    P1,
    /// Vizinhos.
    P2,
    /// Só adiantando.
    P3,
}

/// Aperto de memória informado pelo programa.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum Pressao {
    #[default]
    Nenhuma,
    /// P2 e P3 não começam.
    Moderada,
    /// Além disso, metade das vagas.
    Critica,
}

/// Aparelho e rede, informados pelo programa.
#[derive(Debug, Clone, Copy, Default)]
pub struct Perfil {
    pub celular: bool,
    /// HTTP/2 ou 3.
    pub multiplexado: bool,
    /// Economia de dados ou 3G para baixo.
    pub restrita: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limites {
    pub total: usize,
    /// Teto de P2+P3 somados.
    pub fundo: usize,
    pub bytes_no_ar: u64,
}

const MB: u64 = 1024 * 1024;
/// Enquanto um P0 deste tamanho desce, P2/P3 não começam.
const P0_GRANDE: u64 = 4 * MB;

impl Limites {
    #[must_use]
    pub fn de(p: Perfil) -> Self {
        let mut total = match (p.multiplexado, p.celular) {
            (true, false) => 12,
            _ => 6,
        };
        let mut fundo = if p.celular || !p.multiplexado { 2 } else { 4 };
        if p.restrita {
            total = total.min(3);
            fundo = 1;
        }
        Self {
            total,
            fundo,
            bytes_no_ar: if p.celular { 16 * MB } else { 64 * MB },
        }
    }
}

#[derive(Debug)]
struct Item {
    prioridade: Prioridade,
    bytes: u64,
    ativo: bool,
    conta_no_fundo: bool,
    espera: Option<Waker>,
}

#[derive(Debug)]
struct Estado {
    limites: Limites,
    filas: [VecDeque<u64>; 4],
    itens: HashMap<u64, Item>,
    proxima: u64,
    ativos: usize,
    fundo: usize,
    bytes: u64,
    p0_grandes: usize,
    pressao: Pressao,
}

impl Estado {
    fn pode(&self, id: u64) -> bool {
        let Some(i) = self.itens.get(&id) else {
            return false;
        };
        let de_fundo = i.prioridade >= Prioridade::P2;
        let teto = if self.p0_grandes > 0 || self.pressao > Pressao::Nenhuma {
            0
        } else {
            self.limites.fundo
        };
        let total = if self.pressao == Pressao::Critica {
            (self.limites.total / 2).max(1)
        } else {
            self.limites.total
        };
        self.ativos < total
            && !(de_fundo && self.fundo >= teto)
            && !(self.ativos > 0 && self.bytes + i.bytes > self.limites.bytes_no_ar)
    }

    fn bombear(&mut self) {
        'fora: loop {
            for nivel in 0..4 {
                let Some(&id) = self.filas[nivel].front() else {
                    continue;
                };
                if self.pode(id) {
                    self.filas[nivel].pop_front();
                    self.comecar(id);
                    continue 'fora;
                }
                // Primeiro plano travado segura tudo o que vem atrás.
                if nivel < 2 {
                    break;
                }
            }
            break;
        }
    }

    fn comecar(&mut self, id: u64) {
        let Some(i) = self.itens.get_mut(&id) else {
            return;
        };
        i.ativo = true;
        i.conta_no_fundo = i.prioridade >= Prioridade::P2;
        self.ativos += 1;
        self.fundo += usize::from(i.conta_no_fundo);
        self.bytes += i.bytes;
        self.p0_grandes += usize::from(i.prioridade == Prioridade::P0 && i.bytes > P0_GRANDE);
        if let Some(w) = i.espera.take() {
            w.wake();
        }
    }

    fn sair(&mut self, id: u64) {
        let Some(i) = self.itens.remove(&id) else {
            return;
        };
        if i.ativo {
            self.ativos -= 1;
            self.fundo -= usize::from(i.conta_no_fundo);
            self.bytes -= i.bytes;
            self.p0_grandes -= usize::from(i.prioridade == Prioridade::P0 && i.bytes > P0_GRANDE);
        } else {
            for f in &mut self.filas {
                f.retain(|x| *x != id);
            }
        }
        self.bombear();
    }
}

#[derive(Clone)]
pub struct Fila(Rc<RefCell<Estado>>);

impl Fila {
    #[must_use]
    pub fn nova(limites: Limites) -> Self {
        Self(Rc::new(RefCell::new(Estado {
            limites,
            filas: Default::default(),
            itens: HashMap::new(),
            proxima: 0,
            ativos: 0,
            fundo: 0,
            bytes: 0,
            p0_grandes: 0,
            pressao: Pressao::Nenhuma,
        })))
    }

    /// Entra na fila. O future termina quando chega a vez; largar a `Vaga` devolve o lugar.
    #[must_use]
    pub fn entrar(&self, prioridade: Prioridade, bytes: u64) -> Vaga {
        let mut e = self.0.borrow_mut();
        e.proxima += 1;
        let id = e.proxima;
        e.itens.insert(
            id,
            Item {
                prioridade,
                bytes,
                ativo: false,
                conta_no_fundo: false,
                espera: None,
            },
        );
        e.filas[prioridade as usize].push_back(id);
        e.bombear();
        Vaga {
            fila: self.clone(),
            id,
        }
    }

    pub fn pressao(&self, pressao: Pressao) {
        let mut e = self.0.borrow_mut();
        e.pressao = pressao;
        e.bombear();
    }

    /// Alguém com mais pressa passou a querer o mesmo arquivo.
    pub fn promover(&self, id: u64, para: Prioridade) {
        let mut e = self.0.borrow_mut();
        let Some(i) = e.itens.get_mut(&id) else {
            return;
        };
        if para >= i.prioridade {
            return;
        }
        let (de, ativo, contava) = (i.prioridade, i.ativo, i.conta_no_fundo);
        i.prioridade = para;
        if ativo {
            if contava && para < Prioridade::P2 {
                i.conta_no_fundo = false;
                e.fundo -= 1;
            }
            // O contador de P0 grande segue a prioridade para `sair` fechar a conta.
            let grande = e.itens.get(&id).is_some_and(|i| i.bytes > P0_GRANDE);
            e.p0_grandes += usize::from(para == Prioridade::P0 && grande);
        } else {
            e.filas[de as usize].retain(|x| *x != id);
            e.filas[para as usize].push_back(id);
        }
        e.bombear();
    }

    #[must_use]
    pub fn ativos(&self) -> usize {
        self.0.borrow().ativos
    }
}

pub struct Vaga {
    fila: Fila,
    id: u64,
}

impl Vaga {
    #[must_use]
    pub fn senha(&self) -> u64 {
        self.id
    }

    #[must_use]
    pub fn ativa(&self) -> bool {
        self.fila
            .0
            .borrow()
            .itens
            .get(&self.id)
            .is_some_and(|i| i.ativo)
    }

    /// Espera a vez sem abrir mão da vaga.
    pub fn vez(&self) -> Vez<'_> {
        Vez(self)
    }
}

pub struct Vez<'a>(&'a Vaga);

impl Future for Vez<'_> {
    type Output = ();
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        let mut e = self.0.fila.0.borrow_mut();
        match e.itens.get_mut(&self.0.id) {
            Some(i) if !i.ativo => {
                i.espera = Some(cx.waker().clone());
                Poll::Pending
            }
            _ => Poll::Ready(()),
        }
    }
}

impl Drop for Vaga {
    fn drop(&mut self) {
        self.fila.0.borrow_mut().sair(self.id);
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn tabela_de_concorrencia_do_referencia() {
        let l = |celular, multiplexado, restrita| {
            let l = Limites::de(Perfil {
                celular,
                multiplexado,
                restrita,
            });
            (l.total, l.fundo)
        };
        assert_eq!(l(false, true, false), (12, 4));
        assert_eq!(l(true, true, false), (6, 2));
        assert_eq!(l(false, false, false), (6, 2));
        assert_eq!(l(true, true, true), (3, 1));
    }

    fn fila(total: usize, fundo: usize) -> Fila {
        Fila::nova(Limites {
            total,
            fundo,
            bytes_no_ar: 16 * MB,
        })
    }

    #[test]
    fn p0_passa_na_frente_e_fundo_tem_teto() {
        let f = fila(2, 1);
        let a = f.entrar(Prioridade::P1, 0);
        let b = f.entrar(Prioridade::P1, 0);
        let c = f.entrar(Prioridade::P3, 0);
        let d = f.entrar(Prioridade::P0, 0);
        assert!(a.ativa() && b.ativa() && !c.ativa() && !d.ativa());
        drop(a);
        assert!(d.ativa() && !c.ativa());
        drop(b);
        assert!(c.ativa());
        let e = f.entrar(Prioridade::P2, 0);
        assert!(!e.ativa(), "fundo já está no teto");
        f.promover(e.senha(), Prioridade::P0);
        drop(d);
        assert!(e.ativa());
    }

    #[test]
    fn aperto_de_memoria_para_o_fundo_e_corta_vagas() {
        let f = fila(4, 2);
        f.pressao(Pressao::Critica);
        let a = f.entrar(Prioridade::P0, 0);
        let b = f.entrar(Prioridade::P0, 0);
        let c = f.entrar(Prioridade::P0, 0);
        let d = f.entrar(Prioridade::P2, 0);
        assert!(a.ativa() && b.ativa() && !c.ativa() && !d.ativa());
        f.pressao(Pressao::Moderada);
        assert!(c.ativa() && !d.ativa());
        f.pressao(Pressao::Nenhuma);
        assert!(d.ativa());
    }

    #[test]
    fn largar_quem_espera_tira_da_fila() {
        let f = fila(1, 1);
        let a = f.entrar(Prioridade::P0, 0);
        let b = f.entrar(Prioridade::P0, 0);
        let c = f.entrar(Prioridade::P0, 0);
        drop(b);
        drop(a);
        assert!(c.ativa());
        assert_eq!(f.ativos(), 1);
    }

    #[test]
    fn p0_grande_segura_o_fundo_e_o_teto_de_bytes_vale() {
        let f = fila(6, 2);
        let grande = f.entrar(Prioridade::P0, 5 * MB);
        let fundo = f.entrar(Prioridade::P2, 0);
        assert!(!fundo.ativa());
        let pesado = f.entrar(Prioridade::P0, 12 * MB);
        assert!(!pesado.ativa(), "passaria de 16 MB no ar");
        drop(grande);
        assert!(pesado.ativa());
    }
}
