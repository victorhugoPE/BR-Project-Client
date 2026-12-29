//! Contra o servidor de arquivos do cliente anterior, na porta 8530:
//! `cargo test -p arquivos --release --test do_jogo -- --ignored --nocapture --test-threads=1`
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
#![cfg(not(target_arch = "wasm32"))]

use arquivos::cache::CacheMemoria;
use arquivos::mapa::OpcoesDeMapa;
use arquivos::mapa::tipos::ParteMapa;
use arquivos::seres::tipos::Aparencia;
use arquivos::transporte::Http;
use arquivos::{Arquivos, Cancelamento, Erro, Perfil, PerfilRede, Prioridade, Textura};
use futures_executor::block_on;
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::rc::Rc;
use std::sync::Arc;
use std::time::Instant;

const PORTA: u16 = 8530;

struct Servidor(Child);

impl Servidor {
    fn subir() -> Self {
        let do_jogo = std::env::var("DADOS_DO_JOGO")
            .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into());
        let web = std::env::temp_dir().join("arquivos-web-vazia");
        std::fs::create_dir_all(&web).unwrap();
        let mut filho = Command::new("node")
            .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/servidor.mjs"))
            .arg(do_jogo)
            .arg(PORTA.to_string())
            .arg(web)
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("node");
        let mut linhas = BufReader::new(filho.stdout.take().unwrap()).lines();
        let pronto = linhas.any(|l| l.is_ok_and(|l| l == "pronto"));
        assert!(pronto, "o servidor não subiu (porta {PORTA} ocupada?)");
        Self(filho)
    }
}

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn abrir(cache: Rc<CacheMemoria>, perfil: Perfil) -> Arquivos<Http> {
    let rede = PerfilRede {
        celular: perfil == Perfil::Astc,
        multiplexado: true,
        restrita: false,
    };
    Arquivos::novo(
        Http::novo(format!("127.0.0.1:{PORTA}")),
        cache,
        perfil,
        rede,
    )
}

#[derive(Default)]
struct Conta {
    lotes: HashMap<String, usize>,
    perto: usize,
    longe: usize,
    geometria: usize,
    texturas: HashMap<String, Arc<Textura>>,
    partes: Vec<&'static str>,
    extra: Vec<String>,
    progresso: f32,
}

impl Conta {
    fn juntar(&mut self, t: &HashMap<String, Arc<Textura>>) {
        self.texturas
            .extend(t.iter().map(|(k, v)| (k.clone(), v.clone())));
    }

    fn receber(&mut self, parte: ParteMapa, progresso: f32) {
        assert!(progresso >= self.progresso - 1e-4 && progresso <= 1.0);
        self.progresso = progresso;
        let nome = match parte {
            ParteMapa::Info(i) => {
                let com = i.cena.props.iter().filter(|p| p.gltf.is_some()).count();
                self.extra.push(format!(
                    "objetos no scene.json={} com glTF={com}",
                    i.cena.props.len()
                ));
                "info"
            }
            ParteMapa::Chao(c) => {
                self.juntar(&c.texturas);
                self.extra.push(format!("camadas={}", c.camadas.len()));
                "chão"
            }
            ParteMapa::Geodados(g) => {
                self.extra.push(format!("geodata={}B", g.dados.len()));
                "geodata"
            }
            ParteMapa::Predios(p) => {
                self.juntar(&p.texturas);
                self.geometria += arquivos::leitores::gltf::bytes_de(&p.modelo);
                self.extra.push(format!(
                    "bsp primitivas={} luzes={} piso={}",
                    p.modelo.primitivas.len(),
                    p.luzes.len(),
                    p.piso.is_some()
                ));
                for l in &p.luzes {
                    self.texturas
                        .insert(format!("luz{}v{}", l.folha, l.variante), l.textura.clone());
                }
                "prédios"
            }
            ParteMapa::Objetos { perto, objetos } => {
                self.juntar(&objetos.texturas);
                for l in &objetos.lotes {
                    let n = l.instancias.len();
                    if perto {
                        self.perto += n;
                    } else {
                        self.longe += n;
                    }
                    if !self.lotes.contains_key(&l.nome) {
                        self.geometria += arquivos::leitores::gltf::bytes_de(&l.modelo);
                    }
                    *self.lotes.entry(l.nome.clone()).or_default() += n;
                }
                if perto { "perto" } else { "longe" }
            }
            ParteMapa::Grama(g) => {
                self.juntar(&g.texturas);
                self.extra
                    .push(format!("grama camadas={}", g.camadas.len()));
                "grama"
            }
            ParteMapa::Agua(a) => {
                self.juntar(&a.texturas);
                self.extra.push(format!("água={}", a.laminas.len()));
                "água"
            }
            ParteMapa::Lampadas(l) => {
                self.extra.push(format!("lampiões={}", l.len()));
                "lampiões"
            }
        };
        self.partes.push(nome);
    }

    fn bytes_de_textura(&self) -> usize {
        self.texturas.values().map(|t| t.bytes()).sum()
    }
}

fn carregar(a: &Arquivos<Http>, tile: &str, jogador: Option<[f32; 2]>) -> (Conta, Vec<String>) {
    let mut conta = Conta::default();
    let antes = a.pacote.baixador.metricas();
    let inicio = Instant::now();
    let opcoes = OpcoesDeMapa {
        jogador,
        ..OpcoesDeMapa::default()
    };
    let resumo = block_on(
        a.carregar_mapa(tile, &opcoes, &Cancelamento::novo(), &mut |p, f| {
            conta.receber(p, f);
        }),
    )
    .unwrap();
    let ms = inicio.elapsed().as_millis();
    let depois = a.pacote.baixador.metricas();
    println!(
        "== {tile}: {ms} ms; rede {} pedidos {:.1} MB; cache {:.1} MB; objetos {} modelos, {} perto + {} longe; \
         geometria {:.1} MB; texturas {} ({:.1} MB); faltando {}; avisos {:?}\n   {:?}\n   {}",
        depois.pedidos_na_rede - antes.pedidos_na_rede,
        (depois.bytes_da_rede - antes.bytes_da_rede) as f64 / 1e6,
        (depois.bytes_do_cache - antes.bytes_do_cache) as f64 / 1e6,
        conta.lotes.len(),
        conta.perto,
        conta.longe,
        conta.geometria as f64 / 1e6,
        conta.texturas.len(),
        conta.bytes_de_textura() as f64 / 1e6,
        resumo.faltando.len(),
        resumo.avisos,
        conta.partes,
        conta.extra.join("; "),
    );
    for f in resumo.faltando.iter().take(15) {
        println!("   falta: {f}");
    }
    (conta, resumo.faltando)
}

const ELVEN: [f32; 2] = [46588.0, 60503.0];

#[test]
#[ignore = "precisa dos arquivos do cliente anterior"]
fn elven_e_vizinhos() {
    let _s = Servidor::subir();
    let cache = Rc::new(CacheMemoria::default());
    let a = abrir(cache.clone(), Perfil::Astc);
    let (frio, faltando) = carregar(&a, "21_19", Some(ELVEN));
    assert_eq!(frio.progresso, 1.0);
    assert!(faltando.is_empty(), "{faltando:?}");

    // Segunda visita: outro programa, mesmo cache.
    let b = abrir(cache.clone(), Perfil::Astc);
    let (quente, _) = carregar(&b, "21_19", Some(ELVEN));
    assert_eq!(quente.perto + quente.longe, frio.perto + frio.longe);

    // Um arquivo estragado no cache é baixado de novo.
    let chave = cache
        .chaves()
        .into_iter()
        .find(|k| k.ends_with(".chunk"))
        .unwrap();
    assert!(cache.corromper(&chave));
    let d = abrir(cache.clone(), Perfil::Astc);
    carregar(&d, "21_19", Some(ELVEN));
    assert_eq!(d.pacote.baixador.metricas().corrompidos, 1);

    let mapas = block_on(a.pacote.mapas(&Cancelamento::novo())).unwrap();
    for (dx, dy) in [
        (-1, -1),
        (0, -1),
        (1, -1),
        (-1, 0),
        (1, 0),
        (-1, 1),
        (0, 1),
        (1, 1),
    ] {
        let tile = format!("{}_{}", 21 + dx, 19 + dy);
        if !mapas.contains(&tile) {
            println!("== {tile}: não existe");
            continue;
        }
        a.pacote.soltar_chunks();
        carregar(&a, &tile, None);
        let inicio = Instant::now();
        match block_on(a.carregar_anel(&tile, &Cancelamento::novo())) {
            Ok(anel) => println!(
                "   anel: {} ms, chão {:?}",
                inicio.elapsed().as_millis(),
                anel.chao.map(|t| (t.largura, t.formato))
            ),
            Err(e) => println!("   anel: {e}"),
        }
    }
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior"]
fn elven_no_computador() {
    let _s = Servidor::subir();
    let a = abrir(Rc::default(), Perfil::Bc7);
    let (_, faltando) = carregar(&a, "21_19", Some(ELVEN));
    assert!(faltando.is_empty(), "{faltando:?}");
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior"]
fn gremlin_e_guerreiro() {
    let _s = Servidor::subir();
    let c = Cancelamento::novo();
    for perfil in [Perfil::Astc, Perfil::Bc7] {
        let a = abrir(Rc::default(), perfil);
        let inicio = Instant::now();
        let g = block_on(a.carregar_criatura(20001, Prioridade::P1, &c)).unwrap();
        println!(
            "== {perfil:?} gremlin {}: {} ms; {} vértices, {} animações, {:.2} MB; texturas {:?}; faltando {:?}; {:?}",
            g.id_modelo,
            inicio.elapsed().as_millis(),
            arquivos::leitores::gltf::vertices_de(&g.modelo),
            g.modelo.animacoes.len(),
            arquivos::leitores::gltf::bytes_de(&g.modelo) as f64 / 1e6,
            g.texturas
                .values()
                .map(|t| (t.largura, t.formato))
                .collect::<Vec<_>>(),
            g.faltando,
            g.movimentos,
        );
        assert!(g.faltando.is_empty());
        let extra = block_on(a.clipes_do_npc(20003, &c)).unwrap();
        println!("   clipes extras: {:?}", extra.map(|m| m.animacoes.len()));

        // Itens: 1146/1147 (Squire), 1/2 (espadas), 18 (escudo), 1665 (se não existir, só registra).
        let aparencia = Aparencia {
            rosto: Some(1),
            peito: 21,
            pernas: 28,
            mao_direita: 1,
            mao_esquerda: 18,
            ..Aparencia::default()
        };
        let inicio = Instant::now();
        let p = block_on(a.carregar_personagem(&aparencia, Prioridade::P0, &c)).unwrap();
        println!(
            "== {perfil:?} {}: {} ms; corpo {} vértices, {} animações, {:.2} MB; peças {}, presos {:?}, escondidos {:?}, postura {}; {} texturas ({:.1} MB); faltando {:?}",
            p.id_modelo,
            inicio.elapsed().as_millis(),
            arquivos::leitores::gltf::vertices_de(&p.corpo),
            p.corpo.animacoes.len(),
            arquivos::leitores::gltf::bytes_de(&p.corpo) as f64 / 1e6,
            p.pecas.len(),
            p.presos.iter().map(|x| x.osso.as_str()).collect::<Vec<_>>(),
            p.esconder,
            p.postura,
            p.texturas.len(),
            p.texturas.values().map(|t| t.bytes()).sum::<usize>() as f64 / 1e6,
            p.faltando,
        );
        assert!(p.faltando.is_empty(), "{:?}", p.faltando);
        assert!(p.texturas.keys().any(|k| k.starts_with("/faces/")));
    }
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior"]
fn cancelar_para_a_carga() {
    let _s = Servidor::subir();
    let a = abrir(Rc::default(), Perfil::Astc);
    let c = Cancelamento::novo();
    let mut partes = 0;
    let r = block_on(
        a.carregar_mapa("21_19", &OpcoesDeMapa::default(), &c, &mut |_, _| {
            partes += 1;
            c.cancelar();
        }),
    );
    assert_eq!(r.unwrap_err(), Erro::Cancelado);
    assert_eq!(partes, 1);
}
