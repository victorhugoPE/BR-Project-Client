//! A tarefa do motor: recados da página, socket, quadro a 60 por segundo e a placa.
mod carga;
mod coisas;
mod magia;
mod npcs;
mod quadro;
mod saguao;
mod seres;

use crate::desenho::Desenho;
use crate::estado::{Estado, REMONTAGENS, espera_para_remontar};
use crate::medidor::Medidor;
use crate::nucleo::Nucleo;
use crate::perf::{Chaves, Janela};
use crate::resolucao::Resolucao;
use crate::ritmo::Ritmo;
use contratos::pagina::{DoMotor, ParaMotor};
use criaturas::texto::canvas::Canvas;
use criaturas::{Criaturas, Regras};
use efeitos::{Efeitos, Nivel};
use placa::{ErroPlaca, Opcoes, Placa, Quadro, wgpu};
use rede::web::SocketWeb;
use std::cell::{Cell, RefCell};
use wasm_bindgen::prelude::*;
use web_sys::{DedicatedWorkerGlobalScope, OffscreenCanvas};

struct Heranca {
    /// Tabelas e efeitos vivos (auras, cubics, cercas): o servidor não os manda de novo.
    motor: efeitos::motor::Motor,
    saguao: ::saguao::Saguao,
    superficies: ::saguao::superficie::Superficies,
}

struct Graficos {
    placa: Placa,
    quadro: Quadro,
    desenho: Desenho,
    criaturas: Criaturas,
    efeitos: Efeitos,
    saguao: ::saguao::Saguao,
    superficies: ::saguao::superficie::Superficies,
    /// Destino clicado que os efeitos já marcaram.
    marca: Option<glam::Vec3>,
    medidor: Medidor,
    /// As imagens do céu esperando o par.
    ceu: Vec<(String, std::sync::Arc<mundo::entrada::Imagem>)>,
}

struct Pagina {
    tela: OffscreenCanvas,
    enviar: js_sys::Function,
    escopo: DedicatedWorkerGlobalScope,
}

/// Contas que vivem entre quadros.
#[derive(Default)]
struct Compasso {
    ritmo: Ritmo,
    ultimo_passo: Option<f64>,
    ultimo_raf: Option<f64>,
    /// Os quadros pararam: o próximo descarta o que venceu nos efeitos.
    voltando: bool,
    ultima_camera: Option<contratos::cena::Camera>,
}

/// Sem chamada do navegador por este tempo, o vigia desenha.
const RAF_MORTO_MS: i32 = 500;
const QUADRO_SEM_RAF_MS: i32 = 16;

thread_local! {
    static ESTADO: Cell<Estado> = const { Cell::new(Estado::novo(1, 1)) };
    static PAGINA: RefCell<Option<Pagina>> = const { RefCell::new(None) };
    static NUCLEO: RefCell<Option<Nucleo<SocketWeb>>> = const { RefCell::new(None) };
    static GRAFICOS: RefCell<Option<Graficos>> = const { RefCell::new(None) };
    static COMPASSO: RefCell<Compasso> = RefCell::new(Compasso::default());
    /// Medida `?perf=1`: o que as chaves desligam e a janela de tempos. `None`: desligada.
    static MEDIDA: RefCell<Option<(Chaves, Janela)>> = const { RefCell::new(None) };
    static RESOLUCAO: RefCell<Resolucao> = RefCell::new(Resolucao::nova(false));
    /// Computador: completo. Celular: leve (dono, 25/12). `?piso=` troca.
    static PISO: Cell<mundo::chao::Piso> = const { Cell::new(mundo::chao::Piso::Atual) };
    /// Identificador do `requestAnimationFrame` pendente.
    static PEDIDO: Cell<Option<i32>> = const { Cell::new(None) };
    /// Relógio que desenha se o `requestAnimationFrame` não vier: o Chrome para de chamá-lo na
    /// tarefa separada depois que a placa de vídeo cai, e o jogo congelava.
    static VIGIA: Cell<Option<i32>> = const { Cell::new(None) };
    static SEM_RAF: Cell<bool> = const { Cell::new(false) };
    static REMONTADAS: Cell<u32> = const { Cell::new(0) };
    /// O que não mora na placa e atravessa a troca de modo ou a queda dela.
    static HERANCA: RefCell<Option<Heranca>> = const { RefCell::new(None) };
    /// Um erro de desenho já foi mostrado ao jogador (não repetir a cada quadro).
    static ERRO_AVISADO: Cell<bool> = const { Cell::new(false) };
    static LACO: Closure<dyn FnMut(f64)> = Closure::new(|instante| {
        SEM_RAF.set(false);
        chamar(instante);
    });
    static LACO_DO_VIGIA: Closure<dyn FnMut()> = Closure::new(|| {
        SEM_RAF.set(true);
        chamar(super::agora_ms());
    });
    static CHEGOU: Closure<dyn FnMut()> = Closure::new(bombear);
}

fn segundos() -> f64 {
    super::agora_ms() / 1000.0
}

fn enviar_texto(json: &str) {
    PAGINA.with_borrow(|p| {
        if let Some(p) = p {
            // A página pode ter fechado; não há a quem avisar.
            let _ = p.enviar.call1(&JsValue::NULL, &JsValue::from_str(json));
        }
    });
}

fn enviar(recado: &DoMotor) {
    if let Ok(json) = serde_json::to_string(recado) {
        enviar_texto(&json);
    }
}

/// Manda à página o que o núcleo juntou e cumpre as ordens de carga.
fn despachar() {
    let recados: Vec<DoMotor> = NUCLEO.with_borrow_mut(|n| {
        n.as_mut()
            .map(|n| n.recados().collect())
            .unwrap_or_default()
    });
    for r in &recados {
        enviar(r);
    }
    carga::cumprir();
    seres::cumprir();
    coisas::cumprir();
}

/// Chegou algo pelo socket: trata já, mesmo com a aba escondida (sem quadros).
fn bombear() {
    let visivel = ESTADO.get().visivel;
    NUCLEO.with_borrow_mut(|n| {
        if let Some(n) = n {
            n.rede(segundos(), visivel);
        }
    });
    despachar();
}

fn agendar() {
    if PEDIDO.get().is_some() || !ESTADO.get().visivel || GRAFICOS.with_borrow(Option::is_none) {
        return;
    }
    PAGINA.with_borrow(|p| {
        if let Some(p) = p {
            let pedido =
                LACO.with(|f| p.escopo.request_animation_frame(f.as_ref().unchecked_ref()));
            PEDIDO.set(pedido.ok());
            let espera = if SEM_RAF.get() {
                QUADRO_SEM_RAF_MS
            } else {
                RAF_MORTO_MS
            };
            let vigia = LACO_DO_VIGIA.with(|f| {
                p.escopo
                    .set_timeout_with_callback_and_timeout_and_arguments_0(
                        f.as_ref().unchecked_ref(),
                        espera,
                    )
            });
            VIGIA.set(vigia.ok());
        }
    });
}

/// Quem chegar primeiro, o navegador ou o vigia, desenha; o outro pedido é desfeito.
fn chamar(instante: f64) {
    desfazer_pedidos();
    quadro::quadro(instante);
}

fn desfazer_pedidos() {
    let (raf, vigia) = (PEDIDO.take(), VIGIA.take());
    PAGINA.with_borrow(|p| {
        let Some(p) = p else { return };
        if let Some(id) = raf {
            // Só falha se o pedido já rodou.
            let _ = p.escopo.cancel_animation_frame(id);
        }
        if let Some(id) = vigia {
            p.escopo.clear_timeout_with_handle(id);
        }
    });
}

fn parar() {
    desfazer_pedidos();
    GRAFICOS.with_borrow_mut(|g| {
        if let Some(g) = g {
            g.medidor = Medidor::default();
        }
    });
    COMPASSO.with_borrow_mut(|c| (c.ultimo_raf, c.voltando) = (None, true));
}

fn erro_para_recado(e: &ErroPlaca) -> DoMotor {
    log::error!("{e}");
    DoMotor::Erro {
        mensagem: e.mensagem_ao_jogador(),
    }
}

/// Do aparelho e do nível gráfico (`do_jogo.nivel`).
fn regras_dos_seres(placa: &Placa) -> Regras {
    if !super::celular() {
        let limite_de_seres = match crate::opcoes::atuais().nivel(false) {
            mundo::Detalhe::Lite => Some((90.0, 70)),
            mundo::Detalhe::Medio => Some((120.0, 120)),
            mundo::Detalhe::Avancado => None,
        };
        return Regras {
            limite_de_seres,
            ..Regras::DESKTOP
        };
    }
    let do_aparelho =
        crate::aparelho::maximo_de_seres(&super::sinais(placa.capacidades().nome.clone()));
    Regras::celular(crate::opcoes::atuais().maximo_de_seres(do_aparelho))
}

async fn montar() -> Result<(), ErroPlaca> {
    let Some(tela) = PAGINA.with_borrow(|p| p.as_ref().map(|p| p.tela.clone())) else {
        return Ok(());
    };
    let estado = ESTADO.get();
    let placa = Placa::abrir_em_tela(
        move || wgpu::SurfaceTarget::OffscreenCanvas(tela.clone()),
        estado.largura,
        estado.altura,
        Opcoes::default(),
    )
    .await?;
    // O cliente anterior do celular sem passada final mistura em valores de tela (`quadro` refaz a placa
    // quando o jogador liga ou desliga a passada).
    let placa = if crate::opcoes::pede_srgb(super::celular()) {
        placa.escrevendo_srgb()
    } else {
        placa
    };
    let placa = if crate::opcoes::pede_passagem_da_sombra(super::celular()) {
        placa.com_passagem_da_sombra()
    } else {
        placa
    };
    let desenho = Desenho::novo(&placa, super::celular());
    let mut criaturas = Criaturas::novo(&placa);
    criaturas.definir_regras(regras_dos_seres(&placa));
    match Canvas::novo() {
        Ok(fonte) => criaturas.definir_fonte(Box::new(fonte)),
        Err(e) => web_sys::console::warn_1(&e),
    }
    let quadro = Quadro::novo(&placa);
    let mut efeitos = Efeitos::novo(
        &placa,
        if super::celular() {
            Nivel::Baixo
        } else {
            Nivel::Medio
        },
    );
    let mut saguao = ::saguao::Saguao::novo(&placa, super::celular());
    let mut superficies = ::saguao::superficie::Superficies::default();
    if let Some(h) = HERANCA.take() {
        efeitos.motor = h.motor;
        saguao.herdar(h.saguao);
        superficies = h.superficies;
        superficies.reconfigurar();
    }
    let caps = placa.capacidades();
    let pronto = DoMotor::Pronto {
        placa: caps.nome.clone(),
        comprimidas: caps.comprimidas(),
    };
    let perfil = arquivos::Perfil::de_suporte(caps.astc, caps.bc);
    GRAFICOS.set(Some(Graficos {
        placa,
        quadro,
        desenho,
        criaturas,
        efeitos,
        saguao,
        superficies,
        marca: None,
        medidor: Medidor::default(),
        ceu: Vec::new(),
    }));
    saguao::atender_a_fila();
    enviar(&pronto);
    match perfil {
        Some(p) => carga::ligar(p).await,
        None => enviar(&DoMotor::Erro {
            mensagem: "Este aparelho não lê as texturas do jogo (ASTC ou BC7).".into(),
        }),
    }
    seres::pedir_dados();
    despachar();
    agendar();
    Ok(())
}

fn remontar() {
    // As telas de fora do mundo são da página e não abrem de novo: sem elas, o personagem da
    // seleção sumia para sempre quando a placa de vídeo caía.
    if let Some(mut g) = GRAFICOS.take() {
        g.saguao.avisar_queda();
        for recado in g.saguao.eventos() {
            enviar(&DoMotor::Saguao { recado });
        }
        HERANCA.set(Some(Heranca {
            motor: g.efeitos.motor,
            saguao: g.saguao,
            superficies: g.superficies,
        }));
    }
    // Os mapas que estavam na placa perdida precisam voltar.
    NUCLEO.with_borrow_mut(|n| {
        if let Some(n) = n {
            n.fluxo.recarregar(segundos());
            n.povo.recarregar();
            n.coisas.recarregar();
        }
    });
    carga::pedir_a_carga(crate::carga::Pedido::Reiniciar);
    tentar_remontar();
}

/// Troca o modo da placa (`escrevendo_srgb`) com o jogo aberto: a conexão e o mundo do núcleo
/// ficam, e tudo o que mora na placa é refeito como depois de perdê-la.
fn trocar_modo() {
    GRAFICOS.with_borrow(|g| {
        if let Some(g) = g {
            g.placa.destruir();
        }
    });
    remontar();
}

/// Tenta de novo, cada vez esperando mais, até desistir.
fn tentar_remontar() {
    let vez = REMONTADAS.get() + 1;
    REMONTADAS.set(vez);
    let Some(espera) = espera_para_remontar(vez) else {
        enviar(&erro_para_recado(&ErroPlaca::Aparelho(
            "perdido várias vezes".into(),
        )));
        return;
    };
    log::warn!("remontando a placa ({vez}/{REMONTAGENS}) em {espera} ms");
    let depois = Closure::once_into_js(|| {
        wasm_bindgen_futures::spawn_local(async {
            if let Err(e) = montar().await {
                log::error!("{e}");
                tentar_remontar();
            }
        });
    });
    PAGINA.with_borrow(|p| {
        if let Some(p) = p
            && let Err(e) = p
                .escopo
                .set_timeout_with_callback_and_timeout_and_arguments_0(
                    depois.unchecked_ref(),
                    espera as i32,
                )
        {
            web_sys::console::error_1(&e);
        }
    });
}

/// `enviar` recebe cada recado `DoMotor` como texto JSON. `pedir_carga` manda à tarefa pesada;
/// sem ele a carga roda aqui mesmo.
#[wasm_bindgen]
pub async fn iniciar(
    tela: OffscreenCanvas,
    largura: u32,
    altura: u32,
    enviar: js_sys::Function,
    pedir_carga: Option<js_sys::Function>,
) {
    super::preparar();
    let celular = super::celular();
    PAGINA.set(Some(Pagina {
        tela,
        enviar,
        escopo: js_sys::global().unchecked_into(),
    }));
    carga::definir(pedir_carga, celular);
    // A resolução não baixa sozinha (dono, 28/12): quem alivia o aparelho é o nível gráfico.
    RESOLUCAO.set(Resolucao::nova(false));
    PISO.set(if celular {
        mundo::chao::Piso::Leve
    } else {
        mundo::chao::Piso::Completo
    });
    NUCLEO.set(Some(Nucleo::novo(celular, || {
        SocketWeb::novo(Some(
            CHEGOU.with(|c| c.as_ref().unchecked_ref::<js_sys::Function>().clone()),
        ))
    })));
    aplicar(&ParaMotor::Tamanho { largura, altura });
    if let Err(e) = montar().await {
        self::enviar(&erro_para_recado(&e));
    }
}

fn aplicar(r: &ParaMotor) {
    if let ParaMotor::Saguao { recado } = r {
        saguao::receber(recado.clone(), None);
        return;
    }
    // Chaves de teste do endereço (cliente anterior `frame-gate.js`, `adaptive-resolution.js`).
    if let ParaMotor::Opcao { chave, valor } = r {
        match chave.as_str() {
            "do_jogo.fpsCap" => COMPASSO.with_borrow_mut(|c| {
                c.ritmo
                    .definir_teto(valor.as_u64().map_or(60, |v| v as u32));
            }),
            "do_jogo.piso" => PISO.set(match valor.as_u64() {
                Some(1) => mundo::chao::Piso::Leve,
                Some(2) => mundo::chao::Piso::Completo,
                _ => mundo::chao::Piso::Atual,
            }),
            "do_jogo.adaptive" => {
                RESOLUCAO.with_borrow_mut(|r| r.ligada = valor.as_bool().unwrap_or(r.ligada))
            }
            _ => {}
        }
    }
    let trocou_o_nivel = matches!(r, ParaMotor::Opcao { chave, .. } if chave == "do_jogo.nivel");
    if trocou_o_nivel {
        crate::opcoes::receber(r);
        PISO.set(match crate::opcoes::atuais().nivel(super::celular()) {
            mundo::Detalhe::Avancado => mundo::chao::Piso::Completo,
            _ => mundo::chao::Piso::Leve,
        });
        GRAFICOS.with_borrow_mut(|g| {
            if let Some(g) = g {
                g.criaturas.definir_regras(regras_dos_seres(&g.placa));
            }
        });
    }
    let mut estado = ESTADO.get();
    estado.aplicar(r);
    ESTADO.set(estado);
    NUCLEO.with_borrow_mut(|n| {
        if let Some(n) = n {
            GRAFICOS.with_borrow(|g| match g {
                Some(g) => n.recado(r, &g.desenho, segundos()),
                None => n.recado(r, &regras::SemCena, segundos()),
            });
        }
    });
}

/// Recados fora do contrato: `diagnostico` e `perf` (medições).
fn extra(json: &str) -> bool {
    let v = serde_json::from_str::<serde_json::Value>(json).unwrap_or_default();
    match v["tipo"].as_str() {
        Some("diagnostico") => enviar_texto(&carga::diagnostico().to_string()),
        // `sem`: nomes das chaves do cliente anterior; `escala`: fração da resolução.
        Some("perf") => {
            let nomes = v["sem"].as_array().into_iter().flatten();
            let chaves = Chaves::novas(
                nomes.filter_map(serde_json::Value::as_str),
                v["escala"].as_f64(),
            );
            MEDIDA.set(Some((chaves, Janela::default())));
        }
        _ => return false,
    }
    true
}

/// Um recado `ParaMotor` em JSON. O texto nunca vai para registro: pode levar senha.
#[wasm_bindgen]
pub fn recado(json: &str) {
    if !extra(json) {
        match serde_json::from_str::<ParaMotor>(json) {
            Ok(r) => aplicar(&r),
            Err(e) => log::warn!("recado desconhecido (coluna {})", e.column()),
        }
    }
    despachar();
    if ESTADO.get().visivel {
        agendar();
    } else {
        parar();
    }
}

/// Um recado de `telaNova`, com a tela que a página transferiu.
#[wasm_bindgen]
pub fn recado_com_tela(json: &str, tela: OffscreenCanvas) {
    match serde_json::from_str::<ParaMotor>(json) {
        Ok(ParaMotor::Saguao { recado }) => saguao::receber(recado, Some(tela)),
        Ok(ParaMotor::TelaDoJogo) => PAGINA.with_borrow_mut(|p| {
            if let Some(p) = p {
                p.tela = tela;
            }
        }),
        _ => log::warn!("tela sem recado do saguão"),
    }
    despachar();
}

/// Entrega da tarefa pesada: meta em JSON e a lista de `ArrayBuffer`.
#[wasm_bindgen]
pub fn da_carga(meta: &str, blocos: js_sys::Array) {
    carga::receber_do_fio(meta, &blocos);
}
