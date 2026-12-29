//! Padrões do cliente anterior que o jogador sente nos controles.
#![allow(clippy::unwrap_used, clippy::panic)]
mod comum;

use comum::*;
use contratos::pagina::{FasePonteiro, ParaMotor};
use regras::Jogo;

const LARGURA: f32 = 915.0;
const ALTURA: f32 = 412.0;

fn jogo(celular: bool) -> Jogo {
    let mut j = Jogo::novo();
    j.definir_celular(celular);
    entrar(&mut j);
    j.entrada(
        &ParaMotor::Tamanho {
            largura: LARGURA as u32,
            altura: ALTURA as u32,
        },
        &Plano,
        0.0,
    );
    j.passo(0.016, 0.1, &Plano);
    j
}

fn dedo(j: &mut Jogo, fase: FasePonteiro, id: i32, x: f32, y: f32) {
    j.entrada(
        &ParaMotor::Ponteiro {
            fase,
            id,
            x,
            y,
            botao: 0,
            toque: true,
        },
        &Plano,
        0.2,
    );
}

/// Giro (radianos) e haste (m) da câmera, lidos do olho e do alvo.
fn camera(j: &mut Jogo) -> (f32, f32) {
    j.passo(0.016, 0.3, &Plano);
    let c = j.camera();
    let v = c.alvo - c.olho;
    (v.x.atan2(v.z), v.length())
}

fn arrastar(j: &mut Jogo, de: (f32, f32), por: (f32, f32)) -> f32 {
    let antes = camera(j).0;
    dedo(j, FasePonteiro::Baixou, 1, de.0, de.1);
    for i in 1..=10 {
        let p = i as f32 / 10.0;
        dedo(
            j,
            FasePonteiro::Moveu,
            1,
            de.0 + por.0 * p,
            de.1 + por.1 * p,
        );
    }
    dedo(j, FasePonteiro::Soltou, 1, de.0 + por.0, de.1 + por.1);
    camera(j).0 - antes
}

#[test]
fn sem_opcao_o_campo_de_visao_e_o_da_janela_do_referencia() {
    let mut j = jogo(false);
    camera(&mut j);
    assert!((j.camera().abertura.to_degrees() - 65.0).abs() < 1e-3);
}

/// cliente anterior `mobile-controls.js`: cada movimento gira, desde o primeiro ponto (0,007 rad por px).
#[test]
fn o_dedo_gira_desde_o_primeiro_ponto() {
    let mut j = jogo(true);
    let giro = arrastar(&mut j, (600.0, 160.0), (100.0, 0.0));
    assert!((giro - 0.7).abs() < 1e-3, "{giro}");
}

#[test]
fn toque_curto_continua_sendo_clique() {
    let mut j = jogo(true);
    dedo(&mut j, FasePonteiro::Baixou, 1, 457.0, 300.0);
    dedo(&mut j, FasePonteiro::Moveu, 1, 460.0, 300.0);
    dedo(&mut j, FasePonteiro::Soltou, 1, 460.0, 300.0);
    assert!(j.saidas().next().is_some());
}

/// cliente anterior: dedo com x < 28% e y > 45% é do manche, não mexe na câmera.
#[test]
fn canto_do_manche_nao_gira_nem_faz_pinca() {
    let mut j = jogo(true);
    let giro = arrastar(&mut j, (100.0, 300.0), (100.0, 0.0));
    assert!(giro.abs() < 1e-4, "{giro}");
    let haste = camera(&mut j).1;
    dedo(&mut j, FasePonteiro::Baixou, 1, 100.0, 300.0);
    dedo(&mut j, FasePonteiro::Baixou, 2, 600.0, 160.0);
    dedo(&mut j, FasePonteiro::Moveu, 2, 700.0, 160.0);
    assert!((camera(&mut j).1 - haste).abs() < 1e-3, "sem pinça");
    // o outro dedo continua girando
    let antes = camera(&mut j).0;
    dedo(&mut j, FasePonteiro::Moveu, 2, 710.0, 160.0);
    assert!((camera(&mut j).0 - antes - 0.07).abs() < 1e-3);
}

#[test]
fn no_computador_o_canto_vale_como_o_resto() {
    let mut j = jogo(false);
    let giro = arrastar(&mut j, (100.0, 300.0), (100.0, 0.0));
    assert!(giro.abs() > 0.5, "{giro}");
}

/// cliente anterior `do_jogo.camInvert`: só o arrasto do dedo, só o giro.
#[test]
fn inverter_camera_vale_no_dedo() {
    for valor in [serde_json::json!(true), serde_json::json!("1")] {
        let mut j = jogo(true);
        j.entrada(
            &ParaMotor::Opcao {
                chave: "do_jogo.camInvert".into(),
                valor,
            },
            &Plano,
            0.0,
        );
        let giro = arrastar(&mut j, (600.0, 160.0), (100.0, 0.0));
        assert!((giro + 0.7).abs() < 1e-3, "{giro}");
    }
}

/// cliente anterior `resetToDefaultView`: volta a inclinação e a distância de entrada; o giro fica.
#[test]
fn repor_camera_volta_a_inclinacao_e_o_zoom() {
    let mut j = jogo(false);
    let entrada = camera(&mut j);
    let vertical = |j: &Jogo| (j.camera().alvo - j.camera().olho).y;
    let descida = vertical(&j);
    j.entrada(&ParaMotor::Roda { delta: 1.0 }, &Plano, 0.0);
    arrastar(&mut j, (600.0, 160.0), (100.0, 40.0));
    let girada = camera(&mut j);
    assert!((girada.1 - entrada.1).abs() > 1e-3, "a roda afastou");
    j.entrada(
        &ParaMotor::Opcao {
            chave: "do_jogo.camReset".into(),
            valor: serde_json::json!(true),
        },
        &Plano,
        0.0,
    );
    let (giro, haste) = camera(&mut j);
    assert!((haste - entrada.1).abs() < 1e-3, "{haste} {}", entrada.1);
    assert!((giro - girada.0).abs() < 1e-3, "o giro não muda");
    assert!(
        (vertical(&j) - descida).abs() < 1e-3,
        "inclinação de entrada"
    );
}
