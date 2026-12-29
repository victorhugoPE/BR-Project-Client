//! Medida com os arquivos de verdade do cliente anterior (só leitura), pelo servidor de teste de `arquivos`:
//! `cargo test -p app --release --test memoria_de_seres -- --ignored --nocapture`
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
#![cfg(not(target_arch = "wasm32"))]

use app::carga::Entrega;
use app::fio::{Escritor, Leitor};
use app::povo::{Chave, Povo, Tarefa};
use app::ser::SerPronto;
use arquivos::cache::CacheMemoria;
use arquivos::leitores::gltf::bytes_de;
use arquivos::transporte::Http;
use arquivos::{Arquivos, Cancelamento, Perfil, PerfilRede, Prioridade};
use contratos::modelo::Modelo;
use regras::{Jogo, SemCena};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::rc::Rc;
use std::sync::{Arc, Weak};

const PORTA: u16 = 8539;

struct Servidor(Child);

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn do_jogo() -> String {
    std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into())
}

fn subir() -> Servidor {
    let web = std::env::temp_dir().join("app-web-vazia");
    std::fs::create_dir_all(&web).unwrap();
    let mut filho = Command::new("node")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../arquivos/tests/servidor.mjs"
        ))
        .arg(do_jogo())
        .arg(PORTA.to_string())
        .arg(web)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("node");
    let mut linhas = BufReader::new(filho.stdout.take().unwrap()).lines();
    assert!(
        linhas.any(|l| l.is_ok_and(|l| l == "pronto")),
        "o servidor não subiu (porta {PORTA} ocupada?)"
    );
    Servidor(filho)
}

/// Modelos já vistos de um lado, sem segurá-los: o que ainda está vivo é o que se gasta.
#[derive(Default)]
struct Vivos(HashMap<usize, Weak<Modelo>>);

impl Vivos {
    fn ver(&mut self, m: &Arc<Modelo>) {
        self.0.insert(Arc::as_ptr(m) as usize, Arc::downgrade(m));
    }

    fn mb(&self) -> f64 {
        let soma: usize = self
            .0
            .values()
            .filter_map(Weak::upgrade)
            .map(|m| bytes_de(&m))
            .sum();
        soma as f64 / 1e6
    }
}

struct Mundo {
    arquivos: Arquivos<Http>,
    escritor: Escritor,
    leitor: Leitor,
    povo: Povo,
    jogo: Jogo,
    pesado: Vivos,
    motor: Vivos,
    cargas: usize,
    ultima: Option<Chave>,
    anterior: Option<i32>,
    agora: f64,
}

impl Mundo {
    fn receber(&mut self, m: Value) {
        self.agora += 0.1;
        self.jogo
            .receber_recebida(&rede::interpretar(&m.to_string()), self.agora);
    }

    /// Sai quem estava, entra o novo, e o que o povo pedir atravessa as duas tarefas.
    fn trocar(&mut self, id: i32, aparencia: &Value) {
        if let Some(velho) = self.anterior.replace(id) {
            self.receber(json!({"op": "remove", "id": velho}));
        }
        let mut m = aparencia.clone();
        m["op"] = json!("addPlayer");
        m["id"] = json!(id);
        self.receber(m);
        for _ in 0..2 {
            self.jogo.passo(0.016, self.agora, &SemCena);
            self.povo.sincronizar(&self.jogo);
            let pedidos: Vec<Chave> = self
                .povo
                .tarefas()
                .filter_map(|t| match t {
                    Tarefa::Pedir(c) => Some(c),
                    _ => None,
                })
                .collect();
            for chave in pedidos {
                self.carregar(chave);
            }
        }
    }

    fn carregar(&mut self, chave: Chave) {
        let Chave::Jogador(v) = chave else { return };
        self.cargas += 1;
        self.ultima = Some(chave);
        let c = Cancelamento::novo();
        let p = pollster::block_on(self.arquivos.carregar_personagem(
            &v.into(),
            Prioridade::P0,
            &c,
        ))
        .unwrap();
        let ser = SerPronto::from(p);
        for m in modelos(&ser) {
            self.pesado.ver(m);
        }
        let (meta, blocos) = self.escritor.escrever(Entrega::Ser {
            chave,
            ser: Some(Box::new(ser)),
        });
        let Entrega::Ser { ser: Some(s), .. } = self.leitor.ler(&meta, blocos).unwrap() else {
            panic!("sem o ser");
        };
        for m in modelos(&s) {
            self.motor.ver(m);
        }
        self.povo
            .guardar_texturas(chave, s.texturas.keys().cloned().collect());
        self.povo.chegou(chave, Some(s.aparencia()));
    }
}

fn modelos(s: &SerPronto) -> impl Iterator<Item = &Arc<Modelo>> {
    std::iter::once(&s.corpo)
        .chain(&s.pecas)
        .chain(s.presos.iter().map(|p| &p.modelo))
}

/// Ids de itens de um lugar do corpo que têm malha.
fn itens(tabela: &Value, lugar: &str) -> Vec<i64> {
    let mut v: Vec<i64> = tabela["items"]
        .as_object()
        .unwrap()
        .iter()
        .filter(|(_, i)| i["slot"] == lugar)
        .filter_map(|(id, _)| id.parse().ok())
        .collect();
    v.sort_unstable();
    v
}

#[test]
#[ignore = "precisa dos arquivos do cliente anterior"]
fn memoria_dos_dois_lados_para_de_crescer() {
    let _servidor = subir();
    let rede = PerfilRede {
        celular: true,
        multiplexado: true,
        restrita: false,
    };
    let caminho = format!("{}/assets/gamedata/armormesh.json", do_jogo());
    let tabela: Value = serde_json::from_slice(&std::fs::read(caminho).unwrap()).unwrap();
    let [peitos, pernas, luvas, botas] =
        ["chest", "legs", "gloves", "feet"].map(|l| itens(&tabela, l));
    assert!(
        !peitos.is_empty() && !botas.is_empty(),
        "sem itens na tabela"
    );
    let armas = [0, 1, 2, 3, 6, 10, 68, 100];
    let aparencia = |i: usize| {
        let raca = i % 5;
        let classe = [0, 18, 31, 44, 53][raca];
        json!({"name": format!("j{i}"), "race": raca.to_string(), "classId": classe,
            "sex": (i / 5) % 2, "face": (i / 10) % 3, "x": 46600, "y": 60500, "z": -3540,
            "paperdoll": {"chest": peitos[i % peitos.len()], "legs": pernas[(i / 2) % pernas.len()],
                "gloves": luvas[i % luvas.len()], "feet": botas[i % botas.len()],
                "rhand": armas[i % armas.len()]}})
    };
    let mut m = Mundo {
        arquivos: Arquivos::novo(
            Http::novo(format!("127.0.0.1:{PORTA}")),
            Rc::new(CacheMemoria::default()),
            Perfil::Astc,
            rede,
        ),
        escritor: Escritor::default(),
        leitor: Leitor::default(),
        povo: Povo::default(),
        jogo: Jogo::novo(),
        pesado: Vivos::default(),
        motor: Vivos::default(),
        cargas: 0,
        ultima: None,
        anterior: None,
        agora: 1.0,
    };
    let mut da_mesma = None;
    for i in 0..200 {
        m.trocar(1000 + i as i32, &aparencia(i));
        if i == 3 {
            da_mesma = m.ultima;
        }
        if (i + 1) % 25 == 0 {
            println!(
                "{:3} aparências: pesado {:7.1} MB, motor {:7.1} MB, {} cargas",
                i + 1,
                m.pesado.mb(),
                m.motor.mb(),
                m.cargas
            );
        }
    }
    let (antes_pesado, antes_motor) = (m.pesado.mb(), m.motor.mb());
    let cargas = m.cargas;
    let mesma = aparencia(3);
    for i in 0..50 {
        // As `criaturas` soltaram uma textura: o corpo é pedido de novo.
        m.povo.perdeu(da_mesma.unwrap());
        m.trocar(5000 + i, &mesma);
    }
    println!(
        "a mesma 50 vezes: pesado {antes_pesado:.1} -> {:.1} MB, motor {antes_motor:.1} -> {:.1} MB, {} cargas",
        m.pesado.mb(),
        m.motor.mb(),
        m.cargas - cargas
    );
}
