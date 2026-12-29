//! Um corpo carregado: como sai de `arquivos` (e atravessa as tarefas) e como entra em
//! `criaturas`.
use arquivos::seres::tipos::{Aparencia as DeArquivos, Criatura, Personagem};
use arquivos::{Formato, Textura};
use contratos::modelo::Modelo;
use criaturas::{Aparencia, Especie, FormatoDeImagem, Imagem, Movimentos, Preso};
use glam::{Quat, Vec3};
use std::collections::HashMap;
use std::sync::Arc;

use crate::povo::Visual;

pub struct Pendurado {
    pub osso: String,
    pub posicao: Vec3,
    pub giro: Quat,
    pub modelo: Arc<Modelo>,
}

#[derive(Default)]
pub struct DoNpc {
    /// Parado, andar, correr, atacar, morrer, guarda e os três gestos.
    pub nomes: [Option<String>; 9],
    /// Magia → animação do corpo.
    pub magias: HashMap<u32, String>,
}

pub enum Tipo {
    Npc(Box<DoNpc>),
    Jogador {
        id_modelo: String,
        postura: String,
        /// `SocialAction` → animação.
        sociais: HashMap<u32, String>,
    },
}

pub struct SerPronto {
    pub tipo: Tipo,
    pub corpo: Arc<Modelo>,
    pub escala: Vec3,
    pub esconder: Vec<String>,
    pub pecas: Vec<Arc<Modelo>>,
    pub presos: Vec<Pendurado>,
    pub texturas: HashMap<String, Arc<Textura>>,
    /// Só montaria: animação de quem vai em cima.
    pub cavaleiro: Option<String>,
}

const PASTA_DE_ARMADURA: &str = "/characters/armor/";

/// A armadura do cliente anterior ganha material novo (branco): a cor do glTF da peça não vale
/// (mesma regra do `saguao`).
fn sem_cor_do_gltf(m: Arc<Modelo>) -> Arc<Modelo> {
    let de_armadura = m.materiais.iter().all(|m| {
        m.textura
            .as_ref()
            .is_none_or(|t| t.starts_with(PASTA_DE_ARMADURA))
    });
    if !de_armadura || m.materiais.iter().all(|m| m.cor == [1.0; 4]) {
        return m;
    }
    let mut novo = Arc::unwrap_or_clone(m);
    for material in &mut novo.materiais {
        material.cor = [1.0; 4];
    }
    Arc::new(novo)
}

impl From<Visual> for DeArquivos {
    fn from(v: Visual) -> Self {
        Self {
            raca: v.raca,
            classe: v.classe,
            sexo: v.sexo,
            rosto: v.rosto,
            peito: v.peito,
            pernas: v.pernas,
            luvas: v.luvas,
            botas: v.botas,
            cabelo_todo: v.cabelo_todo,
            cabelo: v.cabelo,
            enfeite_rosto: v.enfeite_rosto,
            mao_direita: v.mao_direita,
            mao_esquerda: v.mao_esquerda,
            multidao: v.multidao,
        }
    }
}

impl From<Criatura> for SerPronto {
    fn from(c: Criatura) -> Self {
        let m = c.movimentos;
        let [g1, g2, g3] = m.gestos;
        Self {
            tipo: Tipo::Npc(Box::new(DoNpc {
                nomes: [
                    m.parado, m.andar, m.correr, m.atacar, m.morrer, m.guarda, g1, g2, g3,
                ],
                magias: m.magias,
            })),
            corpo: c.modelo,
            escala: c.escala,
            esconder: Vec::new(),
            pecas: Vec::new(),
            presos: Vec::new(),
            texturas: c.texturas,
            cavaleiro: None,
        }
    }
}

impl From<Personagem> for SerPronto {
    fn from(p: Personagem) -> Self {
        Self {
            tipo: Tipo::Jogador {
                id_modelo: p.id_modelo,
                postura: p.postura,
                sociais: p.sociais,
            },
            corpo: p.corpo,
            escala: p.escala,
            esconder: p.esconder,
            pecas: p.pecas,
            presos: p
                .presos
                .into_iter()
                .map(|x| Pendurado {
                    osso: x.osso,
                    posicao: x.posicao,
                    giro: x.giro,
                    modelo: x.modelo,
                })
                .collect(),
            texturas: p.texturas,
            cavaleiro: None,
        }
    }
}

/// `None` para formato que um ser não usa.
#[must_use]
pub fn imagem(t: &Textura) -> Option<Imagem> {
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

impl SerPronto {
    #[must_use]
    pub fn aparencia(self) -> Aparencia {
        Aparencia {
            especie: match self.tipo {
                Tipo::Npc(npc) => {
                    let DoNpc { nomes, magias } = *npc;
                    let [parado, andar, correr, atacar, morrer, guarda, g1, g2, g3] = nomes;
                    Especie::Npc(Movimentos {
                        parado,
                        andar,
                        correr,
                        atacar,
                        morrer,
                        guarda,
                        gestos: [g1, g2, g3],
                        magias,
                    })
                }
                Tipo::Jogador {
                    id_modelo,
                    postura,
                    sociais,
                } => Especie::Jogador {
                    id_modelo,
                    postura,
                    sociais,
                },
            },
            corpo: self.corpo,
            escala: self.escala,
            esconder: self.esconder,
            pecas: self.pecas.into_iter().map(sem_cor_do_gltf).collect(),
            presos: self
                .presos
                .into_iter()
                .map(|p| Preso {
                    osso: p.osso,
                    posicao: p.posicao,
                    giro: p.giro,
                    modelo: sem_cor_do_gltf(p.modelo),
                })
                .collect(),
            clipes: None,
        }
    }
}
