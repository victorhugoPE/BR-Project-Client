//! O KTX2 do formato da placa (`x.bc7.ktx2`) herda a versão do `x.ktx2` listado, como no cliente anterior
//! (`native-ktx2.js`); sem isso ele não entra no cache e desce de novo a cada recarga.
#![allow(clippy::unwrap_used)]

use arquivos::cache::CacheMemoria;
use arquivos::pacote::Solta;
use arquivos::{Arquivos, Cancelamento, Perfil, PerfilRede, Prioridade, Resposta, Transporte};
use futures_util::future::{FutureExt, LocalBoxFuture};
use std::cell::RefCell;
use std::rc::Rc;

#[derive(Clone, Default)]
struct Falso(Rc<RefCell<Vec<String>>>);

impl Transporte for Falso {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, arquivos::Erro>> {
        self.0.borrow_mut().push(url.to_string());
        let corpo = match url {
            "/scene-index.bc7.json" => {
                r#"{"package_id":"p","encryption":{"alg":"AES-256-GCM","iv_bytes":12,"tag_bytes":16},
                    "scenes":{"1_1":{"manifest":"/m.json"}}}"#
            }
            "/m.json" => {
                r#"{"tile":"1_1","files":{"chao.ktx2":{"bytes":1,"v":"abc"}},
                    "ktx2":{"runtime_assets":[],"chunks":[]}}"#
            }
            _ => "",
        };
        let status = if corpo.is_empty() { 404 } else { 200 };
        let corpo = corpo.as_bytes().to_vec().into();
        async move { Ok(Resposta { status, corpo }) }.boxed_local()
    }

    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

#[test]
fn o_irmao_leva_a_versao_do_listado() {
    let falso = Falso::default();
    let arquivos = Arquivos::novo(
        falso.clone(),
        Rc::new(CacheMemoria::default()),
        Perfil::Bc7,
        PerfilRede::default(),
    );
    let c = Cancelamento::novo();
    futures_executor::block_on(async {
        arquivos
            .pacote
            .abrir_cena("1_1", Prioridade::P0, &c)
            .await
            .unwrap();
        let nome = "/scenes/1_1/chao.ktx2";
        let onde = Solta {
            ktx2: Some(nome),
            png: None,
            irmao: true,
            srgb: true,
        };
        let _ = arquivos
            .pacote
            .textura_solta(nome, onde, Prioridade::P0, &c)
            .await;
    });
    let pedidos = falso.0.borrow();
    assert!(
        pedidos
            .iter()
            .any(|u| u == "/scenes/1_1/chao.bc7.ktx2?v=abc"),
        "{pedidos:?}"
    );
}
