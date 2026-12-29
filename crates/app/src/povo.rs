//! Quem precisa de que corpo e de que nome: olha os seres das regras e diz o que pedir aos
//! arquivos e o que entregar às `criaturas`. Puro.
mod tabelas;
#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod testes;

pub use tabelas::Tabelas;

/// Corpos sem ninguém usando que ficam prontos para quem voltar.
pub const CORPOS_DE_SOBRA: usize = 16;
/// De quantas em quantas passadas procurar o que sobra.
const APARAR_A_CADA: u32 = 60;

use contratos::cena::Estado;
use contratos::modelo::Modelo;
use criaturas::brasoes::Brasao;
use criaturas::{Aparencia, Conjuracao, Rotulo, TipoDeAtaque, raio_desenhado, titulo_do_npc};
use rede::mensagem::Paperdoll;
use regras::{Aparencia as DoServidor, Jogo, TipoBrasao};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Subtítulo de mascote e invocação no original.
const TITULO_DE_INVOCACAO: [u8; 3] = [0x9c, 0xb3, 0xec];
/// cliente anterior `nameplates.js` (`plateExtraOf`): o título de jogador sai em `#facc15`.
const TITULO_DE_JOGADOR: [u8; 3] = [0xfa, 0xcc, 0x15];

/// O que define o corpo de um jogador (espelha `arquivos::seres::tipos::Aparencia`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Visual {
    pub raca: i32,
    pub classe: i32,
    pub sexo: u8,
    pub rosto: Option<u8>,
    pub peito: i32,
    pub pernas: i32,
    pub luvas: i32,
    pub botas: i32,
    pub cabelo_todo: i32,
    pub cabelo: i32,
    pub enfeite_rosto: i32,
    pub mao_direita: i32,
    pub mao_esquerda: i32,
    pub multidao: bool,
}

/// Um corpo a carregar; quem é igual divide o mesmo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Chave {
    Npc(u32),
    Jogador(Visual),
    Montaria {
        tipo: i32,
        npc: u32,
    },
    /// Personagem das telas fora do mundo.
    Saguao(contratos::saguao::Ficha),
}

pub enum Tarefa {
    Pedir(Chave),
    /// Antes de vestir, confira `texturas_de`: alguma solta pede `perdeu`.
    Vestir(i32, Chave, Box<Aparencia>),
    /// Mesmo corpo com clipes a mais: não depende das texturas, que já estão em uso.
    Revestir(i32, Box<Aparencia>),
    Rotular(i32, Rotulo),
    Esquecer(i32),
    /// Montaria, efeitos visuais e poses, quando mudam.
    /// O booleano é a aura de herói.
    Estado(i32, Estado, bool),
    Cubicos(i32, Vec<u8>),
    /// Brasão que um rótulo usa: DDS em base64, como o servidor mandou.
    Brasao {
        nome: String,
        tipo: Brasao,
        dds: String,
    },
    Montar(i32, Option<(Chave, Box<Aparencia>, String)>),
    Golpear {
        id: i32,
        hit_delay_ms: f32,
        tipo: TipoDeAtaque,
        ritmo: f32,
    },
    Conjurar(i32, Conjuracao),
    /// A conjuração quebrou.
    LargarConjuracao(i32),
    /// O tronco recua: quem levou o golpe e de onde ele veio.
    Reagir(i32, glam::Vec3),
}

#[derive(Debug, Default)]
struct Visto {
    chave: Option<Chave>,
    vestido: bool,
    /// Nome, título, nível, atacável e colisão que já foram entregues.
    rotulo: Option<(String, String, Option<i32>, bool, f64, f64)>,
    cores: [Option<[u8; 3]>; 2],
    /// Números dos brasões já desenhados (0: sem imagem ainda).
    brasoes: (i32, i32),
    icones: &'static [&'static str],
    heroi: bool,
    cubicos: Vec<i32>,
    passada: u32,
    estado: Estado,
    montaria: Option<Chave>,
}

#[derive(Default)]
pub struct Povo {
    seres: HashMap<i32, Visto>,
    /// `None`: pedido e ainda não chegou.
    corpos: HashMap<Chave, Option<Aparencia>>,
    /// Raio do corpo desenhado (m), medido uma vez quando o corpo chega.
    raios: HashMap<Chave, f64>,
    /// Clipe do cavaleiro de cada montaria carregada.
    cavaleiros: HashMap<Chave, String>,
    falhas: HashSet<Chave>,
    /// Nomes das texturas de cada corpo: `criaturas` solta as que ficam sem uso.
    texturas: HashMap<Chave, Vec<String>>,
    /// Passada em que cada corpo teve dono pela última vez.
    usado_em: HashMap<Chave, u32>,
    tarefas: Vec<Tarefa>,
    pub tabelas: Tabelas,
    pub celular: bool,
    /// Equipamento meu mais novo que o do `enterWorld` (`charSheet`).
    meu_equipamento: Option<Paperdoll>,
    passada: u32,
}

fn item(p: Option<&Paperdoll>, nome: &str) -> i32 {
    p.and_then(|p| p.get(nome))
        .and_then(serde_json::Value::as_i64)
        .and_then(|v| i32::try_from(v).ok())
        .unwrap_or(0)
}

/// O gateway manda o número da raça; o servidor de mentira, o nome.
pub(crate) fn raca(texto: &str) -> i32 {
    texto.trim().parse().unwrap_or_else(|_| {
        ["human", "elf", "darkelf", "orc", "dwarf"]
            .iter()
            .position(|r| texto.eq_ignore_ascii_case(r))
            .map_or(0, |i| i as i32)
    })
}

fn visual(
    (race, classe, sexo, rosto): (&str, i32, i32, i32),
    p: Option<&Paperdoll>,
    multidao: bool,
) -> Visual {
    Visual {
        raca: raca(race),
        classe,
        sexo: u8::from(sexo == 1),
        rosto: u8::try_from(rosto).ok(),
        peito: item(p, "chest"),
        pernas: item(p, "legs"),
        luvas: item(p, "gloves"),
        botas: item(p, "feet"),
        cabelo_todo: item(p, "hairall"),
        cabelo: item(p, "hair"),
        enfeite_rosto: item(p, "face"),
        mao_direita: item(p, "rhand"),
        mao_esquerda: item(p, "lhand"),
        multidao,
    }
}

impl Povo {
    pub fn tarefas(&mut self) -> std::vec::Drain<'_, Tarefa> {
        self.tarefas.drain(..)
    }

    pub fn tarefa(&mut self, t: Tarefa) {
        self.tarefas.push(t);
    }

    /// Vazio volta a valer o do `enterWorld`.
    pub fn meu_equipamento(&mut self, p: Paperdoll) {
        self.meu_equipamento = Some(p).filter(|p| !p.is_empty());
    }

    /// Quantos seres ainda esperam o corpo, entre os que `perto` aceita.
    pub fn esperando(&self, perto: impl Fn(i32) -> bool) -> usize {
        self.seres
            .iter()
            .filter(|(id, v)| !v.vestido && v.chave.is_some() && perto(**id))
            .filter(|(_, v)| v.chave.is_none_or(|c| !self.falhas.contains(&c)))
            .count()
    }

    /// O raio desenhado de quem já está vestido e as regras ainda não sabem.
    pub fn informar_raios(&self, jogo: &mut Jogo) {
        for (&id, v) in self.seres.iter().filter(|(_, v)| v.vestido) {
            let raio = v.chave.and_then(|c| self.raios.get(&c)).copied();
            if let Some(raio) = raio
                && jogo
                    .corpo(id)
                    .is_some_and(|c| c.raio_desenhado != Some(raio))
            {
                jogo.definir_raio_desenhado(id, raio);
            }
        }
    }

    /// Uma vez por quadro, depois das regras.
    pub fn sincronizar(&mut self, jogo: &Jogo) {
        self.passada = self.passada.wrapping_add(1);
        let passada = self.passada;
        for s in jogo.seres() {
            let Some(dados) = jogo.aparencia(s.id) else {
                continue;
            };
            let chave = match dados {
                DoServidor::Npc(n) => n.npc_id.and_then(|i| u32::try_from(i).ok()).map(Chave::Npc),
                DoServidor::Eu(p) => Some(Chave::Jogador(visual(
                    (&p.race, p.class_id, p.sex, p.face),
                    self.meu_equipamento.as_ref().or(p.paperdoll.as_ref()),
                    false,
                ))),
                DoServidor::Jogador(p) => Some(Chave::Jogador(visual(
                    (&p.race, p.class_id, p.sex, p.face),
                    p.paperdoll.as_ref(),
                    self.celular,
                ))),
            };
            let v = self.seres.entry(s.id).or_default();
            v.passada = passada;
            if v.chave != chave {
                v.chave = chave;
                v.vestido = false;
            }
            if let Some(chave) = chave
                && !v.vestido
                && !self.falhas.contains(&chave)
            {
                match self.corpos.get(&chave) {
                    Some(Some(a)) => {
                        v.vestido = true;
                        self.tarefas
                            .push(Tarefa::Vestir(s.id, chave, Box::new(a.clone())));
                    }
                    Some(None) => {}
                    None => {
                        self.corpos.insert(chave, None);
                        self.tarefas.push(Tarefa::Pedir(chave));
                    }
                }
            }
            let estado = jogo.estado(s.id);
            let montaria = estado.montaria.and_then(|(tipo, npc)| {
                u32::try_from(npc)
                    .ok()
                    .map(|npc| Chave::Montaria { tipo, npc })
            });
            let heroi = jogo.heroi(s.id);
            if estado != v.estado || heroi != v.heroi {
                v.estado = estado;
                v.heroi = heroi;
                self.tarefas.push(Tarefa::Estado(s.id, estado, heroi));
            }
            let cubicos = jogo.cubicos(s.id);
            if cubicos != v.cubicos {
                v.cubicos = cubicos.to_vec();
                let lista = cubicos
                    .iter()
                    .filter_map(|&c| u8::try_from(c).ok())
                    .collect();
                self.tarefas.push(Tarefa::Cubicos(s.id, lista));
            }
            if montaria != v.montaria {
                match montaria {
                    None => {
                        v.montaria = None;
                        self.tarefas.push(Tarefa::Montar(s.id, None));
                    }
                    Some(chave) => match self.corpos.get(&chave) {
                        Some(Some(a)) => {
                            v.montaria = montaria;
                            let clipe = self.cavaleiros.get(&chave).cloned().unwrap_or_default();
                            self.tarefas.push(Tarefa::Montar(
                                s.id,
                                Some((chave, Box::new(a.clone()), clipe)),
                            ));
                        }
                        Some(None) => {}
                        None if !self.falhas.contains(&chave) => {
                            self.corpos.insert(chave, None);
                            self.tarefas.push(Tarefa::Pedir(chave));
                        }
                        None => v.montaria = montaria,
                    },
                }
            }
            let Some(corpo) = jogo.corpo(s.id) else {
                continue;
            };
            let (nome, titulo, nivel, atacavel) = match dados {
                DoServidor::Npc(n) => (
                    &*n.name,
                    &*n.npc_title,
                    n.level,
                    corpo.atacavel == Some(true),
                ),
                DoServidor::Eu(p) => (&*p.name, "", None, false),
                DoServidor::Jogador(p) => (&*p.name, &*p.title, None, false),
            };
            // Título do servidor (`titleUpdate`, `charSheet`) vale sobre o da aparência.
            let trocado = jogo.titulo(s.id);
            let titulo = trocado.unwrap_or(titulo);
            // O brasão só entra no rótulo quando a imagem chegou.
            let (cla, alianca) = jogo.brasoes(s.id);
            let imagem = |tipo, id| (id > 0).then(|| jogo.imagem_do_brasao(tipo, id)).flatten();
            let imagens = (
                imagem(TipoBrasao::Cla, cla),
                imagem(TipoBrasao::Alianca, alianca),
            );
            let brasoes = (
                if imagens.0.is_some() { cla } else { 0 },
                if imagens.1.is_some() { alianca } else { 0 },
            );
            let icones = jogo.icones_de_relacao(s.id);
            let cores = [jogo.cor_do_nome(s.id), jogo.cor_do_titulo(s.id)];
            let igual = v.rotulo.as_ref().is_some_and(|r| {
                r.0 == nome
                    && r.1 == titulo
                    && r.2 == nivel
                    && r.3 == atacavel
                    && r.4 == corpo.raio
                    && r.5 == corpo.meia_altura
                    && v.cores == cores
                    && v.brasoes == brasoes
                    && v.icones == icones
            });
            if igual {
                continue;
            }
            v.brasoes = brasoes;
            v.icones = icones;
            v.cores = cores;
            v.rotulo = Some((
                nome.to_owned(),
                titulo.to_owned(),
                nivel,
                atacavel,
                corpo.raio,
                corpo.meia_altura,
            ));
            let mut rotulo = Rotulo {
                nome: nome.to_owned(),
                titulo: titulo.to_owned(),
                altura_de_colisao: Some(corpo.meia_altura as f32),
                raio_de_colisao: Some(corpo.raio as f32),
                cor_do_nome: cores[0],
                ..Rotulo::default()
            };
            if let Some(Chave::Npc(npc)) = chave {
                let ficha = self.tabelas.npc(npc);
                if rotulo.nome.is_empty() {
                    rotulo.nome = ficha.nome;
                }
                let invocado = matches!(dados, DoServidor::Npc(n) if n.summon);
                // No `addNpc`, `titulo` é o do servidor sem o nível; o da invocação é o dono.
                if trocado.is_none() && !(invocado && !titulo.is_empty()) {
                    rotulo.titulo = titulo_do_npc(
                        nivel.and_then(|n| u8::try_from(n).ok()),
                        atacavel,
                        ficha.titulo.as_deref(),
                        titulo,
                    );
                }
                rotulo.cor_do_titulo = if invocado {
                    Some(TITULO_DE_INVOCACAO)
                } else {
                    ficha.cor_do_titulo
                };
                rotulo.ajuste = ficha.ajuste;
                rotulo.andar_sobre_correr = corpo.andar_sobre_correr().map(|v| v as f32);
            } else if !rotulo.titulo.is_empty() {
                rotulo.cor_do_titulo = Some(cores[1].unwrap_or(TITULO_DE_JOGADOR));
            }
            let mut brasao = |tipo, id: i32, dds: Option<&str>| {
                let dds = dds?;
                let nome = format!(
                    "brasao/{}/{id}",
                    if tipo == Brasao::Cla {
                        "cla"
                    } else {
                        "alianca"
                    }
                );
                self.tarefas.push(Tarefa::Brasao {
                    nome: nome.clone(),
                    tipo,
                    dds: dds.to_owned(),
                });
                Some(nome)
            };
            rotulo.icones = icones.to_vec();
            rotulo.brasao = brasao(Brasao::Cla, cla, imagens.0);
            rotulo.brasao_da_alianca = brasao(Brasao::Alianca, alianca, imagens.1);
            self.tarefas.push(Tarefa::Rotular(s.id, rotulo));
        }
        self.seres.retain(|&id, v| {
            let fica = v.passada == passada;
            if !fica {
                self.tarefas.push(Tarefa::Esquecer(id));
            }
            fica
        });
        if passada.is_multiple_of(APARAR_A_CADA) {
            self.aparar();
        }
    }

    /// Solta os corpos prontos sem dono, menos os [`CORPOS_DE_SOBRA`] mais recentes.
    fn aparar(&mut self) {
        let passada = self.passada;
        let usados: HashSet<Chave> = self
            .seres
            .values()
            .flat_map(|v| {
                let montaria = v.estado.montaria.and_then(|(tipo, npc)| {
                    u32::try_from(npc)
                        .ok()
                        .map(|npc| Chave::Montaria { tipo, npc })
                });
                [v.chave, v.montaria, montaria]
            })
            .flatten()
            .collect();
        for &c in &usados {
            self.usado_em.insert(c, passada);
        }
        let mut sobra: Vec<(u32, Chave)> = self
            .corpos
            .iter()
            .filter(|(c, a)| a.is_some() && !usados.contains(c))
            .map(|(&c, _)| {
                let parado = self.usado_em.get(&c).map_or(u32::MAX, |&t| passada - t);
                (parado, c)
            })
            .collect();
        sobra.sort_unstable_by_key(|s| s.0);
        for (_, c) in sobra.into_iter().skip(CORPOS_DE_SOBRA) {
            self.corpos.remove(&c);
            self.raios.remove(&c);
            self.texturas.remove(&c);
            self.cavaleiros.remove(&c);
            self.usado_em.remove(&c);
        }
    }

    /// Momentâneos: com a aba escondida não há quem os veja.
    pub fn descartar_momentaneas(&mut self) {
        self.tarefas.retain(|t| {
            !matches!(
                t,
                Tarefa::Golpear { .. }
                    | Tarefa::Conjurar(..)
                    | Tarefa::LargarConjuracao(_)
                    | Tarefa::Reagir(..)
            )
        });
    }

    /// O que não carregou é pedido outra vez (reconexão, mapa novo).
    pub fn esquecer_falhas(&mut self) {
        self.falhas.clear();
    }

    /// O corpo pedido chegou (`None`: não deu para carregar).
    pub fn chegou(&mut self, chave: Chave, aparencia: Option<Aparencia>) {
        match aparencia {
            Some(a) => {
                if let Some(r) = raio_desenhado(&a) {
                    self.raios.insert(chave, f64::from(r));
                }
                self.corpos.insert(chave, Some(a));
            }
            None => {
                self.corpos.remove(&chave);
                self.falhas.insert(chave);
            }
        }
    }

    /// Guarda e gestos: quem já está vestido ganha os clipes sem trocar de corpo.
    pub fn clipes_chegaram(&mut self, chave: Chave, clipes: &Arc<Modelo>) {
        let Some(Some(a)) = self.corpos.get_mut(&chave) else {
            return;
        };
        a.clipes = Some(clipes.clone());
        for (id, v) in &self.seres {
            if v.chave == Some(chave) && v.vestido {
                self.tarefas
                    .push(Tarefa::Revestir(*id, Box::new(a.clone())));
            }
        }
    }

    pub fn guardar_texturas(&mut self, chave: Chave, nomes: Vec<String>) {
        self.texturas.insert(chave, nomes);
    }

    #[must_use]
    pub fn texturas_de(&self, chave: Chave) -> &[String] {
        self.texturas.get(&chave).map_or(&[], Vec::as_slice)
    }

    /// Alguma textura do corpo foi solta: carregar de novo e vestir quem usa.
    pub fn perdeu(&mut self, chave: Chave) {
        self.corpos.remove(&chave);
        for v in self.seres.values_mut() {
            if v.chave == Some(chave) {
                v.vestido = false;
            }
            if v.montaria == Some(chave) {
                v.montaria = None;
            }
        }
    }

    pub fn definir_cavaleiro(&mut self, chave: Chave, clipe: String) {
        self.cavaleiros.insert(chave, clipe);
    }

    /// Fim da sessão.
    pub fn limpar(&mut self) {
        self.tarefas
            .extend(self.seres.keys().map(|&id| Tarefa::Esquecer(id)));
        self.seres.clear();
        self.falhas.clear();
        self.meu_equipamento = None;
    }

    /// A placa foi perdida: os corpos e os nomes precisam ir de novo.
    pub fn recarregar(&mut self) {
        self.tarefas.clear();
        self.seres.clear();
        self.corpos.clear();
        self.raios.clear();
        self.texturas.clear();
        self.usado_em.clear();
        self.cavaleiros.clear();
        self.falhas.clear();
    }

    /// Para quando os dados de nomes chegam depois dos seres.
    pub fn renomear(&mut self) {
        for v in self.seres.values_mut() {
            v.rotulo = None;
        }
    }
}
