//! Do recado da página ao pedido de `arquivos`, e o personagem carregado no formato do desenho.
use crate::recados::{Ficha, Vestes};
use arquivos::seres::tipos::{Aparencia as Pedido, Personagem};
use arquivos::textura::{Formato, Textura};
use criaturas::{Aparencia, Especie, FormatoDeImagem, Imagem, Preso};
use std::collections::HashMap;
use std::sync::Arc;

const PASTA_DE_ARMADURA: &str = "/characters/armor/";

/// Um personagem pronto para o saguão.
#[derive(Debug, Clone)]
pub struct Figura {
    pub aparencia: Aparencia,
    pub texturas: HashMap<String, Imagem>,
}

/// `isMysticClass`.
fn mistico(classe: i32) -> bool {
    matches!(classe, 10..=17 | 25..=30 | 38..=43 | 49..=52 | 94..=98 | 103..=105 | 110..=112 | 115..=116)
}

/// `startingGear` da tela de criação.
#[must_use]
pub fn roupa_inicial(raca: i32, classe: i32) -> Vestes {
    let mago = mistico(classe);
    let mut v = Vestes {
        chest: if mago { 425 } else { 1146 },
        legs: if mago { 461 } else { 1147 },
        ..Vestes::default()
    };
    match raca {
        3 => v.gloves = 2368,
        4 => v.rhand = 2370,
        _ => v.rhand = if mago { 6 } else { 2369 },
    }
    v
}

/// O que pedir a `Arquivos::carregar_personagem`.
#[must_use]
pub fn pedido(f: &Ficha) -> Pedido {
    let v = if f.criacao {
        roupa_inicial(f.race, f.class_id)
    } else {
        f.paperdoll
    };
    Pedido {
        raca: f.race,
        classe: f.class_id,
        sexo: f.sex,
        rosto: f.face,
        peito: v.chest,
        pernas: v.legs,
        luvas: v.gloves,
        botas: v.feet,
        cabelo_todo: v.hairall,
        cabelo: v.hair,
        enfeite_rosto: v.face,
        mao_direita: if v.rhand != 0 { v.rhand } else { v.lrhand },
        mao_esquerda: v.lhand,
        multidao: false,
    }
}

fn imagem(t: &Textura) -> Option<Imagem> {
    Some(Imagem {
        formato: match t.formato {
            Formato::Astc4x4 => FormatoDeImagem::Astc4x4,
            Formato::Bc7 => FormatoDeImagem::Bc7,
            Formato::Rgba8 => FormatoDeImagem::Rgba8,
            Formato::R8 => return None,
        },
        srgb: t.srgb,
        largura: t.largura,
        altura: t.altura,
        niveis: t.niveis.iter().map(|n| n.to_vec()).collect(),
    })
}

/// A armadura do cliente anterior ganha material novo (branco): a cor do glTF da peça não vale.
fn sem_cor_do_gltf(m: &Arc<contratos::modelo::Modelo>) -> Arc<contratos::modelo::Modelo> {
    let de_armadura = m.materiais.iter().all(|m| {
        m.textura
            .as_ref()
            .is_none_or(|t| t.starts_with(PASTA_DE_ARMADURA))
    });
    if !de_armadura || m.materiais.iter().all(|m| m.cor == [1.0; 4]) {
        return m.clone();
    }
    let mut novo = (**m).clone();
    for material in &mut novo.materiais {
        material.cor = [1.0; 4];
    }
    Arc::new(novo)
}

#[must_use]
pub fn figura(p: &Personagem) -> Figura {
    let texturas = p
        .texturas
        .iter()
        .filter_map(|(nome, t)| Some((nome.clone(), imagem(t)?)))
        .collect();
    Figura {
        aparencia: Aparencia {
            clipes: None,
            especie: Especie::Jogador {
                sociais: Default::default(),
                id_modelo: p.id_modelo.clone(),
                postura: p.postura.clone(),
            },
            corpo: p.corpo.clone(),
            escala: p.escala,
            esconder: p.esconder.clone(),
            pecas: p.pecas.iter().map(sem_cor_do_gltf).collect(),
            presos: p
                .presos
                .iter()
                .map(|p| Preso {
                    osso: p.osso.clone(),
                    posicao: p.posicao,
                    giro: p.giro,
                    modelo: sem_cor_do_gltf(&p.modelo),
                })
                .collect(),
        },
        texturas,
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn criacao_veste_a_roupa_inicial() {
        let ficha = |race, class_id| Ficha {
            race,
            class_id,
            criacao: true,
            ..Ficha::default()
        };
        let p = pedido(&ficha(0, 0));
        assert_eq!(
            (p.peito, p.pernas, p.mao_direita, p.luvas),
            (1146, 1147, 2369, 0)
        );
        assert_eq!(pedido(&ficha(1, 25)).mao_direita, 6);
        assert_eq!(pedido(&ficha(3, 44)).luvas, 2368);
        assert_eq!(
            (
                pedido(&ficha(3, 49)).mao_direita,
                pedido(&ficha(3, 49)).peito
            ),
            (0, 425)
        );
        assert_eq!(pedido(&ficha(4, 53)).mao_direita, 2370);
    }

    #[test]
    fn classe_ou_raca_desconhecida_veste_o_basico() {
        let v = roupa_inicial(9, 999);
        assert_eq!((v.chest, v.legs, v.rhand), (1146, 1147, 2369));
        let p = pedido(&Ficha {
            race: -1,
            class_id: -5,
            ..Ficha::default()
        });
        assert_eq!((p.raca, p.peito, p.mao_direita), (-1, 0, 0));
    }

    #[test]
    fn arma_de_duas_maos_vai_na_direita() {
        let mut f = Ficha::default();
        f.paperdoll.lrhand = 78;
        f.paperdoll.face = 5;
        assert_eq!((pedido(&f).mao_direita, pedido(&f).enfeite_rosto), (78, 5));
    }
}
