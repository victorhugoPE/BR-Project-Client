//! Cumpre o que o `povo` pede: corpos à carga, e corpos, nomes e golpes às `criaturas`.
use super::{GRAFICOS, NUCLEO, carga};
use crate::carga::{Dados, Pedido};
use crate::cena_fx::CenaFx;
use crate::converte;
use crate::povo::{Chave, Tarefa};
use crate::ser::{SerPronto, imagem};
use arquivos::Textura;
use base64::{Engine, engine::general_purpose::STANDARD};
use criaturas::brasoes;
use criaturas::{Criaturas, TabelaDoPeao};
use std::sync::Arc;

pub(super) fn cumprir() {
    if GRAFICOS.with_borrow(Option::is_none) {
        return;
    }
    let tarefas: Vec<Tarefa> = NUCLEO.with_borrow_mut(|n| {
        n.as_mut()
            .map(|n| n.povo.tarefas().collect())
            .unwrap_or_default()
    });
    let mut pedir = Vec::new();
    let mut perdidas = Vec::new();
    GRAFICOS.with_borrow_mut(|g| {
        let Some(g) = g else { return };
        let c = &mut g.criaturas;
        for t in tarefas {
            match t {
                Tarefa::Pedir(chave) => pedir.push(chave),
                Tarefa::Vestir(id, chave, a) => {
                    if completa(c, chave) {
                        c.definir_aparencia(id, *a);
                    } else {
                        perdidas.push(chave);
                    }
                }
                Tarefa::Revestir(id, a) => c.definir_aparencia(id, *a),
                Tarefa::Rotular(id, r) => c.definir_rotulo(id, r),
                Tarefa::Esquecer(id) => c.esquecer(id),
                Tarefa::Golpear {
                    id,
                    hit_delay_ms,
                    tipo,
                    ritmo,
                } => c.golpear(id, hit_delay_ms, tipo, ritmo),
                Tarefa::Conjurar(id, m) => c.conjurar(id, &m),
                Tarefa::LargarConjuracao(id) => c.largar_conjuracao(id),
                Tarefa::Reagir(id, de) => c.reagir(id, de),
                Tarefa::Cubicos(id, lista) => NUCLEO.with_borrow(|n| {
                    if let Some(n) = n {
                        let cena = CenaFx {
                            jogo: &n.jogo,
                            cenario: &g.desenho,
                            criaturas: c,
                            arqueiros: &n.arqueiros,
                        };
                        g.efeitos.motor.cubicos(&cena, id, &lista);
                    }
                }),
                Tarefa::Brasao { nome, tipo, dds } => {
                    if !c.tem_textura(&nome)
                        && let Ok(bytes) = STANDARD.decode(dds)
                        && let Some(i) = brasoes::decodificar(&bytes, tipo)
                    {
                        c.registrar_textura(&nome, i);
                    }
                }
                Tarefa::Estado(id, estado, heroi) => {
                    g.efeitos.motor.estado(id, estado.anormal.0, heroi);
                    c.definir_estado(id, estado);
                }
                Tarefa::Montar(id, montaria) => match montaria {
                    Some((chave, _, _)) if !completa(c, chave) => perdidas.push(chave),
                    m => c.definir_montaria(id, m.map(|(_, a, clipe)| (*a, clipe))),
                },
            }
        }
    });
    NUCLEO.with_borrow_mut(|n| {
        if let Some(n) = n {
            for chave in perdidas {
                n.povo.perdeu(chave);
            }
        }
    });
    for chave in pedir {
        carga::pedir_a_carga(Pedido::Ser { chave });
    }
}

/// Todas as texturas do corpo ainda estão com as `criaturas`?
fn completa(c: &Criaturas, chave: Chave) -> bool {
    NUCLEO.with_borrow(|n| {
        n.as_ref()
            .is_none_or(|n| n.povo.texturas_de(chave).iter().all(|t| c.tem_textura(t)))
    })
}

/// O que a carga precisa buscar uma vez por placa aberta.
pub(super) fn pedir_dados() {
    carga::pedir_a_carga(Pedido::Tabelas);
    carga::pedir_a_carga(Pedido::Ceu);
    carga::pedir_a_carga(Pedido::Icones);
    carga::pedir_a_carga(Pedido::Efeitos);
}

pub(super) fn dados(d: &Dados) {
    NUCLEO.with_borrow_mut(|n| {
        let Some(n) = n else { return };
        n.povo.tabelas.carregar(&d.nomes, &d.placas, &d.magias);
        n.povo.renomear();
        crate::audio::carregar_coisas(&mut n.sons, &d.portas, &d.quedas);
        match std::str::from_utf8(&d.portas) {
            Ok(json) if !json.is_empty() => {
                if let Err(e) = n.jogo.carregar_portas(json) {
                    log::warn!("portas: {e}");
                }
            }
            _ => log::warn!("sem a tabela de portas"),
        }
        let texto = |b: &[u8]| String::from_utf8_lossy(b).into_owned();
        if let Err(e) = n.jogo.carregar_armas(&texto(&d.armas), &texto(&d.itens)) {
            log::warn!("armas: {e}");
        }
        if let Err(e) = n.jogo.carregar_quedas(&texto(&d.quedas)) {
            log::warn!("quedas: {e}");
        }
        n.povo.tabelas.monstros =
            arquivos::seres::monstros::Monstros::de_json(&d.monstros).unwrap_or_default();
        n.jogo.carregar_passadas(
            n.povo
                .tabelas
                .monstros
                .passadas()
                .filter_map(|(id, p)| Some((i32::try_from(id).ok()?, p))),
        );
    });
    GRAFICOS.with_borrow_mut(|g| {
        let Some(g) = g else { return };
        if let Err(e) = g.desenho.mundo.ambiente(&d.ambiente) {
            log::warn!("timeenv.json: {e}");
        }
        match TabelaDoPeao::de_json(&d.peao) {
            Ok(t) => g.criaturas.definir_tabela_do_peao(t),
            Err(e) => log::warn!("{e}"),
        }
    });
}

pub(super) fn textura(nome: &str, t: &Textura) {
    GRAFICOS.with_borrow_mut(|g| {
        let Some(g) = g else { return };
        if nome == crate::carga::CACHOEIRA {
            g.desenho.mundo.cachoeira(&g.placa, &converte::imagem(t));
        } else if nome == crate::carga::AGUA {
            g.desenho.mundo.agua_animada(&g.placa, &converte::imagem(t));
        } else if nome == efeitos::malhas::TEXTURA_DA_FLECHA {
            super::magia::textura_da_flecha(g, t);
        } else if nome.starts_with("ceu/") {
            g.ceu.push((nome.to_owned(), Arc::new(converte::imagem(t))));
            let achar = |n: &str| g.ceu.iter().find(|c| c.0 == n).map(|c| c.1.clone());
            if let (Some(ruido), Some(lua)) = (achar("ceu/ruido"), achar("ceu/lua")) {
                g.desenho
                    .mundo
                    .ceu(&g.placa, &mundo::entrada::Ceu { ruido, lua });
                g.ceu.clear();
            }
        } else if let Some(i) = imagem(t) {
            g.criaturas.registrar_textura(nome, i);
        }
    });
}

pub(super) fn chegou(chave: Chave, ser: Option<SerPronto>) {
    if let Some(clipe) = ser.as_ref().and_then(|s| s.cavaleiro.clone()) {
        NUCLEO.with_borrow_mut(|n| {
            if let Some(n) = n {
                n.povo.definir_cavaleiro(chave, clipe);
            }
        });
    }
    if let Some(ser) = &ser {
        let nomes = ser.texturas.keys().cloned().collect();
        NUCLEO.with_borrow_mut(|n| {
            if let Some(n) = n {
                n.povo.guardar_texturas(chave, nomes);
            }
        });
    }
    let aparencia = ser.map(|ser| {
        GRAFICOS.with_borrow_mut(|g| {
            if let Some(g) = g {
                for (nome, t) in &ser.texturas {
                    if !g.criaturas.tem_textura(nome)
                        && let Some(i) = imagem(t)
                    {
                        g.criaturas.registrar_textura(nome, i);
                    }
                }
            }
        });
        ser.aparencia()
    });
    NUCLEO.with_borrow_mut(|n| {
        if let Some(n) = n {
            n.povo.chegou(chave, aparencia);
        }
    });
}

pub(super) fn icones(ordem: Vec<String>, textura: &Textura) {
    const ATLAS: &str = "pledge";
    GRAFICOS.with_borrow_mut(|g| {
        if let Some(g) = g
            && let Some(i) = imagem(textura)
        {
            g.criaturas.registrar_textura(ATLAS, i);
            g.criaturas.definir_icones_de_relacao(ATLAS, ordem);
        }
    });
}
