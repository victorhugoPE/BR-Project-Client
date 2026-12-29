use super::*;
use crate::cache::CacheMemoria;
use crate::transporte::Resposta;
use crate::{Perfil, PerfilRede};
use futures_executor::block_on;
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

/// Servidor de mentira: só existe o que está na tabela (sem o `?v=`).
#[derive(Clone, Default)]
struct Pasta {
    arquivos: Rc<HashMap<&'static str, &'static str>>,
    pedidos: Rc<RefCell<Vec<String>>>,
}

impl Transporte for Pasta {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        self.pedidos.borrow_mut().push(url.to_string());
        let achado = self.arquivos.get(url.split('?').next().unwrap_or(url));
        let r = Resposta {
            status: if achado.is_some() { 200 } else { 404 },
            corpo: Bytes::from_static(achado.map_or(b"", |a| a.as_bytes())),
        };
        async move { Ok(r) }.boxed_local()
    }

    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

fn abrir(arquivos: &[(&'static str, &'static str)]) -> (Arquivos<Pasta>, Pasta) {
    let pasta = Pasta {
        arquivos: Rc::new(arquivos.iter().copied().collect()),
        ..Pasta::default()
    };
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let cache = Rc::new(CacheMemoria::default());
    let a = Arquivos::novo(pasta.clone(), cache, Perfil::Astc, rede);
    (a, pasta)
}

const DO_ANTERIOR: (&str, &str) = (
    "/fx-ktx2/manifest.json",
    r#"{"format":"elbera-ktx2-fx-manifest","entries":{"/native_utx/P/velha":{"path":"fx/P/velha.ktx2","v":"1"}}}"#,
);
const DOS_MAPAS: (&str, &str) = (
    "/rs/dados/emissores/recursos/manifest.json",
    r#"{"format":"elbera-ktx2-fx-manifest","entries":{
        "/native_utx/P/velha":{"path":"fx/P/outra.ktx2","v":"2"},
        "/native_utx/P/nova":{"path":"fx/P/nova.ktx2","v":"3"}}}"#,
);

#[test]
fn mapa_sem_emissores_nao_e_erro() {
    let (a, _) = abrir(&[("/rs/dados/emissores/21_19.json", "{}")]);
    let c = Cancelamento::novo();
    assert!(
        block_on(a.emissores_do_mapa("21_19", &c))
            .unwrap()
            .is_some()
    );
    assert!(block_on(a.emissores_do_mapa("1_1", &c)).unwrap().is_none());
}

#[test]
fn malhas_so_valem_com_o_par_inteiro() {
    let (a, _) = abrir(&[
        ("/rs/dados/emissores/recursos/emissores-malhas.json", "j"),
        ("/rs/dados/emissores/recursos/emissores-malhas.bin", "b"),
        (
            "/rs/dados/emissores/recursos/emissores-malhas-vert.json",
            "j",
        ),
    ]);
    let c = Cancelamento::novo();
    let par = block_on(a.malhas_dos_emissores("emissores-malhas", &c)).unwrap();
    assert_eq!(par, Some((Bytes::from("j"), Bytes::from("b"))));
    let vert = block_on(a.malhas_dos_emissores("emissores-malhas-vert", &c)).unwrap();
    assert!(vert.is_none());
}

#[test]
fn textura_vem_do_manifesto_do_referencia_e_so_na_falta_do_novo() {
    let (a, pasta) = abrir(&[
        DO_ANTERIOR,
        DOS_MAPAS,
        ("/fx-ktx2/fx/P/velha.astc.ktx2", "velha"),
        ("/rs/dados/emissores/recursos/fx/P/nova.astc.ktx2", "nova"),
    ]);
    let c = Cancelamento::novo();
    let pedir = |n| block_on(a.ktx2_de_efeito(n, Prioridade::P1, &c));
    assert_eq!(pedir("P/velha").unwrap(), "velha");
    assert!(
        !pasta
            .pedidos
            .borrow()
            .iter()
            .any(|u| u.starts_with("/rs/dados/emissores"))
    );
    assert_eq!(pedir("P/nova").unwrap(), "nova");
    assert!(matches!(pedir("P/nenhuma"), Err(Erro::NaoEncontrado(_))));
}

#[test]
fn sem_os_dados_novos_a_textura_que_falta_segue_como_antes() {
    let (a, _) = abrir(&[DO_ANTERIOR]);
    let c = Cancelamento::novo();
    let r = block_on(a.ktx2_de_efeito("P/nova", Prioridade::P1, &c));
    assert!(matches!(r, Err(Erro::NaoEncontrado(_))), "{r:?}");
}
