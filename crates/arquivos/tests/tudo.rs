//! Prova contra os arquivos do cliente anterior, tudo em paralelo (portas 8531 a 8534):
//! `cargo test -p arquivos --release -j 3 --test tudo -- --ignored --nocapture --test-threads=1`
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
#![cfg(not(target_arch = "wasm32"))]

use arquivos::cache::CacheMemoria;
use arquivos::mapa::OpcoesDeMapa;
use arquivos::mapa::tipos::ParteMapa;
use arquivos::seres::extras::aparencia_inicial;
use arquivos::seres::tipos::Aparencia;
use arquivos::transporte::Http;
use arquivos::{Arquivos, Cancelamento, Perfil, PerfilRede, Prioridade};
use futures_executor::block_on;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::rc::Rc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

fn do_jogo() -> String {
    std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into())
}

struct Servidor(Child, u16);

impl Servidor {
    fn subir(porta: u16) -> Self {
        let web = std::env::temp_dir().join("arquivos-web-vazia");
        std::fs::create_dir_all(&web).unwrap();
        let mut filho = Command::new("node")
            .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/servidor.mjs"))
            .arg(do_jogo())
            .arg(porta.to_string())
            .arg(web)
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("node");
        let mut linhas = BufReader::new(filho.stdout.take().unwrap()).lines();
        let pronto = linhas.any(|l| l.is_ok_and(|l| l == "pronto"));
        assert!(pronto, "o servidor não subiu (porta {porta} ocupada?)");
        Self(filho, porta)
    }

    fn abrir(&self, perfil: Perfil) -> Arquivos<Http> {
        let rede = PerfilRede {
            celular: perfil == Perfil::Astc,
            multiplexado: true,
            restrita: false,
        };
        Arquivos::novo(
            Http::novo(format!("127.0.0.1:{}", self.1)),
            Rc::new(CacheMemoria::default()),
            perfil,
            rede,
        )
    }
}

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Roda `f` sobre os itens em 8 linhas, cada uma com o seu carregador (que se renova para a
/// memória de catálogos e chunks não crescer).
fn em_paralelo<I: Sync>(
    s: &Servidor,
    perfil: Perfil,
    itens: &[I],
    f: impl Fn(&Arquivos<Http>, &I) + Sync,
) {
    let vez = AtomicUsize::new(0);
    std::thread::scope(|escopo| {
        for _ in 0..8 {
            escopo.spawn(|| {
                let a = s.abrir(perfil);
                while let Some(item) = itens.get(vez.fetch_add(1, Ordering::Relaxed)) {
                    f(&a, item);
                    a.pacote.soltar_chunks();
                }
            });
        }
    });
}

/// Problema → onde apareceu.
#[derive(Default)]
struct Problemas(Mutex<BTreeMap<String, BTreeSet<String>>>);

impl Problemas {
    fn anotar(&self, onde: &str, o_que: impl Into<String>) {
        self.0
            .lock()
            .unwrap()
            .entry(o_que.into())
            .or_default()
            .insert(onde.to_string());
    }

    fn tabela(&self, titulo: &str) {
        let t = self.0.lock().unwrap();
        println!("\n## {titulo}: {} problema(s)", t.len());
        for (o_que, onde) in t.iter() {
            let exemplos: Vec<&str> = onde.iter().take(6).map(String::as_str).collect();
            println!("| {o_que} | {}x | {} |", onde.len(), exemplos.join(", "));
        }
    }
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior"]
fn todos_os_mapas() {
    let s = Servidor::subir(8531);
    let c = Cancelamento::novo();
    let mapas = block_on(s.abrir(Perfil::Astc).pacote.mapas(&c)).unwrap();
    let problemas = Problemas::default();
    let (objetos, interiores, feitos) = (
        AtomicUsize::new(0),
        AtomicUsize::new(0),
        AtomicUsize::new(0),
    );
    let inicio = Instant::now();
    em_paralelo(&s, Perfil::Astc, &mapas, |a, tile| {
        let c = Cancelamento::novo();
        let mut folhas = Vec::new();
        let mut interior = false;
        let r =
            block_on(a.carregar_mapa(
                tile,
                &OpcoesDeMapa::default(),
                &c,
                &mut |parte, _| match parte {
                    ParteMapa::Info(i) => interior = i.cena.interior,
                    ParteMapa::Objetos { objetos: o, .. } => {
                        let n: usize = o.lotes.iter().map(|l| l.instancias.len()).sum();
                        objetos.fetch_add(n, Ordering::Relaxed);
                    }
                    ParteMapa::Predios(p) => folhas.extend(p.luzes.iter().map(|l| l.folha)),
                    _ => {}
                },
            ));
        match r {
            Ok(r) => {
                for f in r.faltando {
                    let nome = f.rsplit_once('/').map_or(f.as_str(), |x| x.1);
                    problemas.anotar(tile, format!("textura {nome}"));
                }
                for av in r.avisos {
                    problemas.anotar(tile, av);
                }
                feitos.fetch_add(1, Ordering::Relaxed);
            }
            Err(e) => problemas.anotar(tile, format!("mapa não carregou: {e}")),
        }
        interiores.fetch_add(usize::from(interior), Ordering::Relaxed);
        folhas.sort_unstable();
        folhas.dedup();
        // As outras seis horas da luz gravada (a carga já trouxe a atual e a próxima).
        for variante in [0, 1, 2, 3, 6, 7] {
            match block_on(a.luz_gravada(tile, &folhas, variante, Prioridade::P2, &c)) {
                Ok((_, faltando)) => {
                    for f in faltando {
                        problemas.anotar(tile, format!("luz gravada {f}"));
                    }
                }
                Err(e) => problemas.anotar(tile, format!("luz gravada: {e}")),
            }
        }
        if let Err(e) = block_on(a.audio_do_mapa(tile, &c)) {
            problemas.anotar(tile, format!("audio.json: {e}"));
        }
        if let Err(e) = block_on(a.passos_do_mapa(tile, &c)) {
            problemas.anotar(tile, format!("steps.json: {e}"));
        }
        if let Err(e) = block_on(a.fumaca_do_mapa(tile, &c)) {
            problemas.anotar(tile, format!("smoke.json: {e}"));
        }
        if !interior && let Err(e) = block_on(a.carregar_anel(tile, &c)) {
            problemas.anotar(tile, format!("anel: {e}"));
        }
    });
    println!(
        "{} mapas, {} completos, {} masmorras, {} objetos, {:.0} s; Lobby no índice: {}",
        mapas.len(),
        feitos.load(Ordering::Relaxed),
        interiores.load(Ordering::Relaxed),
        objetos.load(Ordering::Relaxed),
        inicio.elapsed().as_secs_f32(),
        mapas.iter().any(|m| m == "Lobby"),
    );
    problemas.tabela("mapas");
}

/// (nome, peito, pernas, luvas, botas, arma)
const ALTOS: [(&str, i32, i32, i32, i32, i32); 2] = [
    ("S pesada", 6373, 6374, 6375, 6376, 6364),
    ("S robe", 6383, 0, 6384, 6385, 6366),
];

#[test]
#[ignore = "precisa dos arquivos do cliente anterior"]
fn personagens_criaturas_e_o_resto() {
    let s = Servidor::subir(8532);
    let inicio = Instant::now();
    let mut jogadores = Vec::new();
    for raca in 0..5 {
        for sexo in 0..2 {
            for mistico in [false, true] {
                let Some(base) = aparencia_inicial(raca, sexo, mistico) else {
                    continue;
                };
                let (nome, peito, pernas, luvas, botas, arma) = ALTOS[usize::from(mistico)];
                let alto = Aparencia {
                    rosto: Some(2),
                    peito,
                    pernas,
                    luvas,
                    botas,
                    mao_direita: arma,
                    ..base
                };
                jogadores.push(("inicial", base));
                jogadores.push((nome, alto));
            }
        }
    }
    for perfil in [Perfil::Astc, Perfil::Bc7] {
        let problemas = Problemas::default();
        em_paralelo(&s, perfil, &jogadores, |a, (nome, ap)| {
            let onde = format!("r{} s{} c{} {nome}", ap.raca, ap.sexo, ap.classe);
            match block_on(a.carregar_personagem(ap, Prioridade::P0, &Cancelamento::novo())) {
                Ok(p) => {
                    for f in p.faltando {
                        problemas.anotar(&onde, f);
                    }
                }
                Err(e) => problemas.anotar(&onde, e.to_string()),
            }
        });
        problemas.tabela(&format!("{} personagens {perfil:?}", jogadores.len()));
    }

    // 30 criaturas de malhas diferentes, espalhadas pela tabela.
    let a = s.abrir(Perfil::Astc);
    let c = Cancelamento::novo();
    let tabela: serde_json::Value = serde_json::from_slice(
        &block_on(
            a.pacote
                .arquivo("/gamedata/npcgrp.json", Prioridade::P0, &c),
        )
        .unwrap(),
    )
    .unwrap();
    let mut por_malha = BTreeMap::new();
    for (id, v) in tabela.as_object().unwrap() {
        let malha = v["mesh"].as_str().unwrap_or("").to_string();
        if !malha.is_empty() {
            por_malha.entry(malha).or_insert(id.parse::<u32>().unwrap());
        }
    }
    let passo = por_malha.len() / 30;
    let mut npcs: Vec<u32> = por_malha
        .values()
        .step_by(passo)
        .take(30)
        .copied()
        .collect();
    // Gremlin, lobo de estimação, strider e wyvern de montaria.
    npcs.extend([20001, 12077, 12526, 12621]);
    let problemas = Problemas::default();
    em_paralelo(&s, Perfil::Astc, &npcs, |a, &npc| {
        let c = Cancelamento::novo();
        let onde = npc.to_string();
        match block_on(a.carregar_criatura(npc, Prioridade::P1, &c)) {
            Ok(g) => {
                for f in g.faltando {
                    problemas.anotar(&onde, format!("textura {f}"));
                }
            }
            Err(e) => problemas.anotar(&onde, e.to_string()),
        }
        if let Err(e) = block_on(a.efeitos_de_npc(None, npc, &c)) {
            problemas.anotar(&onde, e.to_string());
        }
    });
    problemas.tabela(&format!("{} criaturas", npcs.len()));

    for tipo in [1, 2] {
        let npc = if tipo == 1 { 12526 } else { 12621 };
        let m = block_on(a.carregar_montaria(tipo, npc, Prioridade::P1, &c))
            .unwrap()
            .unwrap();
        let cavaleiro =
            block_on(a.carregar_personagem(&Aparencia::default(), Prioridade::P1, &c)).unwrap();
        println!(
            "montaria {tipo}: {} osso={} clipe no corpo={}",
            m.criatura.id_modelo,
            m.criatura.modelo.nos.iter().any(|n| n.nome == "Bone15"),
            cavaleiro
                .corpo
                .animacoes
                .iter()
                .any(|x| x.nome == m.clipe_cavaleiro),
        );
    }

    // Com as portas lidas, o mapa sai sem as assadas.
    let contar = |a: &Arquivos<Http>| {
        let mut n = 0;
        block_on(
            a.carregar_mapa("17_22", &OpcoesDeMapa::default(), &c, &mut |p, _| {
                if let ParteMapa::Objetos { objetos, .. } = p {
                    n += objetos
                        .lotes
                        .iter()
                        .map(|l| l.instancias.len())
                        .sum::<usize>();
                }
            }),
        )
        .unwrap();
        n
    };
    let antes = contar(&s.abrir(Perfil::Astc));
    let portas = block_on(a.carregar_portas(&c)).unwrap();
    let depois = contar(&a);
    let donas = portas
        .portas
        .values()
        .filter(|p| p.tile == "17_22" && p.server)
        .count();
    println!("17_22: {antes} objetos, {depois} sem as {donas} portas do servidor");
    assert!(donas > 0 && antes - depois >= donas);
    let mut malhas = BTreeMap::new();
    for (&id, p) in &portas.portas {
        for (grau, nome) in p.grades.iter().enumerate() {
            malhas.entry(nome.clone()).or_insert((id, grau));
        }
    }
    let malhas: Vec<(String, (u32, usize))> = malhas.into_iter().collect();
    let problemas = Problemas::default();
    em_paralelo(&s, Perfil::Astc, &malhas, |a, (nome, (id, grau))| {
        let c = Cancelamento::novo();
        match block_on(a.modelo_de_porta(*id, *grau, Prioridade::P1, &c)) {
            Ok(m) => {
                for t in m.materiais.iter().filter_map(|m| m.textura.as_deref()) {
                    if let Err(e) = block_on(a.textura(t, false, Prioridade::P1, &c)) {
                        problemas.anotar(nome, format!("textura {t}: {e}"));
                    }
                }
            }
            Err(e) => problemas.anotar(nome, e.to_string()),
        }
    });
    problemas.tabela(&format!(
        "{} portas, {} malhas",
        portas.portas.len(),
        malhas.len()
    ));

    let itens = [
        57, 1, 2, 6, 18, 425, 1060, 1061, 1146, 1539, 2369, 2370, 5592, 6364, 6373, 6622,
    ];
    let problemas = Problemas::default();
    em_paralelo(&s, Perfil::Astc, &itens, |a, &item| {
        let c = Cancelamento::novo();
        match block_on(a.carregar_drop(item, Prioridade::P1, &c)) {
            Ok(Some(d)) => {
                let onde = format!("item {item}");
                if let Some(l) = d.lacuna {
                    problemas.anotar(&onde, l);
                }
                for f in d.faltando {
                    problemas.anotar(&onde, format!("textura {f}"));
                }
            }
            Ok(None) => problemas.anotar(&item.to_string(), "sem registro"),
            Err(e) => problemas.anotar(&item.to_string(), e.to_string()),
        }
    });
    problemas.tabela(&format!("{} itens no chão", itens.len()));

    // Efeitos: dados e todas as texturas do manifesto.
    let d = block_on(a.carregar_dados_de_efeitos(Prioridade::P1, &c)).unwrap();
    let todas = block_on(a.classes_de_efeito(&c)).unwrap();
    println!(
        "\nefeitos: classes {} + {} KB, magias {} KB, malhas {} KB",
        d.classes.len() / 1024,
        todas.len() / 1024,
        d.magias.len() / 1024,
        (d.malhas_json.len() + d.malhas_bin.len()) / 1024,
    );
    let fx: serde_json::Value = serde_json::from_slice(
        &block_on(
            a.pacote
                .arquivo("/fx-ktx2/manifest.json", Prioridade::P0, &c),
        )
        .unwrap(),
    )
    .unwrap();
    let nomes: Vec<String> = fx["entries"]
        .as_object()
        .unwrap()
        .keys()
        .map(|k| k.strip_prefix("/native_utx/").unwrap_or(k).to_string())
        .collect();
    for perfil in [Perfil::Astc, Perfil::Bc7] {
        let problemas = Problemas::default();
        em_paralelo(&s, perfil, &nomes, |a, nome| {
            let c = Cancelamento::novo();
            let lida = block_on(a.textura_de_efeito(nome, Prioridade::P1, &c));
            assert!(
                lida.as_ref().is_ok_and(|t| t.srgb) || lida.is_err(),
                "{nome}"
            );
            if let Err(e) = lida {
                problemas.anotar(nome, e.to_string());
            }
        });
        problemas.tabela(&format!("{} texturas de efeito {perfil:?}", nomes.len()));
    }

    let audio = block_on(a.audio(&c)).unwrap();
    let ios = block_on(a.audio_ios(&c)).unwrap().unwrap();
    let notas = block_on(a.notas_de_passo(&c)).unwrap();
    let passos: BTreeSet<&str> = notas
        .banks
        .values()
        .flat_map(|g| g.values().flatten())
        .map(String::as_str)
        .collect();
    let problemas = Problemas::default();
    for r in &passos {
        match audio.url_de_efeito(r, None) {
            Some(u) => {
                if let Err(e) = block_on(a.som(&u, Prioridade::P3, &c)) {
                    problemas.anotar(r, e.to_string());
                }
            }
            None => problemas.anotar(r, "fora do manifesto"),
        }
    }
    let musica = audio.url_de_musica("nt_elf", Some(&ios)).unwrap();
    block_on(a.som(&musica, Prioridade::P3, &c)).unwrap();
    println!(
        "áudio: {} sons, {} músicas, {} de iPhone, {} modelos com pisada",
        audio.sfx.len(),
        audio.music.len(),
        ios.files.len(),
        notas.pawns.len()
    );
    problemas.tabela(&format!("{} sons de pisada", passos.len()));
    println!("\ntotal: {:.0} s", inicio.elapsed().as_secs_f32());
}
