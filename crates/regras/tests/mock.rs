//! Prova contra o servidor de mentira do cliente anterior (cliente anterior só é lido; o servidor sai sozinho quando
//! o teste fecha a entrada dele). Porta 8520.
//!   cargo test -p regras --test mock -- --ignored --nocapture
#![allow(clippy::unwrap_used, clippy::panic)]
mod comum;

use comum::Plano;
use contratos::pagina::ParaMotor;
use rede::mensagem::{Recebida, Servidor};
use rede::{Conexao, Evento, EventoTransporte, Pedido, Transporte};
use regras::Jogo;
use std::io::{BufRead, BufReader, ErrorKind};
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};

const PORTA: u16 = 8520;

#[derive(Default)]
struct Nativo {
    ws: Option<WebSocket<MaybeTlsStream<TcpStream>>>,
    abriu: bool,
}

impl Transporte for Nativo {
    fn abrir(&mut self, url: &str) {
        let (ws, _) = tungstenite::connect(url).unwrap();
        if let MaybeTlsStream::Plain(s) = ws.get_ref() {
            s.set_nonblocking(true).unwrap();
        }
        self.ws = Some(ws);
        self.abriu = true;
    }

    fn enviar(&mut self, texto: &str) -> bool {
        self.ws
            .as_mut()
            .is_some_and(|ws| ws.send(Message::text(texto)).is_ok())
    }

    fn fechar(&mut self) {
        if let Some(mut ws) = self.ws.take() {
            let _ = ws.close(None);
        }
    }

    fn proximo(&mut self) -> Option<EventoTransporte> {
        if std::mem::take(&mut self.abriu) {
            return Some(EventoTransporte::Abriu);
        }
        match self.ws.as_mut()?.read() {
            Ok(Message::Text(t)) => Some(EventoTransporte::Texto(t.to_string())),
            Ok(_) => None,
            Err(tungstenite::Error::Io(e)) if e.kind() == ErrorKind::WouldBlock => None,
            Err(_) => {
                self.ws = None;
                Some(EventoTransporte::Fechou)
            }
        }
    }
}

struct Servidorzinho(Child);

impl Drop for Servidorzinho {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn subir() -> Servidorzinho {
    let mut filho = Command::new("node")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../servidor/gateway-de-mentira.cjs"
        ))
        .arg(PORTA.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut linha = String::new();
    BufReader::new(filho.stdout.take().unwrap())
        .read_line(&mut linha)
        .unwrap();
    assert!(linha.contains("mock gateway"), "{linha}");
    Servidorzinho(filho)
}

#[test]
#[ignore = "precisa do Node e do cliente anterior"]
fn entra_cria_anda_e_mostra_posicoes() {
    let _servidor = subir();
    let mut conexao = Conexao::nova(Nativo::default(), "teste-nativo");
    let mut jogo = Jogo::novo();
    conexao.conectar(&format!("ws://127.0.0.1:{PORTA}"), 0.0);
    let inicio = Instant::now();
    let (mut antes, mut proxima_linha, mut entrou) = (0.0, 1.0, false);
    let (mut recebidas, mut enviadas, mut fase) = (0, 0, 0);
    let mut saiu_de = None;
    while inicio.elapsed() < Duration::from_secs(9) {
        let agora = inicio.elapsed().as_secs_f64();
        while let Some(e) = conexao.proximo(agora, true) {
            match e {
                Evento::Estado(contratos::pagina::EstadoConexao::Aberta) => {
                    conexao.pedir(&Pedido::Login {
                        device_id: "teste-nativo".to_owned(),
                    });
                }
                Evento::Recebido { msg, .. } => {
                    recebidas += 1;
                    jogo.receber_recebida(&msg, agora);
                    match msg {
                        Recebida::Mensagem(Servidor::AuthOk) => {
                            conexao.pedir(&Pedido::EnterChar { slot: 0 });
                        }
                        Recebida::Mensagem(Servidor::EntrarNoMundo(p)) => {
                            entrou = true;
                            let seres: Vec<String> = (0..6)
                                .map(|i| {
                                    let (x, y) = (p.x + 150 + i * 90, p.y + 200);
                                    let papel = if i % 2 == 0 { "walk" } else { "fight" };
                                    format!(
                                        r#"{{"id":{},"npcId":20001,"role":"{papel}","x":{x},"y":{y},"z":{},"to":{{"x":{x},"y":{},"z":{}}}}}"#,
                                        2000 + i,
                                        p.z,
                                        y + 400,
                                        p.z
                                    )
                                })
                                .collect();
                            conexao.enviar(&format!(
                                r#"{{"op":"benchSpawn","creatures":[{}]}}"#,
                                seres.join(",")
                            ));
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
        // Anda pelo manche entre 1 s e 4 s; depois mira e ataca.
        let manche = |jogo: &mut Jogo, y: f32| {
            jogo.entrada(&ParaMotor::Direcional { x: 0.0, y }, &Plano, agora);
        };
        if entrou && fase == 0 && agora > 1.0 {
            saiu_de = jogo.eu().map(|l| (l.x, l.y));
            manche(&mut jogo, -1.0);
            fase = 1;
        } else if fase == 1 && agora > 4.0 {
            manche(&mut jogo, 0.0);
            fase = 2;
        } else if fase == 2 && agora > 5.0 {
            jogo.proximo_alvo();
            if let Some(id) = jogo.alvo() {
                jogo.clicar(id);
                conexao.enviar(&format!(r#"{{"op":"benchFight","targetId":{id}}}"#));
            }
            fase = 3;
        }
        jogo.passo((agora - antes) as f32, agora, &Plano);
        antes = agora;
        for p in jogo.saidas() {
            enviadas += 1;
            conexao.pedir(&p);
        }
        if entrou && agora >= proxima_linha {
            proxima_linha += 1.0;
            let eu = jogo.eu().unwrap();
            let outro = jogo.seres().iter().find(|s| s.id == 2000);
            println!(
                "t={agora:4.1}s eu=({}, {}) alvo={:?} seres={} npc2000={:?}",
                eu.x,
                eu.y,
                jogo.alvo(),
                jogo.seres().len(),
                outro.map(|s| (s.pes.x, s.pes.z, s.gesto))
            );
        }
        std::thread::sleep(Duration::from_millis(16));
    }
    let eu = jogo.eu().unwrap();
    let (x, y) = saiu_de.unwrap();
    let andou = f64::from(eu.x - x).hypot(f64::from(eu.y - y));
    println!("recebidas={recebidas} enviadas={enviadas} andei={andou:.0} unidades L2");
    assert!(jogo.seres().len() == 7 && andou > 200.0 && jogo.alvo().is_some());
}
