//! Pacotes de mapa contra um servidor de mentira: os mesmos bytes, e na dúvida o arquivo solto.
#![allow(clippy::unwrap_used)]
use crate::agendador::Perfil as PerfilRede;
use crate::baixador::sha256_hex;
use crate::cache::CacheMemoria;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::pacote::cifra::testes::{CHAVE_JSON, cifrar_com};
use crate::pacote::mapas::Grupo;
use crate::transporte::{Resposta, Transporte};
use crate::{Arquivos, Perfil, Prioridade};
use futures_executor::LocalPool;
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use futures_util::task::LocalSpawnExt;
use ruzstd::encoding::{CompressionLevel, compress_to_vec};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

/// `(nome na cena, conteúdo)`: o que o servidor tem solto. O último é o irmão astc.
const SOLTOS: [(&str, &[u8]); 5] = [
    ("ring.json", b"{\"tile\":\"1_1\"}"),
    ("heightmap.u16", b"alturas alturas"),
    ("textures/m.png", b"mistura"),
    ("decos/textures/g.ktx2", b"basis"),
    ("decos/textures/g.astc.ktx2", b"grama astc"),
];

fn versao(d: &[u8]) -> String {
    sha256_hex(d)[..16].to_string()
}

fn pacote(nomes: &[&str]) -> Vec<u8> {
    let mut itens = Vec::new();
    let mut dados = Vec::new();
    for (nome, d) in SOLTOS.iter().filter(|(n, _)| nomes.contains(n)) {
        let base = if *nome == SOLTOS[4].0 { SOLTOS[3].1 } else { d };
        itens.push(format!(r#"["{nome}",{},"{}"]"#, d.len(), versao(base)));
        dados.extend_from_slice(d);
    }
    let indice = format!(r#"{{"arquivos":[{}]}}"#, itens.join(","));
    let mut v = u32::try_from(indice.len()).unwrap().to_le_bytes().to_vec();
    v.extend(indice.into_bytes());
    v.extend(dados);
    v
}

/// `(item do índice, arquivo cifrado)`.
fn selar(claro: &[u8]) -> (String, Vec<u8>) {
    let original = versao(claro);
    let cifrado = cifrar_com(
        &format!("elbera-z1:{original}"),
        &compress_to_vec(claro, CompressionLevel::Fastest),
    );
    let item = format!(
        r#"["{}",{},{},"{original}"]"#,
        versao(&cifrado),
        cifrado.len(),
        claro.len()
    );
    (item, cifrado)
}

#[derive(Clone, Default)]
struct Falso {
    pedidos: Rc<RefCell<Vec<String>>>,
    /// "", "404", "trocado", "lixo dentro", "indice" (índice ilegível), "sem indice".
    estrago: &'static str,
    /// Nome cujo arquivo foi republicado depois de empacotado.
    mudou: &'static str,
    segura: Rc<Cell<bool>>,
    presos: Rc<RefCell<Vec<futures_channel::oneshot::Sender<()>>>>,
}

impl Falso {
    fn pediu(&self, fim: &str) -> usize {
        let pedidos = self.pedidos.borrow();
        pedidos
            .iter()
            .filter(|u| u.split('?').next().unwrap().ends_with(fim))
            .count()
    }

    fn corpo(&self, url: &str) -> Option<Vec<u8>> {
        let selado = |nomes: &[&str]| match self.estrago {
            "lixo dentro" => selar(b"isto nao e um pacote"),
            _ => selar(&pacote(nomes)),
        };
        let anel = selado(&[SOLTOS[0].0, SOLTOS[1].0]);
        let mapa = selado(&[SOLTOS[2].0, SOLTOS[4].0]);
        if url.starts_with("/scene-index") {
            return Some(br#"{"package_id":"pk","encryption":{"alg":"AES-256-GCM","kid":"teste","iv_bytes":12,"tag_bytes":16},"scenes":{"1_1":{"manifest":"/m.json","scene":null}}}"#.to_vec());
        }
        if url.ends_with("/key") {
            return Some(CHAVE_JSON.into());
        }
        if url == "/m.json" {
            let files: Vec<String> = SOLTOS[..4]
                .iter()
                .map(|(n, d)| {
                    let d = if *n == self.mudou { &b"novo"[..] } else { d };
                    format!(r#""{n}":{{"bytes":{},"v":"{}"}}"#, d.len(), versao(d))
                })
                .collect();
            let files = files.join(",");
            return Some(
                format!(r#"{{"tile":"1_1","files":{{{files}}},"ktx2":{{"chunks":[]}}}}"#)
                    .into_bytes(),
            );
        }
        if url == "/rs/dados/pacote/mapas-astc.json" {
            return match self.estrago {
                "sem indice" => None,
                "indice" => Some(b"<html>".to_vec()),
                _ => Some(
                    format!(
                        r#"{{"versao":1,"kid":"teste","mapas":{{"1_1":{{"anel":{},"mapa":{}}}}}}}"#,
                        anel.0, mapa.0
                    )
                    .into_bytes(),
                ),
            };
        }
        if url.starts_with("/rs/dados/pacote/mapas-astc/") {
            let (_, dados) = [anel, mapa]
                .into_iter()
                .find(|(i, _)| url.contains(&i[2..18]))?;
            return match self.estrago {
                "404" => None,
                "trocado" => Some(vec![7; dados.len()]),
                _ => Some(dados),
            };
        }
        let nome = url.strip_prefix("/scenes/1_1/")?.split('?').next()?;
        if nome == self.mudou {
            return Some(b"novo".to_vec());
        }
        let achado = SOLTOS.iter().find(|(n, _)| *n == nome);
        achado.map(|(_, d)| d.to_vec())
    }
}

impl Transporte for Falso {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        self.pedidos.borrow_mut().push(url.to_string());
        let corpo = self.corpo(url);
        let r = Resposta {
            status: if corpo.is_some() { 200 } else { 404 },
            corpo: corpo.unwrap_or_default().into(),
        };
        if self.segura.get() && (url.starts_with("/seg") || url.contains("/mapas-astc/")) {
            let (tx, rx) = futures_channel::oneshot::channel();
            self.presos.borrow_mut().push(tx);
            return async move {
                let _ = rx.await;
                Ok(r)
            }
            .boxed_local();
        }
        async move { Ok(r) }.boxed_local()
    }
    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

fn abrir(f: &Falso) -> (Rc<Arquivos<Falso>>, LocalPool) {
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let a = Rc::new(Arquivos::novo(
        f.clone(),
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        rede,
    ));
    let mut pool = LocalPool::new();
    pool.run_until(
        a.pacote
            .abrir_cena("1_1", Prioridade::P0, &Cancelamento::novo()),
    )
    .unwrap();
    (a, pool)
}

/// Pede os arquivos da cena e confere cada um com o que o servidor tem solto.
fn conferir(a: &Arquivos<Falso>, pool: &mut LocalPool, mudou: &str) {
    let c = Cancelamento::novo();
    for (nome, d) in [SOLTOS[0], SOLTOS[1], SOLTOS[2], SOLTOS[4]] {
        let url = format!("/scenes/1_1/{nome}");
        let veio = pool.run_until(a.pacote.arquivo(&url, Prioridade::P0, &c));
        let certo = if nome == mudou { &b"novo"[..] } else { d };
        assert_eq!(veio.unwrap().as_ref(), certo, "{nome}");
    }
}

fn soltos_pedidos(f: &Falso) -> usize {
    f.pedidos
        .borrow()
        .iter()
        .filter(|u| u.starts_with("/scenes/"))
        .count()
}

#[test]
fn dois_pedidos_no_lugar_de_quatro_e_o_pacote_sai_da_memoria() {
    let f = Falso::default();
    let (a, mut pool) = abrir(&f);
    let uso = a.pacote.usar_mapa("1_1", &[Grupo::Anel, Grupo::Mapa]);
    conferir(&a, &mut pool, "");
    assert_eq!(soltos_pedidos(&f), 0);
    assert_eq!(f.pediu(".bin"), 2);
    let outro = a.pacote.usar_mapa("1_1", &[Grupo::Anel]);
    drop(uso);
    assert_eq!(a.pacote.mapas_abertos(), 1);
    drop(outro);
    assert_eq!(a.pacote.mapas_abertos(), 0);
}

#[test]
fn fora_de_uma_carga_o_arquivo_vem_solto() {
    let f = Falso::default();
    let (a, mut pool) = abrir(&f);
    conferir(&a, &mut pool, "");
    assert_eq!(f.pediu(".bin"), 0);
    assert_eq!(soltos_pedidos(&f), 4);
}

#[test]
fn falta_ou_estrago_cai_no_arquivo_solto_sem_erro() {
    for estrago in ["404", "trocado", "lixo dentro", "indice", "sem indice"] {
        let f = Falso {
            estrago,
            ..Falso::default()
        };
        let (a, mut pool) = abrir(&f);
        let _uso = a.pacote.usar_mapa("1_1", &[Grupo::Anel, Grupo::Mapa]);
        conferir(&a, &mut pool, "");
        assert_eq!(soltos_pedidos(&f), 4, "{estrago}");
        assert!(f.pediu(".bin") <= 2, "{estrago}: pacote pedido de novo");
    }
}

#[test]
fn arquivo_republicado_vem_solto_e_o_resto_do_pacote() {
    for (mudou, soltos) in [("heightmap.u16", 1), ("decos/textures/g.ktx2", 1)] {
        let f = Falso {
            mudou,
            ..Falso::default()
        };
        let (a, mut pool) = abrir(&f);
        let _uso = a.pacote.usar_mapa("1_1", &[Grupo::Anel, Grupo::Mapa]);
        // Mudou o `.ktx2` listado: o irmão empacotado também não vale mais.
        let visto = if mudou.ends_with(".ktx2") { "" } else { mudou };
        conferir(&a, &mut pool, visto);
        assert_eq!(soltos_pedidos(&f), soltos, "{mudou}");
    }
}

#[test]
fn pacote_do_vizinho_que_vira_o_meu_mapa_passa_a_p0() {
    let f = Falso::default();
    let (a, mut pool) = abrir(&f);
    f.segura.set(true);
    // As duas vagas de fundo ficam ocupadas por outros downloads.
    for u in ["/seg1", "/seg2"] {
        let a = a.clone();
        pool.spawner()
            .spawn_local(async move {
                let c = Cancelamento::novo();
                let _ = a.pacote.arquivo(u, Prioridade::P2, &c).await;
            })
            .unwrap();
    }
    for p in [Prioridade::P2, Prioridade::P0] {
        let a = a.clone();
        pool.spawner()
            .spawn_local(async move {
                let _uso = a.pacote.usar_mapa("1_1", &[Grupo::Anel]);
                let c = Cancelamento::novo();
                let url = "/scenes/1_1/ring.json";
                a.pacote.arquivo(url, p, &c).await.unwrap();
            })
            .unwrap();
        pool.run_until_stalled();
        let esperado = usize::from(p == Prioridade::P0);
        assert_eq!(f.pediu(".bin"), esperado, "{p:?}");
    }
}

#[test]
fn carga_cancelada_larga_o_pacote_e_a_seguinte_o_pede_de_novo() {
    let f = Falso::default();
    let (a, mut pool) = abrir(&f);
    f.segura.set(true);
    let c = Cancelamento::novo();
    let fim = Rc::new(RefCell::new(None));
    {
        let (a, c, fim) = (a.clone(), c.clone(), fim.clone());
        pool.spawner()
            .spawn_local(async move {
                let _uso = a.pacote.usar_mapa("1_1", &[Grupo::Anel]);
                let url = "/scenes/1_1/ring.json";
                let r = a.pacote.arquivo(url, Prioridade::P0, &c).await;
                *fim.borrow_mut() = Some(r);
            })
            .unwrap();
    }
    pool.run_until_stalled();
    c.cancelar();
    pool.run_until_stalled();
    assert_eq!(*fim.borrow(), Some(Err(Erro::Cancelado)));
    assert_eq!(a.pacote.mapas_abertos(), 0);
    f.segura.set(false);
    let _uso = a.pacote.usar_mapa("1_1", &[Grupo::Anel, Grupo::Mapa]);
    conferir(&a, &mut pool, "");
    assert_eq!(soltos_pedidos(&f), 0);
}

#[test]
fn o_vizinho_visto_de_longe_pede_um_pacote_so() {
    let f = Falso::default();
    let (a, mut pool) = abrir(&f);
    // O anel de mentira não tem chão que se abra; basta ver o que foi pedido.
    let _ = pool.run_until(a.carregar_anel("1_1", &Cancelamento::novo()));
    assert_eq!(f.pediu(".bin"), 1);
    assert_eq!(soltos_pedidos(&f), 0);
    assert_eq!(a.pacote.mapas_abertos(), 0);
}
