//! Defeitos achados na revisão, um teste cada.
#![allow(clippy::unwrap_used)]
use crate::agendador::Perfil as PerfilRede;
use crate::baixador::sha256_hex;
use crate::cache::CacheMemoria;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::mapa::OpcoesDeMapa;
use crate::mapa::tipos::ParteMapa;
use crate::pacote::cifra::testes::{CHAVE_JSON, cifrar, cifrar_com};
use crate::transporte::{Parte, Resposta, Transporte};
use crate::{Arquivos, Perfil, Prioridade};
use futures_executor::LocalPool;
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use futures_util::task::LocalSpawnExt;
use std::cell::{Cell, RefCell};
use std::rc::Rc;

type Presos = Rc<RefCell<Vec<futures_channel::oneshot::Sender<()>>>>;

/// Servidor de mentira; `/seg*` fica preso ocupando vaga quando `segura` está ligado.
#[derive(Clone, Default)]
struct Falso {
    pedidos: Rc<RefCell<Vec<String>>>,
    presos: Presos,
    segura: Rc<Cell<bool>>,
}

impl Transporte for Falso {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        cancelar: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        self.pedidos.borrow_mut().push(url.to_string());
        let claro = cifrar("pk", 5, b"abc");
        let h = sha256_hex(&claro);
        let corpo: Vec<u8> = if url.starts_with("/scene-index") {
            br#"{"package_id":"pk","encryption":{"alg":"AES-256-GCM","kid":"teste","iv_bytes":12,"tag_bytes":16},"scenes":{"1_1":{"manifest":"/m.json","scene":null}}}"#.to_vec()
        } else if url.ends_with("/key") {
            CHAVE_JSON.into()
        } else if url == "/m.json" {
            format!(r#"{{"tile":"1_1","files":{{}},"ktx2":{{"runtime_assets":[],"chunks":[{{"index":5,"file":"sha256-{h}.chunk","bytes":1,"sha256":"{h}"}}]}}}}"#).into_bytes()
        } else if url.contains("chunk") {
            claro
        } else {
            b"{}".to_vec()
        };
        let r = Resposta {
            status: 200,
            corpo: corpo.into(),
        };
        if cancelar.cancelado() {
            return async { Err(Erro::Cancelado) }.boxed_local();
        }
        if self.segura.get() && url.starts_with("/seg") {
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

fn abrir(f: &Falso) -> Arquivos<Falso> {
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    Arquivos::novo(
        f.clone(),
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        rede,
    )
}

#[test]
fn chunk_do_vizinho_que_o_meu_mapa_pede_passa_a_p0() {
    let f = Falso::default();
    let a = Rc::new(abrir(&f));
    let mut pool = LocalPool::new();
    let c = Cancelamento::novo();
    pool.run_until(a.pacote.abrir_cena("1_1", Prioridade::P0, &c))
        .unwrap();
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
    let prontos = Rc::new(RefCell::new(Vec::new()));
    for (nome, p) in [("vizinho", Prioridade::P2), ("meu mapa", Prioridade::P0)] {
        let (a, prontos) = (a.clone(), prontos.clone());
        pool.spawner()
            .spawn_local(async move {
                let c = Cancelamento::novo();
                a.pacote.chunk(5, p, &c).await.unwrap();
                prontos.borrow_mut().push(nome);
            })
            .unwrap();
    }
    pool.run_until_stalled();
    assert!(prontos.borrow().contains(&"meu mapa"), "P0 presa no fundo");
}

#[test]
fn carga_cancelada_nao_deixa_o_mapa_de_versoes_vazio() {
    let f = Falso::default();
    let a = abrir(&f);
    let c = Cancelamento::novo();
    c.cancelar();
    let mut pool = LocalPool::new();
    pool.run_until(a.pacote.versoes(&c));
    pool.run_until(a.pacote.versoes(&Cancelamento::novo()));
    assert!(
        f.pedidos
            .borrow()
            .iter()
            .any(|p| p == "/asset-versions.json")
    );
}

/// Entrega o pacote de objetos em duas metades; a segunda só quando o teste soltar.
struct Aos2 {
    pacote: Vec<u8>,
    corte: usize,
    solta: RefCell<Option<futures_channel::oneshot::Receiver<()>>>,
}

impl Transporte for Aos2 {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let corpo: Vec<u8> = if url.starts_with("/scene-index") {
            br#"{"package_id":"pk","encryption":{"alg":"AES-256-GCM","kid":"t","iv_bytes":12,"tag_bytes":16},"scenes":{"1_1":{"manifest":"/m.json","scene":null}}}"#.to_vec()
        } else if url == "/m.json" {
            format!(r#"{{"tile":"1_1","files":{{"props.x.pack":{{"bytes":{},"v":"{}"}}}},"ktx2":{{"chunks":[]}}}}"#,
                self.pacote.len(), &sha256_hex(&self.pacote)[..16]).into_bytes()
        } else if url.contains("scene.json") {
            br#"{"tile":"1_1","water":null,"props":[{"gltf":"perto.gltf","position":[0,0,0]},{"gltf":"longe.gltf","position":[60000,0,0]}]}"#.to_vec()
        } else {
            b"{}".to_vec()
        };
        let r = Resposta {
            status: 200,
            corpo: corpo.into(),
        };
        async move { Ok(r) }.boxed_local()
    }

    fn get_continuo(
        &self,
        _: &str,
        _: Prioridade,
        _: &Cancelamento,
        parte: Parte,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let (pacote, corte) = (self.pacote.clone(), self.corte);
        let solta = self.solta.borrow_mut().take().unwrap();
        async move {
            parte(&pacote[..corte]);
            let _ = solta.await;
            parte(&pacote[corte..]);
            Ok(Resposta {
                status: 200,
                corpo: pacote.into(),
            })
        }
        .boxed_local()
    }

    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

#[test]
fn objetos_de_perto_saem_antes_de_o_pacote_terminar() {
    let gltf = br#"{"asset":{"version":"2.0"}}"#;
    let n = gltf.len();
    let indice = format!(
        r#"{{"version":1,"entries":[{{"path":"perto.gltf","offset":0,"length":{n}}},{{"path":"longe.gltf","offset":{n},"length":{n}}}]}}"#
    );
    let mut pacote = b"EPK1".to_vec();
    pacote.extend((indice.len() as u32).to_le_bytes());
    pacote.extend(indice.as_bytes());
    pacote.extend(gltf);
    let corte = pacote.len();
    pacote.extend(gltf);
    let (soltar, solta) = futures_channel::oneshot::channel();
    let a = Rc::new(Arquivos::novo(
        Aos2 {
            pacote,
            corte,
            solta: RefCell::new(Some(solta)),
        },
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        PerfilRede::default(),
    ));
    let saidas = Rc::new(RefCell::new(Vec::new()));
    let mut pool = LocalPool::new();
    let (b, s) = (a.clone(), saidas.clone());
    pool.spawner()
        .spawn_local(async move {
            let opcoes = OpcoesDeMapa {
                jogador: Some([0.0, 0.0]),
                grama: false,
                ..OpcoesDeMapa::default()
            };
            b.carregar_mapa("1_1", &opcoes, &Cancelamento::novo(), &mut |p, _| {
                if let ParteMapa::Objetos { perto, objetos } = p {
                    s.borrow_mut().push((perto, objetos.lotes.len()));
                }
            })
            .await
            .unwrap();
        })
        .unwrap();
    pool.run_until_stalled();
    assert_eq!(*saidas.borrow(), [(true, 1)]);
    soltar.send(()).unwrap();
    pool.run_until_stalled();
    assert_eq!(*saidas.borrow(), [(true, 1), (false, 1)]);
}

/// Pacote cujo resto só chega se alguém continuar lendo depois do último objeto entregue.
struct SemPressa {
    base: Aos2,
    terminou: Rc<Cell<bool>>,
}

impl Transporte for SemPressa {
    fn get(
        &self,
        url: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        self.base.get(url, p, c)
    }

    fn get_continuo(
        &self,
        _: &str,
        _: Prioridade,
        _: &Cancelamento,
        parte: Parte,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let (pacote, corte) = (self.base.pacote.clone(), self.base.corte);
        let terminou = Rc::clone(&self.terminou);
        async move {
            parte(&pacote[..corte]);
            for _ in 0..50 {
                let mut cedeu = false;
                futures_util::future::poll_fn(|cx| {
                    if std::mem::replace(&mut cedeu, true) {
                        return std::task::Poll::Ready(());
                    }
                    cx.waker().wake_by_ref();
                    std::task::Poll::Pending
                })
                .await;
            }
            terminou.set(true);
            parte(&pacote[corte..]);
            Ok(Resposta {
                status: 200,
                corpo: pacote.into(),
            })
        }
        .boxed_local()
    }

    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

#[test]
fn pacote_de_objetos_e_lido_ate_o_fim_mesmo_com_tudo_ja_entregue() {
    let gltf = br#"{"asset":{"version":"2.0"}}"#;
    let n = gltf.len();
    let indice = format!(
        r#"{{"version":1,"entries":[{{"path":"perto.gltf","offset":0,"length":{n}}},{{"path":"longe.gltf","offset":{n},"length":{n}}},{{"path":"sobra.gltf","offset":{},"length":{n}}}]}}"#,
        2 * n
    );
    let mut pacote = b"EPK1".to_vec();
    pacote.extend((indice.len() as u32).to_le_bytes());
    pacote.extend(indice.as_bytes());
    pacote.extend(gltf);
    pacote.extend(gltf);
    let corte = pacote.len();
    pacote.extend(gltf);
    let terminou = Rc::new(Cell::new(false));
    let a = Arquivos::novo(
        SemPressa {
            base: Aos2 {
                pacote,
                corte,
                solta: RefCell::new(None),
            },
            terminou: Rc::clone(&terminou),
        },
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        PerfilRede::default(),
    );
    let opcoes = OpcoesDeMapa {
        jogador: Some([0.0, 0.0]),
        grama: false,
        ..OpcoesDeMapa::default()
    };
    LocalPool::new()
        .run_until(a.carregar_mapa("1_1", &opcoes, &Cancelamento::novo(), &mut |_, _| {}))
        .unwrap();
    assert!(terminou.get(), "o pacote ficou parado segurando a vaga");
}

/// Personagem com rosto: um corpo glTF vazio com o material do rosto.
#[derive(Clone)]
struct DeSeres;

impl Transporte for DeSeres {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let url = url.split('?').next().unwrap_or(url);
        let corpo = match url {
            "/characters/manifest.json" => Some(
                r#"{"models":[{"id":"human_fighter_m","race":"Human",
                "gender":"male","className":"Fighter","gltf":"h.gltf"}]}"#,
            ),
            "/characters/h.gltf" => {
                Some(r#"{"asset":{"version":"2.0"},"materials":[{"name":"rosto"}]}"#)
            }
            "/gamedata/appearance.json" => Some(
                r#"{"models":{"human_fighter_m":{"materialName":"rosto",
                "faces":[{"index":1,"texture":"p.f1"}]}}}"#,
            ),
            "/characters/stances.json" => Some("{}"),
            "/characters/monsters/manifest.json" => Some(
                r#"{"models":[{"id":"gremlin_m00","gltf":"g.gltf",
                "clips":{"attack":"Atk01"}}]}"#,
            ),
            "/characters/monsters/g.gltf" => Some(
                r#"{"asset":{"version":"2.0"},
                "animations":[{"name":"attack","channels":[],"samplers":[]}]}"#,
            ),
            "/gamedata/npcgrp.json" => Some(r#"{"20001":{"mesh":"gremlin_m00"}}"#),
            "/gamedata/npcskillanim.json" => {
                Some(r#"{"20001":{"4001":"SpAtk01","4002":"atk01"},"2":{"4003":"x"}}"#)
            }
            _ => None,
        };
        let r = Resposta {
            status: if corpo.is_some() { 200 } else { 404 },
            corpo: corpo.unwrap_or_default().as_bytes().to_vec().into(),
        };
        async move { Ok(r) }.boxed_local()
    }
    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

#[test]
fn a_mesma_variante_e_o_mesmo_arc() {
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let a = Arquivos::novo(
        DeSeres,
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        rede,
    );
    let c = Cancelamento::novo();
    let com = |rosto| crate::seres::tipos::Aparencia {
        rosto: Some(rosto),
        ..Default::default()
    };
    let mut pool = LocalPool::new();
    let carregar = async |rosto| {
        a.carregar_personagem(&com(rosto), Prioridade::P0, &c)
            .await
            .unwrap()
            .corpo
    };
    // Dois jogadores iguais ao mesmo tempo, e um terceiro depois.
    let (x, y) = pool.run_until(futures_util::future::join(carregar(1), carregar(1)));
    let z = pool.run_until(carregar(1));
    assert!(std::sync::Arc::ptr_eq(&x, &y), "ao mesmo tempo");
    assert!(std::sync::Arc::ptr_eq(&x, &z), "depois");
    assert_eq!(x.materiais[0].textura.as_deref(), Some("/faces/p/f1.png"));
    let outro = pool.run_until(carregar(9));
    assert!(!std::sync::Arc::ptr_eq(&x, &outro));
    assert_eq!(outro.materiais[0].textura, None);
}

/// `npcskillanim.json`: cada magia do monstro com o nome que a animação tem no modelo ou, se não
/// está nele, o da sequência (vem nos clipes à parte).
#[test]
fn o_monstro_chega_com_o_gesto_de_cada_magia() {
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let a = Arquivos::novo(
        DeSeres,
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        rede,
    );
    let c = Cancelamento::novo();
    let g = LocalPool::new()
        .run_until(a.carregar_criatura(20001, Prioridade::P1, &c))
        .unwrap();
    let esperado = [(4001, "spatk01".to_owned()), (4002, "attack".to_owned())];
    assert_eq!(g.movimentos.magias, esperado.into());
}

/// O servidor entrega `.gltf` e `.bin` como imutáveis: clipes trocados precisam de endereço novo.
#[derive(Clone, Default)]
struct DeClipes(Rc<RefCell<Vec<String>>>, &'static str);

impl Transporte for DeClipes {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        self.0.borrow_mut().push(url.to_string());
        let corpo = if url.ends_with("index.json") {
            self.1.to_string()
        } else if url.contains(".gltf") {
            r#"{"asset":{"version":"2.0"},"buffers":[{"byteLength":3,"uri":"m.bin?v=0123456789ab"}]}"#
                .to_string()
        } else {
            "abc".to_string()
        };
        let r = Resposta {
            status: 200,
            corpo: corpo.into_bytes().into(),
        };
        async move { Ok(r) }.boxed_local()
    }
    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

#[test]
fn clipes_novos_tem_endereco_novo() {
    let pedidos = |indice| {
        let f = DeClipes(Rc::default(), indice);
        let rede = PerfilRede {
            celular: true,
            multiplexado: true,
            restrita: false,
        };
        let a = Arquivos::novo(
            f.clone(),
            Rc::new(CacheMemoria::default()),
            Perfil::Astc,
            rede,
        );
        let c = Cancelamento::novo();
        LocalPool::new()
            .run_until(a.clipes_do_jogador("m", &c))
            .unwrap()
            .unwrap();
        f.0.borrow().clone()
    };
    let antes = pedidos(r#"{"m":["swim"]}"#);
    let depois = pedidos(r#"{"m":["swim","spAtk28"]}"#);
    let gltf = |p: &[String]| p.iter().find(|u| u.contains(".gltf?v=")).cloned().unwrap();
    assert_ne!(gltf(&antes), gltf(&depois));
    assert!(
        depois.iter().any(|u| u.ends_with("/m.bin?v=0123456789ab")),
        "{depois:?}"
    );
}

/// Pacote republicado no meio da sessão: o chunk antigo some (404) e o índice aponta outro.
#[derive(Clone, Default)]
struct Republicado {
    novo: Rc<Cell<bool>>,
    sumido: Rc<Cell<bool>>,
    indices: Rc<Cell<u32>>,
}

impl Transporte for Republicado {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let url = url.split('?').next().unwrap_or(url);
        let (pacote, claro): (&str, &[u8]) = if self.novo.get() {
            ("pk2", b"novo")
        } else {
            ("pk", b"abc")
        };
        let cifrado = cifrar(pacote, 5, claro);
        let h = sha256_hex(&cifrado);
        let mut status = 200;
        let corpo: Vec<u8> = if url.starts_with("/scene-index") {
            self.indices.set(self.indices.get() + 1);
            format!(r#"{{"package_id":"{pacote}","encryption":{{"alg":"AES-256-GCM","kid":"teste","iv_bytes":12,"tag_bytes":16}},"scenes":{{"1_1":{{"manifest":"/{pacote}.json","scene":null}}}}}}"#).into_bytes()
        } else if url.ends_with("/key") {
            CHAVE_JSON.into()
        } else if url == format!("/{pacote}.json") {
            format!(r#"{{"tile":"1_1","files":{{}},"ktx2":{{"runtime_assets":[],"chunks":[{{"index":5,"file":"sha256-{h}.chunk","bytes":1,"sha256":"{h}"}}]}}}}"#).into_bytes()
        } else if url.ends_with(&format!("sha256-{h}.chunk")) && !self.sumido.get() {
            cifrado
        } else {
            status = 404;
            Vec::new()
        };
        let r = Resposta {
            status,
            corpo: corpo.into(),
        };
        async move { Ok(r) }.boxed_local()
    }
    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

#[test]
fn pacote_republicado_e_relido_uma_vez() {
    let f = Republicado::default();
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let a = Arquivos::novo(
        f.clone(),
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        rede,
    );
    let c = Cancelamento::novo();
    let mut pool = LocalPool::new();
    pool.run_until(a.pacote.abrir_cena("1_1", Prioridade::P0, &c))
        .unwrap();
    f.novo.set(true);
    let chunk = pool.run_until(a.pacote.chunk(5, Prioridade::P0, &c));
    assert_eq!(chunk.unwrap().as_ref(), b"novo");
    assert_eq!(f.indices.get(), 2);
    // Sumido de vez: relê uma vez e desiste.
    let f = Republicado::default();
    f.sumido.set(true);
    let a = Arquivos::novo(
        f.clone(),
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        rede,
    );
    pool.run_until(a.pacote.abrir_cena("1_1", Prioridade::P0, &c))
        .unwrap();
    assert!(
        pool.run_until(a.pacote.chunk(5, Prioridade::P0, &c))
            .is_err()
    );
    assert_eq!(f.indices.get(), 2);
}

/// Servidor com a camada comprimida. `estrago`: "some" (404), "troca" (outro conteúdo) ou nada.
#[derive(Clone, Default)]
struct Comprimido {
    pedidos: Rc<RefCell<Vec<String>>>,
    estrago: &'static str,
}

const CLARO: &[u8] = b"os mesmos bytes, os mesmos bytes, os mesmos bytes";

impl Transporte for Comprimido {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        use ruzstd::encoding::{CompressionLevel, compress_to_vec};
        self.pedidos.borrow_mut().push(url.to_string());
        let velho = cifrar("pk", 5, CLARO);
        let h = sha256_hex(&velho);
        let original = &sha256_hex(CLARO)[..16];
        let dentro = if self.estrago == "troca" {
            &b"outro"[..]
        } else {
            CLARO
        };
        let novo = cifrar_com(
            &format!("elbera-z1:{original}"),
            &compress_to_vec(dentro, CompressionLevel::Fastest),
        );
        let item = format!(
            r#"["{}",9,{},"{original}"]"#,
            &sha256_hex(&novo)[..16],
            CLARO.len()
        );
        let mut status = 200;
        let corpo: Vec<u8> = if url.starts_with("/scene-index") {
            br#"{"package_id":"pk","encryption":{"alg":"AES-256-GCM","kid":"teste","iv_bytes":12,"tag_bytes":16},"scenes":{"1_1":{"manifest":"/m.json","scene":null}}}"#.to_vec()
        } else if url.ends_with("/key") {
            CHAVE_JSON.into()
        } else if url == "/m.json" {
            format!(r#"{{"tile":"1_1","files":{{}},"ktx2":{{"runtime_assets":[],"chunks":[{{"index":5,"file":"sha256-{h}.chunk","bytes":1,"sha256":"{h}"}}]}}}}"#).into_bytes()
        } else if url == "/rs/dados/pacote/astc.json" {
            format!(r#"{{"versao":1,"kid":"teste","chunks":{{"{}":{item}}},"arquivos":{{"/x.bin":{item}}}}}"#, &h[..16]).into_bytes()
        } else if url.ends_with(".chunk") {
            velho
        } else if url == "/x.bin" {
            CLARO.into()
        } else if self.estrago == "some" {
            status = 404;
            Vec::new()
        } else {
            novo
        };
        let r = Resposta {
            status,
            corpo: corpo.into(),
        };
        async move { Ok(r) }.boxed_local()
    }
    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

#[test]
fn camada_comprimida_da_os_mesmos_bytes_e_na_falta_vale_o_original() {
    for (estrago, usa_o_original) in [("", false), ("some", true), ("troca", true)] {
        let f = Comprimido {
            estrago,
            ..Comprimido::default()
        };
        let rede = PerfilRede {
            celular: true,
            multiplexado: true,
            restrita: false,
        };
        let a = Arquivos::novo(
            f.clone(),
            Rc::new(CacheMemoria::default()),
            Perfil::Astc,
            rede,
        );
        let c = Cancelamento::novo();
        let mut pool = LocalPool::new();
        pool.run_until(a.pacote.abrir_cena("1_1", Prioridade::P0, &c))
            .unwrap();
        let chunk = pool.run_until(a.pacote.chunk(5, Prioridade::P0, &c));
        assert_eq!(chunk.unwrap().as_ref(), CLARO, "{estrago}");
        let solto = pool.run_until(a.pacote.arquivo("/x.bin", Prioridade::P0, &c));
        assert_eq!(solto.unwrap().as_ref(), CLARO, "{estrago}");
        let pediu = |fim: &str| f.pedidos.borrow().iter().any(|u| u.ends_with(fim));
        assert_eq!(pediu(".chunk"), usa_o_original, "{estrago}");
        assert_eq!(pediu("/x.bin"), usa_o_original, "{estrago}");
    }
}

/// Servidor com segundos nomes em `/rs/dados/nuvem`; `sem` os deixa de fora do disco.
#[derive(Clone, Default)]
struct ComNuvem {
    pedidos: Rc<RefCell<Vec<String>>>,
    sem: bool,
}

impl Transporte for ComNuvem {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        self.pedidos.borrow_mut().push(url.to_string());
        let (status, corpo) = match url {
            "/rs/dados/pacote/astc.json" => (
                200,
                br#"{"versao":1,"kid":"t","chunks":{},"arquivos":{},"nuvem":"a1b2"}"#.to_vec(),
            ),
            "/asset-versions.json" => (200, b"{}".to_vec()),
            u if u.starts_with("/rs/dados/nuvem/") && !self.sem => (200, CLARO.into()),
            "/characters/ktx2/a.astc.ktx2"
            | "/characters/ktx2/b.ktx2?v=9f"
            | "/characters/a.gltf" => (200, CLARO.into()),
            _ => (404, Vec::new()),
        };
        let r = Resposta {
            status,
            corpo: corpo.into(),
        };
        async move { Ok(r) }.boxed_local()
    }
    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

#[test]
fn textura_de_personagem_vem_pelo_nome_que_a_nuvem_guarda_e_na_falta_pelo_de_sempre() {
    for sem in [false, true] {
        let f = ComNuvem {
            sem,
            ..ComNuvem::default()
        };
        let rede = PerfilRede {
            celular: true,
            multiplexado: true,
            restrita: false,
        };
        let a = Arquivos::novo(
            f.clone(),
            Rc::new(CacheMemoria::default()),
            Perfil::Astc,
            rede,
        );
        let c = Cancelamento::novo();
        let mut pool = LocalPool::new();
        pool.run_until(a.pacote.versoes(&c));
        // Quem pede já pode trazer a versão do arquivo no endereço.
        for caminho in [
            "/characters/ktx2/a.astc.ktx2",
            "/characters/ktx2/b.ktx2?v=9f",
            "/characters/a.gltf",
        ] {
            let d = pool.run_until(a.pacote.arquivo(caminho, Prioridade::P0, &c));
            assert_eq!(d.unwrap().as_ref(), CLARO, "{caminho} {sem}");
        }
        let vezes = |u: &str| f.pedidos.borrow().iter().filter(|p| *p == u).count();
        let nuvem = "/rs/dados/nuvem/characters/ktx2/a.astc.ktx2.bin?v=a1b2";
        assert!(vezes(nuvem) > 0);
        assert_eq!(vezes("/characters/ktx2/a.astc.ktx2"), usize::from(sem));
        assert!(vezes("/rs/dados/nuvem/characters/ktx2/b.ktx2.bin?v=a1b2-9f") > 0);
        assert_eq!(vezes("/characters/ktx2/b.ktx2?v=9f"), usize::from(sem));
        assert_eq!(vezes("/characters/a.gltf"), 1, "o resto não muda");
    }
}
