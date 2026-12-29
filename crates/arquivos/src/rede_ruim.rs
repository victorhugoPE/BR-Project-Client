//! Internet de celular ruim: queda no meio, versões que não vieram, cancelamento de um mapa
//! enquanto outro espera o mesmo arquivo.
#![allow(clippy::unwrap_used)]
use crate::agendador::Perfil as PerfilRede;
use crate::cache::CacheMemoria;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::transporte::{Resposta, Transporte};
use crate::{Arquivos, Perfil, Prioridade};
use futures_executor::{LocalPool, block_on};
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use futures_util::task::LocalSpawnExt;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

#[derive(Default)]
struct Estado {
    /// Relógio de mentira: só anda quando alguém dorme.
    agora: Cell<u32>,
    /// A rede está caída antes desta hora.
    volta_em: Cell<u32>,
    /// Enquanto ligado, os pedidos ficam no ar até `soltar`.
    segurar: Cell<bool>,
    pedidos: RefCell<Vec<String>>,
    presos: RefCell<HashMap<String, futures_channel::oneshot::Sender<()>>>,
    /// Pedidos abortados antes de terminar.
    abortados: RefCell<Vec<String>>,
}

#[derive(Clone, Default)]
struct Instavel(Rc<Estado>);

struct NoAr(Rc<Estado>, String, bool);

impl Drop for NoAr {
    fn drop(&mut self) {
        if !self.2 {
            self.0.abortados.borrow_mut().push(self.1.clone());
        }
    }
}

impl Instavel {
    fn soltar(&self) {
        for (_, t) in self.0.presos.take() {
            let _ = t.send(());
        }
    }

    fn vezes(&self, url: &str) -> usize {
        self.0.pedidos.borrow().iter().filter(|p| *p == url).count()
    }
}

impl Transporte for Instavel {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        self.0.pedidos.borrow_mut().push(url.to_string());
        if self.0.agora.get() < self.0.volta_em.get() {
            let e = Erro::Rede {
                url: url.to_string(),
                detalhe: "caiu".into(),
            };
            return async { Err(e) }.boxed_local();
        }
        let corpo: &[u8] = if url == "/asset-versions.json" {
            br#"{"/gamedata/a.json":"abc"}"#
        } else {
            b"{}"
        };
        let r = Resposta {
            status: 200,
            corpo: corpo.into(),
        };
        let espera = self.0.segurar.get().then(|| {
            let (t, r) = futures_channel::oneshot::channel();
            self.0.presos.borrow_mut().insert(url.to_string(), t);
            r
        });
        let no_ar = NoAr(self.0.clone(), url.to_string(), false);
        async move {
            if let Some(e) = espera {
                let _ = e.await;
            }
            // O valor inteiro tem de morar no future: é ele que avisa se for largado.
            let mut no_ar = no_ar;
            no_ar.2 = true;
            Ok(r)
        }
        .boxed_local()
    }

    fn dormir(&self, ms: u32) -> LocalBoxFuture<'static, ()> {
        self.0.agora.set(self.0.agora.get() + ms);
        async {}.boxed_local()
    }
}

fn abrir(f: &Instavel) -> Rc<Arquivos<Instavel>> {
    Rc::new(Arquivos::novo(
        f.clone(),
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        PerfilRede {
            celular: true,
            multiplexado: true,
            restrita: false,
        },
    ))
}

#[test]
fn queda_de_cinco_segundos_nao_derruba_o_arquivo() {
    let f = Instavel::default();
    f.0.volta_em.set(5000);
    let a = abrir(&f);
    let c = Cancelamento::novo();
    block_on(a.pacote.arquivo("/x", Prioridade::P0, &c)).unwrap();
}

#[test]
fn versoes_que_falharam_sao_pedidas_de_novo() {
    let f = Instavel::default();
    f.0.volta_em.set(u32::MAX);
    let a = abrir(&f);
    let c = Cancelamento::novo();
    block_on(a.pacote.versoes(&c));
    f.0.volta_em.set(0);
    block_on(a.pacote.versoes(&c));
    block_on(a.pacote.arquivo("/gamedata/a.json", Prioridade::P0, &c)).unwrap();
    assert_eq!(f.vezes("/gamedata/a.json?v=abc"), 1);
}

/// Dois mapas pedem um arquivo em comum e um próprio cada; só o primeiro é cancelado.
#[test]
fn cancelar_um_mapa_aborta_so_o_que_ninguem_mais_espera() {
    let f = Instavel::default();
    f.0.segurar.set(true);
    let a = abrir(&f);
    let mut pool = LocalPool::new();
    let (c1, c2) = (Cancelamento::novo(), Cancelamento::novo());
    let fins = Rc::new(RefCell::new(Vec::new()));
    for (url, c) in [
        ("/comum", &c1),
        ("/so-um", &c1),
        ("/comum", &c2),
        ("/so-dois", &c2),
    ] {
        let (a, c, fins) = (a.clone(), c.clone(), fins.clone());
        pool.spawner()
            .spawn_local(async move {
                let r = a.pacote.arquivo(url, Prioridade::P0, &c).await;
                fins.borrow_mut().push((url, r.is_ok()));
            })
            .unwrap();
    }
    pool.run_until_stalled();
    c1.cancelar();
    pool.run_until_stalled();
    assert_eq!(*f.0.abortados.borrow(), ["/so-um"]);
    f.soltar();
    pool.run_until_stalled();
    let mut certos: Vec<_> = fins.borrow().iter().filter(|x| x.1).map(|x| x.0).collect();
    certos.sort_unstable();
    assert_eq!(certos, ["/comum", "/so-dois"]);
    assert_eq!(f.vezes("/comum"), 1);

    c2.cancelar();
}

#[test]
fn o_ultimo_a_desistir_aborta_o_download() {
    let f = Instavel::default();
    f.0.segurar.set(true);
    let a = abrir(&f);
    let mut pool = LocalPool::new();
    let cs = [Cancelamento::novo(), Cancelamento::novo()];
    for c in &cs {
        let (a, c) = (a.clone(), c.clone());
        pool.spawner()
            .spawn_local(async move {
                let _ = a.pacote.arquivo("/comum", Prioridade::P0, &c).await;
            })
            .unwrap();
    }
    pool.run_until_stalled();
    cs[0].cancelar();
    pool.run_until_stalled();
    assert!(f.0.abortados.borrow().is_empty());
    cs[1].cancelar();
    pool.run_until_stalled();
    assert_eq!(*f.0.abortados.borrow(), ["/comum"]);
}
