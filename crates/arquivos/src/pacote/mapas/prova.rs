//! Prova inteira: os pacotes dos 150 mapas abertos pelo código do jogo, com o índice e os
//! manifestos de verdade. Arquivo solto de pacote responde 404: o que o pacote não entregar, ou
//! entregar em versão que o manifesto não aceita, é falha.
//! `cargo test -p arquivos --release --lib prova_dos_mapas -- --ignored --nocapture`
use super::*;
use crate::cache::{Cache, Entrada};
use crate::leitores::cena::Cena;
use crate::transporte::Resposta;
use crate::{Arquivos, Perfil, PerfilRede};
use futures_executor::block_on;
use std::collections::HashSet;
use std::time::{Duration, Instant};

const SAIDA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../saida");

fn do_jogo() -> String {
    std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into())
}

fn chave_de(perfil: &str) -> String {
    let pacote = std::env::var(format!("PACOTE_{}", perfil.to_uppercase())).unwrap_or_else(|_| {
        format!(
            "{}/assets/rebuild/full/ktx2-runtime-chunks-scene-v10-{perfil}",
            do_jogo()
        )
    });
    format!("{pacote}/key.json")
}

/// Os arquivos do cliente anterior e de `saida`; `recusados` são os soltos que têm de vir do pacote.
#[derive(Clone, Default)]
struct Pastas(Rc<RefCell<HashSet<String>>>);

impl Transporte for Pastas {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let url = url.split('?').next().unwrap_or(url);
        let onde = if let Some(r) = url.strip_prefix("/rs/dados/pacote/") {
            Some(format!("{SAIDA}/pacote/{r}"))
        } else if let Some(r) = url.strip_prefix("/ktx2-pkg/") {
            r.strip_suffix("/key").map(chave_de)
        } else if url.starts_with("/scene-index") {
            Some(format!("{}/assets/world{url}", do_jogo()))
        } else {
            let recusado = self.0.borrow().contains(url);
            url.strip_prefix("/scenes/")
                .filter(|_| !recusado)
                .map(|r| format!("{}/assets/world/{r}", do_jogo()))
        };
        let corpo = onde.and_then(|o| std::fs::read(o).ok()).map(Bytes::from);
        let r = Resposta {
            status: if corpo.is_some() { 200 } else { 404 },
            corpo: corpo.unwrap_or_default(),
        };
        async move { Ok(r) }.boxed_local()
    }
    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

/// Nada fica guardado: é sempre o que o pacote de agora entrega.
struct SemCache;

impl Cache for SemCache {
    fn ler(&self, _: &str) -> LocalBoxFuture<'static, Option<Bytes>> {
        async { None }.boxed_local()
    }
    fn gravar(&self, _: &str, _: Bytes) -> LocalBoxFuture<'static, bool> {
        async { true }.boxed_local()
    }
    fn apagar(&self, _: &str) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
    fn entradas(&self) -> LocalBoxFuture<'static, Vec<Entrada>> {
        async { Vec::new() }.boxed_local()
    }
    fn limpar(&self) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

/// O que o motor pede por nome: as misturas do chão e a grama.
fn citados(cena: &Cena, pasta: &str) -> Vec<String> {
    let mut v: Vec<String> = cena.layers.iter().filter_map(|l| l.splat.clone()).collect();
    if !cena.interior
        && let Ok(d) = std::fs::read(format!("{pasta}/decolayers.json"))
        && let Ok(f) = serde_json::from_slice::<serde_json::Value>(&d)
    {
        v.push("decolayers.bin".into());
        let camadas = f["layers"].as_array().into_iter().flatten();
        v.extend(camadas.filter_map(|l| l["gltf"].as_str().map(str::to_string)));
    }
    v.retain(|n| std::path::Path::new(&format!("{pasta}/{n}")).is_file());
    v
}

fn conferir(perfil: Perfil) {
    let nome = perfil.nome();
    let rede = PerfilRede {
        celular: perfil == Perfil::Astc,
        multiplexado: true,
        restrita: false,
    };
    let pastas = Pastas::default();
    let a = Arquivos::novo(pastas.clone(), Rc::new(SemCache), perfil, rede);
    let p = &a.pacote;
    let c = Cancelamento::novo();
    let tiles = block_on(p.mapas(&c)).unwrap();
    let indice = block_on(p.indice_de_mapas(&c)).unwrap();
    let (mut mapas, mut arquivos, mut bytes, mut pacotes) = (0, 0, 0, 0);
    let (mut abrindo, mut pior) = (Duration::ZERO, Duration::ZERO);
    for tile in &tiles {
        let pasta = format!("{}/assets/world/{tile}", do_jogo());
        let Ok(cena) = std::fs::read(format!("{pasta}/scene.json")) else {
            continue;
        };
        let cena = Cena::ler("scene.json", &cena).unwrap();
        block_on(p.abrir_cena(tile, Prioridade::P0, &c)).unwrap();
        let _uso = p.usar_mapa(tile, &[Grupo::Anel, Grupo::Mapa]);
        let mut dentro = Vec::new();
        for grupo in [Grupo::Anel, Grupo::Mapa] {
            if indice.item(tile, grupo).is_none() {
                continue;
            }
            let pressa = Cell::new(Prioridade::P0);
            let antes = Instant::now();
            let aberto = block_on(p.trazer_pacote(tile, grupo, &pressa))
                .unwrap_or_else(|| panic!("{tile} {grupo:?} não abriu"));
            abrindo += antes.elapsed();
            pior = pior.max(antes.elapsed());
            pacotes += 1;
            for n in aberto.arquivos.keys() {
                assert_eq!(grupo_de(n, nome), Some(grupo), "{tile}/{n}");
                dentro.push(n.clone());
            }
        }
        for n in &dentro {
            pastas.0.borrow_mut().insert(format!("/scenes/{tile}/{n}"));
        }
        for n in &dentro {
            let url = format!("/scenes/{tile}/{n}");
            let veio = block_on(p.arquivo(&url, Prioridade::P0, &c))
                .unwrap_or_else(|e| panic!("{url}: {e}"));
            let original = std::fs::read(format!("{pasta}/{n}")).unwrap();
            assert!(veio == original, "diferente: {url}");
            (arquivos, bytes) = (arquivos + 1, bytes + veio.len());
        }
        for n in citados(&cena, &pasta) {
            assert!(dentro.contains(&n), "{tile}/{n} ficou fora do pacote");
        }
        mapas += 1;
    }
    println!(
        "{nome}: {mapas} mapas, {pacotes} pacotes, {arquivos} arquivos idênticos ({} MB); \
         baixar do disco, decifrar e abrir: média {:?} por pacote, pior {pior:?}",
        bytes / 1_000_000,
        abrindo / pacotes.max(1),
    );
    assert_eq!(mapas, 150);
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior e de saida/pacote"]
fn prova_dos_mapas_computador() {
    conferir(Perfil::Bc7);
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior e de saida/pacote"]
fn prova_dos_mapas_celular() {
    conferir(Perfil::Astc);
}
