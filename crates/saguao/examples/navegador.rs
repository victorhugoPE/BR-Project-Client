//! O saguão num Worker do Chrome, desenhando em `OffscreenCanvas` com os arquivos do cliente anterior.
#![cfg(target_arch = "wasm32")]
use arquivos::cache::CacheMemoria;
use arquivos::transporte::Fetch;
use arquivos::{Arquivos, Cancelamento, Perfil, PerfilRede, Prioridade};
use placa::{Opcoes, Placa};
use saguao::superficie::Superficies;
use saguao::{Ficha, Medida, ParaSaguao, Saguao, Uso, Vestes, figura, pedido};
use std::rc::Rc;
use wasm_bindgen::prelude::*;
use web_sys::OffscreenCanvas;

#[wasm_bindgen]
extern "C" {
    /// `trabalho.js` conta os `createBuffer`/`createTexture` ainda sem `destroy()`.
    #[wasm_bindgen(js_namespace = globalThis)]
    fn vivos_na_placa() -> String;
}

/// Abre um palco, passa pelas raças, gira o aparelho e fecha; três vezes. Uma linha por momento.
async fn memoria(
    placa: &Placa,
    arquivos: &Arquivos<Fetch>,
    telas: &mut Superficies,
    saguao: &mut Saguao,
    canvas: &OffscreenCanvas,
) -> Result<String, JsValue> {
    let mut linhas = vec![format!("antes: {}", vivos_na_placa())];
    for volta in 1..=3 {
        telas.ligar(1, canvas.clone()).map_err(texto)?;
        saguao.receber(ParaSaguao::TelaNova {
            tela: 1,
            uso: Uso::Palco,
            medida: Medida {
                largura: 915.0,
                altura: 412.0,
                dpr: 2.0,
            },
        });
        for (race, class_id) in [(0, 0), (1, 25), (2, 31), (3, 44), (4, 53), (0, 10), (3, 49)] {
            saguao.receber(ParaSaguao::Mostrar {
                tela: 1,
                ficha: Some(Ficha {
                    race,
                    class_id,
                    face: Some(0),
                    criacao: true,
                    ..Ficha::default()
                }),
            });
            for f in saguao.pedidos() {
                let p = arquivos
                    .carregar_personagem(&pedido(&f), Prioridade::P0, &Cancelamento::novo())
                    .await
                    .map_err(texto)?;
                saguao.entregar(f, figura(&p));
            }
            desenhar_tudo(placa, telas, saguao);
        }
        linhas.push(format!("volta {volta}, aberta: {}", vivos_na_placa()));
        for largura in [412.0, 915.0] {
            saguao.receber(ParaSaguao::TelaTamanho {
                tela: 1,
                medida: Medida {
                    largura,
                    altura: 1327.0 - largura,
                    dpr: 2.0,
                },
            });
            desenhar_tudo(placa, telas, saguao);
        }
        linhas.push(format!("volta {volta}, girada 2x: {}", vivos_na_placa()));
        saguao.receber(ParaSaguao::TelaFechada { tela: 1 });
        telas.desligar(1);
        linhas.push(format!("volta {volta}, fechada: {}", vivos_na_placa()));
    }
    Ok(linhas.join("\n"))
}

fn desenhar_tudo(placa: &Placa, telas: &mut Superficies, saguao: &mut Saguao) {
    for _ in 0..500 {
        telas.desenhar(placa, saguao);
        if saguao.sujas().next().is_none() {
            break;
        }
    }
}

fn texto(e: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&e.to_string())
}

/// Liga um palco e um retrato, carrega o personagem e desenha os dois. Devolve um resumo.
#[wasm_bindgen]
pub async fn provar(
    base: String,
    astc: bool,
    palco: OffscreenCanvas,
    retrato: OffscreenCanvas,
) -> Result<String, JsValue> {
    let placa = Placa::abrir_sem_tela(Opcoes::default())
        .await
        .map_err(texto)?;
    let perfil = if astc && placa.capacidades().astc {
        Perfil::Astc
    } else {
        Perfil::Bc7
    };
    let arquivos = Arquivos::novo(
        Fetch::novo(base),
        Rc::new(CacheMemoria::default()),
        perfil,
        PerfilRede {
            celular: false,
            multiplexado: false,
            restrita: false,
        },
    );
    let mut telas = Superficies::default();
    let mut saguao = Saguao::novo(&placa, false);
    let memoria = memoria(&placa, &arquivos, &mut telas, &mut saguao, &palco).await?;
    let ficha = Ficha {
        paperdoll: Vestes {
            chest: 356,
            gloves: 61,
            feet: 62,
            rhand: 2369,
            lhand: 102,
            ..Vestes::default()
        },
        ..Ficha::default()
    };
    for (tela, uso, canvas, largura, altura) in [
        (1, Uso::Palco, palco, 1280.0, 720.0),
        (2, Uso::Retrato, retrato, 120.0, 160.0),
    ] {
        telas.ligar(tela, canvas).map_err(texto)?;
        saguao.receber(ParaSaguao::TelaNova {
            tela,
            uso,
            medida: Medida {
                largura,
                altura,
                dpr: 1.0,
            },
        });
        saguao.receber(ParaSaguao::Mostrar {
            tela,
            ficha: Some(ficha),
        });
    }
    for f in saguao.pedidos() {
        let p = arquivos
            .carregar_personagem(&pedido(&f), Prioridade::P0, &Cancelamento::novo())
            .await
            .map_err(texto)?;
        saguao.entregar(f, figura(&p));
    }
    for _ in 0..10 {
        saguao.avancar(0.1);
    }
    desenhar_tudo(&placa, &mut telas, &mut saguao);
    let restam = saguao.sujas().count();
    Ok(format!(
        "{memoria}\n{} {:?} desenhos {} telas sujas {restam} erro {:?}",
        placa.capacidades().nome,
        perfil,
        saguao.contadores(1).0,
        placa.erro()
    ))
}
