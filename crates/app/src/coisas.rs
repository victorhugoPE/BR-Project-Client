//! Itens no chão, portas e barcos: o que as regras têm, o que precisa carregar e o que entregar
//! às `criaturas`. Puro, como o `povo`.
#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes;

use arquivos::Textura;
use contratos::modelo::Modelo;
use glam::{Mat4, Quat, Vec3};
use regras::Jogo;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ChaveDeObjeto {
    /// Por `itemId`.
    Item(i32),
    /// Nome da malha do grau de dano.
    Porta(String),
    Barco,
}

/// O que a carga entrega para desenhar um objeto.
#[derive(Debug, Clone, Default)]
pub struct ObjetoPronto {
    /// Vazio: sem malha (o item vira o marcador).
    pub modelos: Vec<Arc<Modelo>>,
    pub texturas: HashMap<String, Arc<Textura>>,
    /// Nome do item (`itemmeta.json`).
    pub nome: String,
    pub repouso_uu: f32,
    pub animacao: i32,
    pub tipo: i32,
    /// Convés do barco (`ship_l01_deck.json`), espaço do barco.
    pub conves: Vec<f64>,
}

/// Caixa dos vértices no espaço do objeto (o clique numa porta).
#[must_use]
pub fn caixa(modelos: &[Arc<Modelo>]) -> Option<(Vec3, Vec3)> {
    let (mut min, mut max) = (Vec3::splat(f32::MAX), Vec3::splat(f32::MIN));
    for m in modelos {
        let mut mundo: Vec<Mat4> = Vec::with_capacity(m.nos.len());
        for n in &m.nos {
            let local = Mat4::from_scale_rotation_translation(n.escala, n.giro, n.posicao);
            let pai = n.pai.and_then(|p| mundo.get(p)).copied();
            let global = pai.map_or(local, |p| p * local);
            mundo.push(global);
            for p in n.primitivas.iter().filter_map(|&i| m.primitivas.get(i)) {
                for v in &p.posicoes {
                    let v = global.transform_point3(Vec3::from_array(*v));
                    (min, max) = (min.min(v), max.max(v));
                }
            }
        }
    }
    (min.x <= max.x).then_some((min, max))
}

/// Acima disto os prontos saem (guardam os bytes das texturas); quem precisar pede de novo.
const PRONTOS_MAXIMO: usize = 64;

const ITEM: u64 = 1 << 32;
const PORTA: u64 = 2 << 32;
const BARCO: u64 = 3 << 32;

fn chave_de(grupo: u64, id: i32) -> u64 {
    grupo | u64::from(id.cast_unsigned())
}

pub enum Tarefa {
    Pedir(ChaveDeObjeto),
    /// `nome` já leva a quantidade.
    Item {
        chave: u64,
        de: ChaveDeObjeto,
        item_id: i32,
        nome: String,
        pos: Vec3,
    },
    MoverItem(u64, Vec3, bool),
    /// Porta ou barco; `porta` é o `doorId`, para as regras receberem a caixa.
    Definir {
        chave: u64,
        de: ChaveDeObjeto,
        porta: Option<i32>,
    },
    Mover(u64, Mat4),
    Vida(u64, Option<(i32, i32)>),
    Remover(u64),
}

#[derive(Debug, Default)]
struct Visto {
    malha: String,
    definido: bool,
    pos: Vec3,
    matriz: Mat4,
    vida: Option<(i32, i32)>,
    voando: bool,
    passada: u32,
}

#[derive(Default)]
pub struct Coisas {
    vistos: HashMap<u64, Visto>,
    /// `None`: pedido e ainda não chegou.
    prontos: HashMap<ChaveDeObjeto, Option<Arc<ObjetoPronto>>>,
    falhas: HashSet<ChaveDeObjeto>,
    tarefas: Vec<Tarefa>,
    passada: u32,
}

impl Coisas {
    pub fn tarefas(&mut self) -> std::vec::Drain<'_, Tarefa> {
        self.tarefas.drain(..)
    }

    #[must_use]
    pub fn pronto(&self, c: &ChaveDeObjeto) -> Option<Arc<ObjetoPronto>> {
        self.prontos.get(c)?.clone()
    }

    pub fn chegou(&mut self, c: ChaveDeObjeto, o: Option<ObjetoPronto>) {
        match o {
            Some(o) => {
                self.prontos.insert(c, Some(Arc::new(o)));
            }
            None => {
                self.prontos.remove(&c);
                self.falhas.insert(c);
            }
        }
    }

    /// Alguma textura foi solta: carregar de novo e definir outra vez quem usa.
    pub fn perdeu(&mut self, chave: u64, c: &ChaveDeObjeto) {
        self.prontos.remove(c);
        if let Some(v) = self.vistos.get_mut(&chave) {
            v.definido = false;
        }
    }

    /// O que não carregou é pedido outra vez (reconexão, mapa novo).
    pub fn esquecer_falhas(&mut self) {
        self.falhas.clear();
    }

    /// A placa foi perdida.
    pub fn recarregar(&mut self) {
        self.tarefas.clear();
        self.vistos.clear();
        self.prontos.clear();
        self.falhas.clear();
    }

    /// `true`: pode definir agora; senão pede (uma vez).
    fn tem(&mut self, c: &ChaveDeObjeto) -> bool {
        match self.prontos.get(c) {
            Some(o) => o.is_some(),
            None => {
                if !self.falhas.contains(c) {
                    self.prontos.insert(c.clone(), None);
                    self.tarefas.push(Tarefa::Pedir(c.clone()));
                }
                false
            }
        }
    }

    /// Uma vez por quadro, depois das regras.
    pub fn sincronizar(&mut self, jogo: &Jogo) {
        self.passada = self.passada.wrapping_add(1);
        if self.prontos.len() > PRONTOS_MAXIMO {
            self.prontos.retain(|_, o| o.is_none());
        }
        for q in jogo.quedas() {
            let chave = chave_de(ITEM, q.id);
            let v = self.visto(chave);
            let (definido, antes, voava) = (v.definido, v.pos, v.voando);
            v.pos = q.pos;
            v.voando = definido && antes != q.pos;
            if definido {
                if antes != q.pos || voava {
                    self.tarefas
                        .push(Tarefa::MoverItem(chave, q.pos, antes != q.pos));
                }
                continue;
            }
            let de = ChaveDeObjeto::Item(q.item_id);
            if self.tem(&de) {
                let base = self.prontos[&de].as_ref().map_or("", |o| &o.nome);
                let nome = if q.quantidade > 1 {
                    format!("{base} ({})", q.quantidade)
                } else {
                    base.to_owned()
                };
                self.visto(chave).definido = true;
                self.tarefas.push(Tarefa::Item {
                    chave,
                    de,
                    item_id: q.item_id,
                    nome,
                    pos: q.pos,
                });
            }
        }
        for p in jogo.portas() {
            let chave = chave_de(PORTA, p.door_id);
            let matriz = p.matriz();
            let v = self.visto(chave);
            if v.malha != p.malha {
                p.malha.clone_into(&mut v.malha);
                v.definido = false;
            }
            let definido = v.definido;
            let (antes, vida) = (v.matriz, v.vida);
            if definido {
                (v.matriz, v.vida) = (matriz, p.vida);
                if antes != matriz {
                    self.tarefas.push(Tarefa::Mover(chave, matriz));
                }
                if vida != p.vida {
                    self.tarefas.push(Tarefa::Vida(chave, p.vida));
                }
                continue;
            }
            let de = ChaveDeObjeto::Porta(p.malha.to_owned());
            if self.tem(&de) {
                let v = self.visto(chave);
                (v.definido, v.matriz, v.vida) = (true, matriz, p.vida);
                self.tarefas.extend([
                    Tarefa::Definir {
                        chave,
                        de,
                        porta: Some(p.door_id),
                    },
                    Tarefa::Mover(chave, matriz),
                    Tarefa::Vida(chave, p.vida),
                ]);
            }
        }
        for (id, pos, giro) in jogo.barcos() {
            let chave = chave_de(BARCO, id);
            let matriz = Mat4::from_rotation_translation(Quat::from_rotation_y(giro), pos);
            let v = self.visto(chave);
            let (definido, antes) = (v.definido, v.matriz);
            if definido {
                v.matriz = matriz;
                if antes != matriz {
                    self.tarefas.push(Tarefa::Mover(chave, matriz));
                }
                continue;
            }
            let de = ChaveDeObjeto::Barco;
            if self.tem(&de) {
                let v = self.visto(chave);
                (v.definido, v.matriz) = (true, matriz);
                self.tarefas.extend([
                    Tarefa::Definir {
                        chave,
                        de,
                        porta: None,
                    },
                    Tarefa::Mover(chave, matriz),
                ]);
            }
        }
        let passada = self.passada;
        let tarefas = &mut self.tarefas;
        self.vistos.retain(|&chave, v| {
            let fica = v.passada == passada;
            if !fica {
                tarefas.push(Tarefa::Remover(chave));
            }
            fica
        });
    }

    fn visto(&mut self, chave: u64) -> &mut Visto {
        let v = self.vistos.entry(chave).or_default();
        v.passada = self.passada;
        v
    }
}
