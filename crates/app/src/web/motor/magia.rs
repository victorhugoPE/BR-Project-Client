//! Efeitos e sons: os dados que chegam da carga e o passo de cada quadro.
use super::{GRAFICOS, NUCLEO, carga};
use crate::carga::{Assunto, Pedido};
use crate::cena_fx::CenaFx;
use arquivos::Bytes;
use efeitos::Marco;
use glam::Vec3;
use som::mundo::Mapa;

/// Até aqui do destino, a marca é da chegada; além, o clique foi desfeito.
const CHEGOU_M: f32 = 0.6;

pub(super) fn recebido(assunto: Assunto, nome: &str, partes: &[Bytes]) {
    // O ambiente de um mapa já deixado não entra: ninguém o descarregaria.
    let (central, na_tela) = NUCLEO.with_borrow(|n| {
        n.as_ref().map_or((false, false), |n| {
            (n.fluxo.centro() == Some(nome), n.fluxo.na_tela(nome))
        })
    });
    GRAFICOS.with_borrow_mut(|g| {
        let Some(g) = g else { return };
        let e = &mut g.efeitos;
        let r = match (assunto, partes) {
            (Assunto::Efeitos, [classes, magias, nativo, tiros, anim, json, bin, fonte]) => e
                .motor
                .tabelas
                .classes(classes)
                .and_then(|()| e.motor.tabelas.magias(magias))
                .and_then(|()| e.motor.tabelas.nativas(nativo, tiros, anim))
                .and_then(|()| e.carregar_malhas(&g.placa, json, bin))
                .and_then(|()| e.carregar_fonte(&g.placa, fonte)),
            (Assunto::Extras, [auras, grp, vjson, vbin, flecha, flecha_bin, classes]) => {
                match crate::npcs::ler(grp) {
                    Ok(mut t) => {
                        crate::npcs::completar(&mut t, classes);
                        super::npcs::tabela(t);
                    }
                    Err(erro) => log::warn!("npcgrp.json ({} bytes): {erro}", grp.len()),
                }
                e.motor
                    .tabelas
                    .npcs(auras)
                    .and_then(|()| e.carregar_malhas_animadas(&g.placa, vjson, vbin))
                    .and_then(|()| e.carregar_flecha(&g.placa, flecha, flecha_bin))
            }
            (Assunto::ClassesDoCubo, [classes]) => e.motor.tabelas.classes(classes),
            (Assunto::TexturaFx, [ktx2]) => e.receber_textura(&g.placa, nome, ktx2),
            (Assunto::Fumaca, [json]) if na_tela => e.fumaca.carregar(nome, json),
            (Assunto::Emissores, [json]) if na_tela => e.do_mapa.carregar(nome, json),
            (Assunto::MalhasDoMapa, [json, bin]) => e.carregar_malhas_do_mapa(&g.placa, json, bin),
            (Assunto::MalhasAnimadasDoMapa, [json, bin]) => {
                e.carregar_malhas_animadas_do_mapa(&g.placa, json, bin)
            }
            _ => Ok(()),
        };
        if let Err(erro) = r {
            log::warn!("efeitos {nome}: {erro}");
        }
    });
    // A flecha se junta às malhas: só depois delas.
    if assunto == Assunto::Efeitos {
        carga::pedir_a_carga(Pedido::Extras);
    }
    NUCLEO.with_borrow_mut(|n| {
        let Some(n) = n else { return };
        match (assunto, partes) {
            (Assunto::Efeitos, [_, _, _, tiros, anim, ..]) => {
                crate::audio::carregar_magias(&mut n.sons, tiros, anim);
            }
            (Assunto::Sons, [banco, passos]) => {
                crate::audio::carregar_bancos(&mut n.sons, banco, passos);
            }
            (Assunto::AudioDoMapa, [json]) if central => match Mapa::carregar(nome, json) {
                Ok(m) => n.sons.trocar_mapa(m),
                Err(e) => log::warn!("audio.json {nome}: {e}"),
            },
            _ => {}
        }
    });
}

pub(super) struct Tela {
    pub largura: f32,
    pub altura: f32,
    pub escala: f32,
}

/// Um passo dos efeitos, antes de desenhar.
pub(super) fn avancar(mut dt: f32, voltando: bool, camera: &placa::Camera, tela: &Tela) {
    let mut faltando = Vec::new();
    NUCLEO.with_borrow_mut(|n| {
        GRAFICOS.with_borrow_mut(|g| {
            let (Some(n), Some(g)) = (n.as_mut(), g.as_mut()) else {
                return;
            };
            let e = &mut g.efeitos;
            e.motor.eu = n.jogo.meu_id().unwrap_or_default();
            e.motor.alvo = n.jogo.alvo();
            e.definir_tela(
                &g.placa,
                tela.largura / tela.escala,
                tela.altura / tela.escala,
                tela.escala,
            );
            e.motor.numeros.desligados = !crate::opcoes::numeros_de_dano();
            let pes = |id| n.jogo.corpo(id).map(|c| c.visto().as_vec3());
            crate::audio::gestos(&mut n.sons, &mut g.criaturas, pes);
            let destino = n.jogo.destino_clicado();
            if destino != g.marca {
                let chegou = |m: Vec3| {
                    n.jogo
                        .meu_id()
                        .and_then(|id| n.jogo.corpo(id))
                        .is_some_and(|c| c.pos.as_vec3().distance(m) < CHEGOU_M)
                };
                match destino {
                    Some(p) => e.motor.marcar_destino(p),
                    None if !g.marca.is_some_and(chegou) => e.motor.cancelar_destino(),
                    None => {}
                }
                g.marca = destino;
            }
            n.quedas_no_chao(super::segundos(), |classe, onde| {
                e.motor.tocar(classe, onde, glam::Quat::IDENTITY);
            });
            let cena = CenaFx {
                jogo: &n.jogo,
                cenario: &g.desenho,
                criaturas: &g.criaturas,
                arqueiros: &n.arqueiros,
            };
            // O tempo escondido não dispara o que venceu; o quadro só lento passa inteiro.
            if voltando {
                e.motor.descartar_vencidos(std::mem::take(&mut dt), &cena);
            }
            super::npcs::avancar(e, &n.jogo, &g.criaturas, &cena);
            for ev in std::mem::take(&mut n.efeitos) {
                e.receber(&ev, &cena);
            }
            e.do_mapa.hora = n.hora;
            e.do_mapa.eventos(n.jogo.eventos());
            e.avancar(dt, camera, &cena);
            let marcos: Vec<Marco> = std::mem::take(&mut e.motor.marcos);
            for m in marcos {
                match m {
                    Marco::Tiro {
                        conjurador,
                        id,
                        nivel,
                    } => {
                        crate::audio::tiro(&mut n.sons, &n.jogo, conjurador, id, nivel);
                    }
                    Marco::Impacto { id, nivel, onde } => {
                        n.sons.impacto(id, nivel, onde);
                    }
                    Marco::Som { nome, onde } => {
                        n.sons.tocar_em(nome, onde, 250.0, 80.0);
                    }
                }
            }
            faltando = e.texturas_faltando();
            // A flecha não está no manifesto de efeitos: a cor da madeira até a textura de
            // personagem chegar (ou se ela falhar).
            faltando.retain(|nome| {
                if nome != efeitos::malhas::TEXTURA_DA_FLECHA {
                    return true;
                }
                if let Err(erro) =
                    e.receber_textura_rgba(&g.placa, nome, (1, 1), &[120, 90, 60, 255])
                {
                    log::warn!("flecha: {erro}");
                }
                carga::pedir_a_carga(Pedido::Textura { nome: nome.clone() });
                false
            });
            g.desenho.mundo.luzes_moveis(g.efeitos.luzes());
        });
    });
    for nome in faltando {
        carga::pedir_a_carga(Pedido::TexturaFx { nome });
    }
}

/// Entra no lugar da cor provisória.
pub(super) fn textura_da_flecha(g: &mut super::Graficos, t: &arquivos::Textura) {
    let familia = match t.formato {
        arquivos::Formato::Astc4x4 => placa::ktx2::Familia::Astc4x4,
        arquivos::Formato::Bc7 => placa::ktx2::Familia::Bc7,
        arquivos::Formato::Rgba8 | arquivos::Formato::R8 => return,
    };
    let formato = placa::ktx2::Formato {
        familia,
        srgb: t.srgb,
    };
    let niveis: Vec<&[u8]> = t.niveis.iter().map(|n| &n[..]).collect();
    let nome = efeitos::malhas::TEXTURA_DA_FLECHA;
    let lado = (t.largura, t.altura);
    if let Err(erro) = g
        .efeitos
        .trocar_textura(&g.placa, nome, formato, lado, &niveis)
    {
        log::warn!("flecha: {erro}");
    }
}
