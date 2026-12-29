//! Cumpre o que as `coisas` pedem: itens no chão, portas e barcos nas `criaturas`.
use super::{GRAFICOS, NUCLEO, carga};
use crate::carga::Pedido;
use crate::coisas::{ChaveDeObjeto, ObjetoPronto, Tarefa, caixa};
use crate::ser::imagem;
use criaturas::{Criaturas, ItemNoChao};
use glam::Vec3;

pub(super) fn cumprir() {
    let mut pedir = Vec::new();
    NUCLEO.with_borrow_mut(|n| {
        GRAFICOS.with_borrow_mut(|g| {
            let (Some(n), Some(g)) = (n.as_mut(), g.as_mut()) else {
                return;
            };
            let c = &mut g.criaturas;
            // Em repouso o item assenta no chão desenhado (ponte, piso), como no cliente anterior: as regras
            // só têm a geodata quando ele chega.
            let chao = &g.desenho;
            let assentar = |jogo: &regras::Jogo, mut p: Vec3| {
                let (x, y, z) = (f64::from(p.x), f64::from(p.y), f64::from(p.z));
                if let Some(h) = jogo.altura_do_chao(chao, x, y, z) {
                    p.y = h as f32;
                }
                p
            };
            let tarefas: Vec<Tarefa> = n.coisas.tarefas().collect();
            for t in tarefas {
                match t {
                    Tarefa::Pedir(de) => pedir.push(de),
                    Tarefa::Item {
                        chave,
                        de,
                        item_id,
                        nome,
                        pos,
                    } => match n.coisas.pronto(&de).filter(|o| completo(c, o)) {
                        Some(o) => c.definir_item(
                            chave,
                            ItemNoChao {
                                modelo: o.modelos.first().cloned(),
                                item_id,
                                repouso_uu: o.repouso_uu,
                                animacao: o.animacao,
                                tipo: o.tipo,
                                nome,
                            },
                            assentar(&n.jogo, pos),
                        ),
                        None => n.coisas.perdeu(chave, &de),
                    },
                    Tarefa::Definir { chave, de, porta } => {
                        match n.coisas.pronto(&de).filter(|o| completo(c, o)) {
                            Some(o) => {
                                c.definir_objeto(chave, &o.modelos);
                                if let Some(porta) = porta
                                    && let Some((min, max)) = caixa(&o.modelos)
                                {
                                    n.jogo.definir_caixa_da_porta(porta, min, max);
                                }
                            }
                            None => n.coisas.perdeu(chave, &de),
                        }
                    }
                    Tarefa::Mover(chave, matriz) => c.mover_objeto(chave, matriz, true),
                    Tarefa::MoverItem(chave, pos, voando) => {
                        let pos = if voando { pos } else { assentar(&n.jogo, pos) };
                        c.mover_item(chave, pos, voando);
                    }
                    Tarefa::Vida(chave, vida) => c.vida_do_objeto(chave, vida),
                    Tarefa::Remover(chave) => c.remover_objeto(chave),
                }
            }
        });
    });
    for chave in pedir {
        carga::pedir_a_carga(Pedido::Objeto { chave });
    }
}

fn completo(c: &Criaturas, o: &ObjetoPronto) -> bool {
    o.texturas
        .iter()
        .all(|(nome, t)| c.tem_textura(nome) || imagem(t).is_none())
}

pub(super) fn chegou(chave: ChaveDeObjeto, objeto: Option<ObjetoPronto>) {
    if let Some(o) = &objeto {
        GRAFICOS.with_borrow_mut(|g| {
            let Some(g) = g else { return };
            for (nome, t) in &o.texturas {
                if !g.criaturas.tem_textura(nome)
                    && let Some(i) = imagem(t)
                {
                    g.criaturas.registrar_textura(nome, i);
                }
            }
        });
    }
    NUCLEO.with_borrow_mut(|n| {
        let Some(n) = n else { return };
        if let Some(o) = &objeto
            && !o.conves.is_empty()
        {
            n.jogo.definir_conves(o.conves.clone());
        }
        n.coisas.chegou(chave, objeto);
    });
}
