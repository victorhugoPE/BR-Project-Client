//! Ordens do fluxo para o carregador (na outra tarefa ou nesta) e o que volta dele.
use super::{GRAFICOS, NUCLEO, despachar, enviar, magia, saguao, segundos, seres};
use crate::carga::{Carregador, Entrega, Pedido, Rede};
use crate::desenho::Desenho;
use crate::fio::Leitor;
use crate::fluxo::{Motivo, Ordem, Papel};
use arquivos::Perfil;
use arquivos::mapa::tipos::ParteMapa;
use arquivos::transporte::Fetch;
use contratos::pagina::DoMotor;
use mundo::chao::ChaoPreparado;
use regras::geodata::{Geodata, Meta};
use serde_json::{Value, json};
use std::cell::RefCell;
use std::rc::Rc;
use wasm_bindgen::prelude::*;

enum Carga {
    Outra(js_sys::Function),
    Aqui(Carregador<Fetch>),
}

#[derive(Default)]
struct Situacao {
    carga: Option<Carga>,
    /// Para onde pedir quando a placa disser o formato das texturas.
    pedir: Option<js_sys::Function>,
    celular: bool,
    ligando: bool,
    leitor: Leitor,
    rede: Rede,
    /// Carga atrás de cortina em andamento: motivo, mapa, começo e maior quadro.
    atual: Option<(Motivo, String, f64, f64)>,
    feitas: Vec<Value>,
    faltas: Vec<String>,
}

impl Situacao {
    /// Uma troca de mapa, para o diagnóstico.
    fn anotar(&mut self, motivo: Motivo, tile: &str, ms: f64, maior: f64) {
        self.feitas.push(json!({
            "motivo": nome(motivo), "mapa": tile,
            "ms": ms.round(), "maiorQuadroMs": maior.round(),
        }));
        if self.feitas.len() > 64 {
            self.feitas.remove(0);
        }
    }
}

/// Emissores (e a fumaça das chaminés) e água das regras de um mapa que saiu.
fn tirar_cena(tile: &str) {
    GRAFICOS.with_borrow_mut(|g| {
        if let Some(g) = g {
            g.efeitos.fumaca.descarregar(tile);
            g.efeitos.do_mapa.descarregar(tile);
        }
    });
    NUCLEO.with_borrow_mut(|n| {
        if let (Some(n), Some(o)) = (n, crate::zona::origem(tile)) {
            n.jogo.tirar_cena(o);
        }
    });
}

thread_local! {
    static SITUACAO: RefCell<Situacao> = RefCell::new(Situacao::default());
}

fn nome(m: Motivo) -> &'static str {
    match m {
        Motivo::Entrada => "entrada",
        Motivo::Teleporte => "teleporte",
        Motivo::Fronteira => "fronteira",
    }
}

pub(super) fn definir(pedir: Option<js_sys::Function>, celular: bool) {
    SITUACAO.with_borrow_mut(|s| {
        s.pedir = pedir;
        s.celular = celular;
    });
}

/// Liga o carregador (uma vez) com o formato de textura desta placa.
pub(super) async fn ligar(perfil: Perfil) {
    let (pedir, celular, ligando) =
        SITUACAO.with_borrow(|s| (s.pedir.clone(), s.celular, s.ligando));
    if ligando {
        return;
    }
    SITUACAO.with_borrow_mut(|s| s.ligando = true);
    let carga = match pedir {
        Some(f) => {
            let inicio = json!({"op": "iniciar", "perfil": perfil.nome(), "celular": celular});
            // Falha aqui aparece como carga que não anda; o erro vai ao console.
            if let Err(e) = f.call1(&JsValue::NULL, &JsValue::from_str(&inicio.to_string())) {
                web_sys::console::error_1(&e);
            }
            Carga::Outra(f)
        }
        None => Carga::Aqui(super::super::pesado::abrir(perfil, celular, Rc::new(receber)).await),
    };
    SITUACAO.with_borrow_mut(|s| s.carga = Some(carga));
    pedir_a_carga(Pedido::Indice);
}

pub(super) fn pedir_a_carga(p: Pedido) {
    SITUACAO.with_borrow_mut(|s| {
        match p {
            Pedido::Cancelar { id } => s.leitor.esquecer(id),
            Pedido::Reiniciar => s.leitor = Leitor::default(),
            _ => {}
        }
        match &s.carga {
            Some(Carga::Aqui(c)) => c.pedir(p, wasm_bindgen_futures::spawn_local),
            Some(Carga::Outra(f)) => {
                if let Ok(json) = serde_json::to_string(&p)
                    && let Err(e) = f.call1(&JsValue::NULL, &JsValue::from_str(&json))
                {
                    web_sys::console::error_1(&e);
                }
            }
            None => {}
        }
    });
}

pub(super) fn maior_quadro(ms: f64) {
    SITUACAO.with_borrow_mut(|s| {
        if let Some((.., maior)) = &mut s.atual {
            *maior = maior.max(ms);
        }
    });
}

/// Cumpre o que o fluxo pediu. Sem carregador ainda, as ordens esperam.
pub(super) fn cumprir() {
    if SITUACAO.with_borrow(|s| s.carga.is_none()) || GRAFICOS.with_borrow(Option::is_none) {
        return;
    }
    let ordens = NUCLEO.with_borrow_mut(|n| n.as_mut().map(|n| n.ordens()).unwrap_or_default());
    for ordem in ordens {
        match ordem {
            Ordem::Carregar {
                id,
                tile,
                papel,
                jogador,
                urgente,
            } => pedir_a_carga(match papel {
                Papel::Anel => Pedido::Anel { id, tile, urgente },
                p => Pedido::Mapa {
                    id,
                    tile,
                    aquecer: p == Papel::Aquecer,
                    vizinho: p == Papel::Vizinho,
                    jogador,
                },
            }),
            Ordem::Cancelar(id) => pedir_a_carga(Pedido::Cancelar { id }),
            Ordem::RemoverCentro(t) => {
                com_desenho(|d| d.remover(&t));
                tirar_cena(&t);
            }
            Ordem::Desmontar { tile, chao } => {
                com_desenho(|d| {
                    if chao {
                        d.so_o_chao(&tile);
                    } else {
                        d.remover(&tile);
                    }
                });
                tirar_cena(&tile);
            }
            Ordem::Promover(tile) => {
                com_desenho(|d| d.promover(&tile));
                SITUACAO.with_borrow_mut(|s| s.anotar(Motivo::Fronteira, &tile, 0.0, 0.0));
                pedir_a_carga(Pedido::Ambiente { tile });
            }
            Ordem::RemoverAnel(t) => com_desenho(|d| d.remover(&t)),
            Ordem::GeodataFora(t) => NUCLEO.with_borrow_mut(|n| {
                if let (Some(n), Some(o)) = (n, crate::zona::origem(&t)) {
                    n.jogo.tirar_geodata(o);
                }
            }),
            Ordem::CenaPronta => NUCLEO.with_borrow_mut(|n| {
                if let Some(n) = n {
                    n.cena_pronta();
                }
            }),
            Ordem::Cortina { motivo, tile } => {
                // Modelos e texturas do mapa antigo sem dono saem já.
                GRAFICOS.with_borrow_mut(|g| {
                    if let Some(g) = g {
                        g.criaturas.trocar_de_mapa();
                    }
                });
                SITUACAO.with_borrow_mut(|s| {
                    s.atual = Some((motivo, tile, segundos(), 0.0));
                });
            }
            Ordem::Revelou { .. } => SITUACAO.with_borrow_mut(|s| {
                if let Some((motivo, tile, desde, maior)) = s.atual.take() {
                    s.anotar(motivo, &tile, (segundos() - desde) * 1000.0, maior);
                }
            }),
            Ordem::PedirIndice => pedir_a_carga(Pedido::Indice),
            Ordem::Falhou(t) => enviar(&DoMotor::Erro {
                mensagem: format!("Não foi possível carregar o mapa {t}. Tentando de novo..."),
            }),
        }
    }
}

fn com_desenho(f: impl FnOnce(&mut Desenho)) {
    GRAFICOS.with_borrow_mut(|g| {
        if let Some(g) = g {
            f(&mut g.desenho);
        }
    });
}

/// Tira os blocos dos `ArrayBuffer` e lê a entrega.
pub(super) fn receber_do_fio(meta: &str, blocos: &js_sys::Array) {
    let blocos = blocos
        .iter()
        .map(|b| js_sys::Uint8Array::new(&b).to_vec().into())
        .collect();
    let lido = SITUACAO.with_borrow_mut(|s| {
        s.leitor.ler_vivas(meta, blocos, |id| {
            NUCLEO.with_borrow(|n| n.as_ref().is_some_and(|n| n.fluxo.destino(id).is_some()))
        })
    });
    match lido {
        Ok(Some(e)) => receber(e),
        Ok(None) => {}
        Err(e) => log::error!("{e}"),
    }
}

fn geodata(g: &arquivos::leitores::geodados::Geodados) -> Option<Geodata> {
    let meta = Meta {
        origin: g.origem,
        cell_size: f64::from(g.lado_celula),
        cells: i32::try_from(g.celulas).ok()?,
        ..Meta::default()
    };
    Geodata::nova(meta, g.dados.to_vec())
        .map_err(|e| log::warn!("geodata: {e}"))
        .ok()
}

fn parte_chegou(id: u32, tile: &str, parte: ParteMapa, progresso: f32) {
    let mut ambiente = None;
    NUCLEO.with_borrow_mut(|n| {
        let Some(n) = n else { return };
        // Carga cancelada: o que ainda chegar dela é jogado fora.
        let Some((_, papel)) = n.fluxo.destino(id) else {
            return;
        };
        n.fluxo.progresso(id, progresso);
        match &parte {
            ParteMapa::Geodados(g) => {
                if let Some(g) = geodata(g) {
                    if papel == Papel::Centro {
                        GRAFICOS.with_borrow_mut(|gr| {
                            if let Some(gr) = gr {
                                gr.desenho.braseiros(Some(&g));
                            }
                        });
                    }
                    n.jogo.colocar_geodata(g);
                    n.fluxo.chegou_geodata(tile);
                }
                return;
            }
            ParteMapa::Info(i) => {
                n.fluxo.info(id, i.cena.interior);
                if n.fluxo.destino(id).is_none() {
                    return;
                }
                colocar_cena(&mut n.jogo, &i.cena);
                ambiente = Some(i.cena.tile.clone());
            }
            ParteMapa::Predios(p) => {
                if let Some(piso) = &p.piso
                    && let Err(e) = n.jogo.colocar_piso_bsp(piso.dados.to_vec())
                {
                    log::warn!("{tile}: {e}");
                }
            }
            _ => {}
        }
        GRAFICOS.with_borrow_mut(|g| {
            if let Some(g) = g {
                g.desenho
                    .mapa(&g.placa, tile, papel == Papel::Centro, parte);
                n.jogo.reassentar();
            }
        });
    });
    if let Some(tile) = ambiente {
        pedir_a_carga(Pedido::Ambiente { tile });
    }
}

fn chao_chegou(id: u32, tile: &str, chao: ChaoPreparado, progresso: Option<f32>) {
    NUCLEO.with_borrow_mut(|n| {
        let Some(n) = n else { return };
        let Some((_, papel)) = n.fluxo.destino(id) else {
            return;
        };
        if let Some(p) = progresso {
            n.fluxo.progresso(id, p);
            if papel == Papel::Aquecer {
                return;
            }
        }
        GRAFICOS.with_borrow_mut(|g| {
            if let Some(g) = g {
                g.desenho.chao(tile, chao, progresso.is_some());
                n.jogo.reassentar();
            }
        });
    });
}

/// Água e piso de masmorra para as regras.
fn colocar_cena(jogo: &mut regras::Jogo, cena: &arquivos::leitores::cena::Cena) {
    let Some(origem) = crate::zona::origem(&cena.tile) else {
        return;
    };
    let agua = cena
        .water
        .iter()
        .map(|a| regras::agua::Agua {
            altura: f64::from(a.height),
            rect: a.rect.map(f64::from),
        })
        .collect();
    jogo.colocar_cena(origem, agua, crate::piso_de_masmorra(cena));
}

fn receber(e: Entrega) {
    match e {
        Entrega::Bytes {
            assunto,
            nome,
            partes,
        } => magia::recebido(assunto, &nome, &partes),
        Entrega::Dados(d) => seres::dados(&d),
        Entrega::Textura { nome, textura } => seres::textura(&nome, &textura),
        Entrega::Ser {
            chave: crate::povo::Chave::Saguao(ficha),
            ser,
        } => saguao::chegou(ficha, ser.map(|s| *s)),
        Entrega::Ser { chave, ser } => seres::chegou(chave, ser.map(|s| *s)),
        Entrega::Clipes { chave, modelo } => NUCLEO.with_borrow_mut(|n| {
            if let Some(n) = n {
                n.povo.clipes_chegaram(chave, &modelo);
            }
        }),
        Entrega::Mapas(m) => NUCLEO.with_borrow_mut(|n| {
            if let Some(n) = n {
                n.fluxo.disponiveis(m);
            }
        }),
        Entrega::Parte {
            id,
            tile,
            parte,
            progresso,
        } => parte_chegou(id, &tile, parte, progresso),
        Entrega::Objeto { chave, objeto } => super::coisas::chegou(chave, objeto.map(|o| *o)),
        Entrega::Icones { ordem, textura } => seres::icones(ordem, &textura),
        Entrega::Luz { tile, luzes } => GRAFICOS.with_borrow_mut(|g| {
            if let Some(g) = g {
                g.desenho.luz(&g.placa, &tile, &luzes);
            }
        }),
        Entrega::Chao {
            id,
            tile,
            chao,
            progresso,
        } => chao_chegou(id, &tile, *chao, progresso),
        Entrega::Fim {
            id,
            erro,
            faltas,
            rede,
        } => {
            SITUACAO.with_borrow_mut(|s| {
                s.rede = rede;
                for f in faltas {
                    if s.faltas.len() < 40 {
                        s.faltas.push(f);
                    }
                }
            });
            if let Some(e) = &erro {
                log::warn!("carga: {e}");
                if id == 0 {
                    enviar(&DoMotor::Erro {
                        mensagem: "Não foi possível ler a lista de mapas. Tentando de novo..."
                            .into(),
                    });
                }
            }
            NUCLEO.with_borrow_mut(|n| {
                if let Some(n) = n {
                    n.fluxo.terminou(id, erro.is_none());
                }
            });
        }
    }
    despachar();
}

/// Olho e alvo da câmera, na cena.
fn camera() -> Value {
    NUCLEO.with_borrow(|n| {
        n.as_ref().map_or(Value::Null, |n| {
            let c = n.jogo.camera();
            json!({"olho": c.olho.to_array(), "alvo": c.alvo.to_array()})
        })
    })
}

pub(super) fn diagnostico() -> Value {
    SITUACAO.with_borrow(|s| {
        json!({
            "tipo": "diagnostico",
            "camera": camera(),
            "efeitos": GRAFICOS.with_borrow(|g| g.as_ref().map(|g| json!({
                "flechas": g.efeitos.motor.flechas.len(),
                "particulas": g.efeitos.particulas(),
            }))),
            "emCurso": NUCLEO.with_borrow(|n| n.as_ref().map(|n| n.fluxo.em_curso())),
            "naPlaca": GRAFICOS.with_borrow_mut(|g| g.as_mut().map(|g| json!({
                "mundoPronto": g.desenho.completo(),
                "texturasDeSeres": g.criaturas.texturas_esperando(),
            }))),
            "hora": NUCLEO.with_borrow(|n| n.as_ref().map(|n| n.hora)),
            "cargas": s.feitas,
            "memoriaMotor": super::super::memoria(),
            "memoriaPesada": s.rede.memoria,
            "rede": s.rede,
            "faltas": s.faltas,
            "duasTarefas": matches!(s.carga, Some(Carga::Outra(_))),
        })
    })
}
