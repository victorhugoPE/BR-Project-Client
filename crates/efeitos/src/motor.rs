//! O que está tocando e o que está marcado para tocar. Sem placa de vídeo: testável sozinho.
use crate::cena::{Cena, Corpo};
use crate::efeito::{Efeito, Lugar};
use crate::evento::{Evento, Golpe};
use crate::flecha::{AoChegar, Flecha};
use crate::numeros::{Numeros, TipoDeNumero};
use crate::tabelas::Tabelas;
use glam::{Quat, Vec3};

/// O que sai da vítima em todo golpe que acerta: `attack_effect` do `npcgrp.dat`, igual em 6.517
/// dos 6.519 NPCs e em todas as armaduras.
const GOLPE: &str = "p_u002_a";
/// Crítico sem tiro de alma e sem escudo.
const GOLPE_CRITICO: &str = "p_u004_a";
/// Golpe com tiro de alma por grau (`soulshot.int`): comum e crítico.
const GOLPE_DE_SOULSHOT: [[&str; 2]; 6] = [
    ["e_u505_c", "e_u505_e"],
    ["e_u506_c", "e_u506_e"],
    ["e_u507_c", "e_u507_e"],
    ["e_u508_c", "e_u508_e"],
    ["e_u509_c", "e_u509_e"],
    ["e_u510_c", "e_u510_e"],
];
const MARCA_DE_DESTINO: &str = "e_u093_a";
const MARCA_DE_CHEGADA: &str = "e_u093_b";
const CHEGOU_M: f32 = 0.30;
/// `handness` do arco.
const ARMA_ARCO: u8 = 5;
const SUMIR_MARCA_S: f32 = 0.3;
const PERIODO_DOT_S: f32 = 3.0;
/// Bit da aura de herói: fora da máscara do servidor, e a única que segue no morto.
const HEROI: u32 = 0x8000_0000;

/// Quantos efeitos e partículas o aparelho aguenta.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Nivel {
    Baixo,
    #[default]
    Medio,
    Alto,
}

impl Nivel {
    #[must_use]
    pub fn max_efeitos(self) -> usize {
        match self {
            Self::Baixo => 32,
            Self::Medio => 64,
            Self::Alto => 128,
        }
    }

    #[must_use]
    pub fn max_particulas(self) -> usize {
        match self {
            Self::Baixo => 800,
            Self::Medio => 2000,
            Self::Alto => 6000,
        }
    }
}

/// Momentos que o som acompanha.
#[derive(Debug, Clone, PartialEq)]
pub enum Marco {
    Tiro {
        conjurador: i32,
        id: u32,
        nivel: u32,
    },
    Impacto {
        id: u32,
        nivel: u32,
        onde: Vec3,
    },
    /// Som próprio de um estado anormal (volume e raio padrão).
    Som {
        nome: &'static str,
        onde: Vec3,
    },
}

/// Os estados com som no cliente anterior (`abnormalvfx.js`): veneno não tem desenho no Silent Dark.
fn som_do_estado(bit: u32) -> Option<&'static str> {
    match bit {
        0x2 => Some("skillsound.curse_poison_shot"),
        0x20 => Some("skillsound3.soil_shot"),
        _ => None,
    }
}

#[derive(Debug, Clone)]
pub(crate) enum Tarefa {
    Acao(Box<crate::magias::Notificacao>),
    Numero {
        tipo: TipoDeNumero,
        valor: i64,
        alvo: i32,
        atacante: i32,
    },
    Golpe {
        classe: &'static str,
        alvo: i32,
        atacante: i32,
    },
    Explodir(u32),
}

#[derive(Debug)]
pub(crate) struct Pendente {
    pub em: f64,
    /// Conjuração a que pertence: cancelar apaga.
    pub de: Option<i32>,
    pub tarefa: Tarefa,
}

struct Anormal {
    id: i32,
    bit: u32,
    serie: u32,
    relogio: f32,
}

/// Bits de `AbnormalEffect.java`: (bit, classe, âncora em alturas, escala pelo raio, período).
const ANORMAIS: [(u32, &str, f32, bool, f32); 12] = [
    (0x2, "", 1.0, false, PERIODO_DOT_S),
    (0x1, "a_u001_a", 1.0, false, PERIODO_DOT_S),
    (0x4, "a_u001_a", 1.0, false, PERIODO_DOT_S),
    (0x8, "a_u001_a", 1.0, false, PERIODO_DOT_S),
    (0x10, "a_u001_a", 1.0, false, PERIODO_DOT_S),
    (0x20, "a_u008_a", 1.0, false, PERIODO_DOT_S),
    (0x4000, "a_u007_a", 1.0, true, PERIODO_DOT_S),
    (0x40, "a_u002_a", 2.0, false, 0.0),
    (0x80, "a_u004_a", 2.0, false, 0.0),
    (0x100, "a_u005_a", 2.0, false, 0.0),
    (0x200, "a_u006_a", 0.0, true, 0.0),
    // A aura de herói não é estado anormal; usa um bit fora da máscara do servidor.
    (HEROI, "e_u091_aura", 1.0, true, 0.0),
];

#[derive(Default)]
pub struct Motor {
    pub tabelas: Tabelas,
    pub efeitos: Vec<Efeito>,
    pub flechas: Vec<Flecha>,
    pub cercas: crate::cercas::Cercas,
    pub cubicos: Vec<crate::cubicos::Dono>,
    pub(crate) golpes_do_cubico: Vec<crate::magias::GolpeDoCubico>,
    pub(crate) npcs: Vec<crate::npcs::Npc>,
    /// Só para ferramentas: nome, ator e se voa de tudo o que entrou em cena.
    pub registro: Option<Vec<(String, Option<i32>, bool)>>,
    pub numeros: Numeros,
    pub nivel: Nivel,
    /// O personagem do jogador.
    pub eu: i32,
    pub alvo: Option<i32>,
    pub marcos: Vec<Marco>,
    pub agora: f64,
    pub(crate) pendentes: Vec<Pendente>,
    pub(crate) casts: Vec<(i32, crate::magias::Conjuracao)>,
    pub(crate) lancamentos: Vec<crate::magias::Lancamento>,
    anormais: Vec<Anormal>,
    marca: Option<(u32, Vec3)>,
    pub(crate) serie: u32,
}

/// `APawn::AttackedNotify`: o efeito comum e, por cima, o do tiro de alma ou o do crítico.
fn classes_do_golpe(g: &Golpe) -> [Option<&'static str>; 2] {
    let soulshot = GOLPE_DE_SOULSHOT
        .get(usize::from(g.grau))
        .filter(|_| g.soulshot)
        .map(|c| c[usize::from(g.critico)]);
    let critico = (g.critico && !g.escudo).then_some(GOLPE_CRITICO);
    [Some(GOLPE), soulshot.or(critico)]
}

impl Motor {
    /// Põe um efeito para tocar e devolve seu número. O cliente anterior não tem teto; aqui, quando enche, cede a
    /// vaga o avulso mais velho. Projétil no ar (dele dependem a explosão e o som), marca de
    /// destino e auras ficam, mesmo passando do teto.
    pub fn por(&mut self, mut e: Efeito) -> u32 {
        self.serie = self.serie.wrapping_add(1);
        e.serie = self.serie;
        if self.efeitos.len() >= self.nivel.max_efeitos()
            && let Some(i) = self
                .efeitos
                .iter()
                .position(|e| e.um_tiro && e.lancamento.is_none())
        {
            self.efeitos.remove(i);
        }
        if let Some(r) = &mut self.registro {
            let ator = match e.lugar {
                Lugar::Acao { ator, .. } => Some(ator),
                _ => None,
            };
            r.push((e.nome.clone(), ator, matches!(e.lugar, Lugar::Voo(_))));
        }
        self.efeitos.push(e);
        self.serie
    }

    pub(crate) fn por_flecha(&mut self, f: Flecha) {
        if self.flechas.len() >= self.nivel.max_efeitos() {
            // Só cede quem não carrega uma explosão.
            if let Some(i) = self
                .flechas
                .iter()
                .position(|f| f.ao_chegar == AoChegar::Nada)
            {
                self.flechas.remove(i);
            }
        }
        if let Some(r) = &mut self.registro {
            r.push(("flecha".to_owned(), None, false));
        }
        self.flechas.push(f);
    }

    /// Golpe de arco: a flecha chega junto com o dano.
    pub(crate) fn atirar_flecha(&mut self, cena: &dyn Cena, g: &Golpe) {
        if cena.corpo(g.atacante).is_some_and(|c| c.arma == ARMA_ARCO)
            && let Some(f) = Flecha::nova(
                cena,
                self.agora,
                (g.atacante, g.alvo),
                g.atraso.max(0.0),
                None,
            )
        {
            self.por_flecha(f);
        }
    }

    fn andar_flechas(&mut self, cena: &dyn Cena) {
        let agora = self.agora;
        let mut chegaram = Vec::new();
        self.flechas.retain_mut(|f| {
            let chegou = f.andar(cena, agora);
            if chegou && let AoChegar::Explodir(l) = f.ao_chegar {
                chegaram.push((l, f.giro));
            }
            !chegou
        });
        for (l, giro) in chegaram {
            self.explodir(cena, l, Some(giro));
        }
    }

    pub(crate) fn semente(&self) -> u32 {
        self.serie.wrapping_mul(2_654_435_761)
    }

    pub fn efeito(&mut self, serie: u32) -> Option<&mut Efeito> {
        self.efeitos.iter_mut().find(|e| e.serie == serie)
    }

    /// Monta uma classe `LineageEffect` sem pôr para tocar.
    #[must_use]
    pub fn montar(&self, classe: &str, lugar: Lugar, escala: f32) -> Option<Efeito> {
        let c = self.tabelas.classe(classe)?;
        let mut e = Efeito::novo(classe.to_owned(), &c.emissores, self.semente(), lugar);
        e.vida_max = c.tempo_de_vida;
        if c.autodestroi {
            e.marcar_autodestrutivo();
        }
        e.ajustar(escala, None);
        Some(e)
    }

    /// Uma classe solta num ponto.
    pub fn tocar(&mut self, classe: &str, pos: Vec3, giro: Quat) -> Option<u32> {
        let mut e = self.montar(classe, Lugar::Fixo, 1.0)?;
        e.pos = pos;
        e.giro = giro;
        Some(self.por(e))
    }

    /// Marca do clique no chão (`e_u093_a`), até chegar ou cancelar.
    pub fn marcar_destino(&mut self, pos: Vec3) {
        self.apagar_marca();
        if let Some(mut e) = self.montar(MARCA_DE_DESTINO, Lugar::Fixo, 1.0) {
            e.pos = pos;
            e.um_tiro = false;
            self.marca = Some((self.por(e), pos));
        }
    }

    pub fn cancelar_destino(&mut self) {
        if let Some((serie, _)) = self.marca.take()
            && let Some(e) = self.efeito(serie)
        {
            e.sumir(SUMIR_MARCA_S);
        }
    }

    fn apagar_marca(&mut self) {
        if let Some((serie, _)) = self.marca.take() {
            self.efeitos.retain(|e| e.serie != serie);
        }
    }

    fn chegada(&mut self, cena: &dyn Cena) {
        let Some((_, pos)) = self.marca else { return };
        if cena
            .corpo(self.eu)
            .is_some_and(|c| c.pes.distance(pos) < CHEGOU_M)
        {
            self.apagar_marca();
            self.tocar(MARCA_DE_CHEGADA, pos, Quat::IDENTITY);
        }
    }

    pub fn receber(&mut self, ev: &Evento, cena: &dyn Cena) {
        match ev {
            &Evento::Conjurar {
                conjurador,
                alvo,
                id,
                nivel,
                duracao,
            } => {
                self.conjurar(cena, conjurador, alvo, id, nivel, duracao);
            }
            &Evento::Lancar {
                conjurador,
                alvo,
                id,
            } => self.associar(cena, conjurador, alvo, id),
            &Evento::Cancelar { conjurador } => self.cancelar(conjurador),
            Evento::Golpe(g) => {
                self.atirar_flecha(cena, g);
                self.golpe(g);
            }
            &Evento::Morte { id } => {
                self.desfazer_golpes(id);
                self.cancelar(id);
                self.npc_morreu(cena, id);
            }
            &Evento::Cerca { id, cerca } => self.cercas.por(id, cerca),
            &Evento::Saiu { id } => {
                self.cercas.tirar(id);
                self.desfazer_golpes(id);
                self.cancelar(id);
                self.estado(id, 0, false);
                self.npc_saiu(id);
                self.esquecer_cubicos(id);
            }
            &Evento::Social { id, acao } => self.social(cena, id, acao),
            Evento::Sistema { msg, numeros } => {
                for (tipo, valor) in self.numeros.sistema(*msg, numeros, self.agora) {
                    let alvo = match tipo {
                        TipoDeNumero::Recebido | TipoDeNumero::Exp | TipoDeNumero::Sp => {
                            Some(self.eu)
                        }
                        _ => self.alvo,
                    };
                    if let Some(c) = alvo.and_then(|a| cena.corpo(a)) {
                        self.numeros.mostrar(tipo, valor, cabeca(&c), self.agora);
                    }
                }
            }
            &Evento::Estado { id, anormal, heroi } => self.estado(id, anormal, heroi),
            Evento::Cubicos { id, lista } => self.cubicos(cena, *id, lista),
        }
    }

    fn golpe(&mut self, g: &Golpe) {
        let sou_o_alvo = g.alvo == self.eu;
        self.numeros.ataque(
            g.atacante == self.eu,
            sou_o_alvo,
            g.errou,
            f64::from(g.atraso),
            self.agora,
        );
        let tipo = match (g.errou, sou_o_alvo, g.critico) {
            (true, ..) => TipoDeNumero::Errou,
            (false, true, true) => TipoDeNumero::RecebidoCritico,
            (false, true, false) => TipoDeNumero::Recebido,
            (false, false, true) => TipoDeNumero::Critico,
            (false, false, false) => TipoDeNumero::Golpe,
        };
        let em = self.agora + f64::from(g.atraso.max(0.0));
        let valor = i64::from(g.dano);
        self.pendentes.push(Pendente {
            em,
            de: None,
            tarefa: Tarefa::Numero {
                tipo,
                valor,
                alvo: g.alvo,
                atacante: g.atacante,
            },
        });
        if g.errou {
            return;
        }
        for classe in classes_do_golpe(g).into_iter().flatten() {
            self.pendentes.push(Pendente {
                em,
                de: None,
                tarefa: Tarefa::Golpe {
                    classe,
                    alvo: g.alvo,
                    atacante: g.atacante,
                },
            });
        }
    }

    /// O servidor cancela o golpe de quem morre ou some antes do contato: número e faísca não
    /// saem. Se a mensagem de dano já o confirmou, ficam.
    fn desfazer_golpes(&mut self, quem: i32) {
        let (agora, eu) = (self.agora, self.eu);
        let numeros = &mut self.numeros;
        let mut confirmados = Vec::new();
        self.pendentes.retain(|p| match p.tarefa {
            Tarefa::Numero {
                tipo,
                alvo,
                atacante,
                ..
            } if atacante == quem && p.em > agora => {
                let fica = tipo != TipoDeNumero::Errou
                    && !numeros.desfazer_ataque(atacante == eu, alvo == eu, p.em);
                if fica {
                    confirmados.push(p.em);
                }
                fica
            }
            _ => true,
        });
        // As faíscas entram na fila depois do número do mesmo golpe.
        self.pendentes.retain(|p| {
            !matches!(p.tarefa, Tarefa::Golpe { atacante, .. }
                if atacante == quem && p.em > agora && !confirmados.contains(&p.em))
        });
    }

    /// Na borda da vítima virada para quem bateu.
    fn golpe_na_vitima(&mut self, cena: &dyn Cena, classe: &str, alvo: i32, atacante: i32) {
        let Some(c) = cena.corpo(alvo) else { return };
        let mut pos = c.centro();
        let mut giro = Quat::IDENTITY;
        if let Some(a) = cena.corpo(atacante) {
            let d = Vec3::new(pos.x - a.pes.x, 0.0, pos.z - a.pes.z);
            if let Some(d) = d.try_normalize() {
                pos -= d * c.raio;
                giro = Quat::from_rotation_y((-d.z).atan2(d.x));
            }
        }
        if let Some(serie) = self.tocar(classe, pos, giro)
            && let Some(e) = self.efeito(serie)
        {
            e.dono = Some(alvo);
        }
    }

    /// Ação social 15 é o level up; 16 (nobre) só em jogadores.
    fn social(&mut self, cena: &dyn Cena, id: i32, acao: i32) {
        let Some(c) = cena.corpo(id) else { return };
        let classe = match acao {
            15 => "e_u004_a",
            16 if !c.npc => "e_u091_a",
            _ => return,
        };
        if let Some(mut e) = self.montar(
            classe,
            Lugar::Ponto {
                ator: id,
                cima: -1.0,
                frente: 0.0,
            },
            1.0,
        ) {
            e.dono = Some(id);
            e.colocar(cena, 0.0);
            self.por(e);
        }
    }

    /// Estados anormais no corpo (`abnormalvfx.js`); a lista zera quando o ser morre.
    pub fn estado(&mut self, id: i32, anormal: u32, heroi: bool) {
        let mascara = anormal & 0x7fff_ffff | u32::from(heroi) << 31;
        let efeitos = &mut self.efeitos;
        self.anormais.retain(|a| {
            let fica = a.id != id || mascara & a.bit != 0;
            // cliente anterior `abnormalvfx.js`: some na hora, com o que já nasceu.
            if !fica {
                efeitos.retain(|e| e.serie != a.serie);
            }
            fica
        });
        for (bit, ..) in ANORMAIS {
            if mascara & bit != 0 && !self.anormais.iter().any(|a| a.id == id && a.bit == bit) {
                self.anormais.push(Anormal {
                    id,
                    bit,
                    serie: 0,
                    relogio: PERIODO_DOT_S,
                });
            }
        }
    }

    fn renovar_anormais(&mut self, cena: &dyn Cena, dt: f32) {
        let mut anormais = std::mem::take(&mut self.anormais);
        for a in &mut anormais {
            let Some(&(_, classe, alturas, pelo_raio, periodo)) =
                ANORMAIS.iter().find(|x| x.0 == a.bit)
            else {
                continue;
            };
            a.relogio += dt;
            let vivo = self.efeitos.iter().any(|e| e.serie == a.serie);
            let na_hora = if periodo > 0.0 {
                a.relogio >= periodo
            } else {
                !vivo
            };
            let Some(c) = cena
                .corpo(a.id)
                .filter(|c| na_hora && (!c.morto || a.bit == HEROI))
            else {
                continue;
            };
            if let Some(nome) = som_do_estado(a.bit) {
                let onde = c.centro();
                self.marcos.push(Marco::Som { nome, onde });
            }
            if classe.is_empty() {
                a.relogio %= periodo;
                continue;
            }
            let escala = if pelo_raio {
                c.raio * 100.0 / 9.0
            } else if periodo > 0.0 {
                (c.raio * c.altura * 10_000.0 / 207.0).sqrt().max(1.0)
            } else {
                1.0
            };
            // O soquete `e_bone` fica 8,5 UU acima do osso da cabeça.
            let lugar = match cena.osso(a.id, "Bip01_head") {
                Some(_) if alturas == 2.0 => Lugar::Cabeca { ator: a.id },
                _ => Lugar::Ser {
                    ator: a.id,
                    alturas,
                    acima: if alturas == 2.0 { 0.085 } else { 0.0 },
                },
            };
            if let Some(mut e) = self.montar(classe, lugar, escala) {
                e.um_tiro = false;
                e.no_morto = a.bit == HEROI;
                e.dono = Some(a.id);
                e.colocar(cena, 0.0);
                a.serie = self.por(e);
                a.relogio = if periodo > 0.0 {
                    a.relogio % periodo
                } else {
                    0.0
                };
            }
        }
        anormais.append(&mut self.anormais);
        self.anormais = anormais;
    }

    fn executar(&mut self, cena: &dyn Cena, tarefa: Tarefa) {
        match tarefa {
            Tarefa::Acao(n) => self.acionar(cena, *n),
            Tarefa::Numero {
                tipo, valor, alvo, ..
            } => {
                if let Some(c) = cena.corpo(alvo).filter(|_| !cena.escondido(alvo)) {
                    self.numeros.mostrar(tipo, valor, cabeca(&c), self.agora);
                }
            }
            Tarefa::Golpe {
                classe,
                alvo,
                atacante,
            } => self.golpe_na_vitima(cena, classe, alvo, atacante),
            Tarefa::Explodir(l) => self.explodir(cena, l, None),
        }
    }

    /// Um quadro: tarefas vencidas, conjurações, efeitos e projéteis.
    pub fn avancar(&mut self, dt: f32, cena: &dyn Cena) {
        self.agora += f64::from(dt);
        let agora = self.agora;
        while let Some(i) = self.pendentes.iter().position(|p| p.em <= agora) {
            let p = self.pendentes.remove(i);
            self.executar(cena, p.tarefa);
        }
        self.andar_conjuracoes(cena);
        self.andar_flechas(cena);
        self.andar_cubicos(cena, dt);
        self.renovar_anormais(cena, dt);
        self.chegada(cena);
        let mut chegaram = Vec::new();
        self.efeitos.retain_mut(|e| {
            let fica = e.atualizar(dt, cena);
            if e.chegou
                && let Some(l) = e.lancamento.take()
            {
                chegaram.push((l, e.giro));
            }
            fica
        });
        for (l, giro) in chegaram {
            self.explodir(cena, l, Some(giro));
        }
    }

    /// A aba voltou depois de `parado` segundos sem quadros: o que venceu nesse tempo sai sem
    /// tocar, e o que ainda não venceu segue na hora certa. Chame antes dos recados novos.
    pub fn descartar_vencidos(&mut self, parado: f32, cena: &dyn Cena) {
        self.agora += f64::from(parado);
        let agora = self.agora;
        self.pendentes.retain(|p| p.em > agora);
        self.descartar_conjuracoes();
        let mut perdidos = Vec::new();
        self.flechas.retain(|f| {
            let fica = !f.chegaria(agora);
            if !fica && let AoChegar::Explodir(l) = f.ao_chegar {
                perdidos.push(l);
            }
            fica
        });
        self.efeitos.retain_mut(|e| {
            e.idade += parado;
            if matches!(e.lugar, Lugar::Voo(_)) && e.colocar(cena, parado) && e.chegou {
                perdidos.extend(e.lancamento);
                return false;
            }
            true
        });
        self.descartar_lancamentos(&perdidos);
        for a in &mut self.anormais {
            a.relogio += parado;
        }
    }

    pub fn limpar(&mut self) {
        self.efeitos.clear();
        self.flechas.clear();
        self.cubicos.clear();
        self.golpes_do_cubico.clear();
        self.npcs.clear();
        self.pendentes.clear();
        self.casts.clear();
        self.lancamentos.clear();
        self.anormais.clear();
        self.marca = None;
        self.marcos.clear();
        self.numeros.vivos.clear();
    }
}

/// Onde nascem os números: um pouco acima do topo do corpo.
fn cabeca(c: &Corpo) -> Vec3 {
    c.pes + Vec3::Y * (c.altura * 2.2)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::field_reassign_with_default)]
mod testes;

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::field_reassign_with_default)]
mod testes_vida;
