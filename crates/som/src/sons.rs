//! Quem toca, onde e quão alto. Recebe os acontecimentos, devolve comandos para a página.
use crate::banco::{Banco, Fase};
use crate::magias::Magias;
use crate::mundo::{FADE_DIA_NOITE_S, Mapa};
use crate::objetos::{Portas, Quedas};
use crate::passos::{Chao, Passos, cruzou};
use crate::regras::{DE_DIA, DE_NOITE, VOLUME_PADRAO, alcance, ambiente_ativo, audivel};
use contratos::som::{Canal, Comando, Volumes};
use glam::Vec3;
use std::collections::HashMap;

const SOM_DE_LEVEL_UP: u32 = 20002;
const ACAO_DE_LEVEL_UP: i32 = 15;
const RAIO_DA_ARMA: f32 = 40.0;
/// Atualizações de ambiente e música por segundo.
const PASSO_DO_MUNDO_S: f32 = 0.25;
const FADE_DE_MUSICA_S: f32 = 2.0;

/// Magias que o cliente original toca caladas.
fn calada(id: u32, nivel: u32) -> bool {
    id == 2320 || id == 2094 || (id == 2036 && nivel == 2)
}

/// Os controles das opções: nível e mudo por canal.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Opcoes {
    pub niveis: Volumes,
    pub mudo_geral: bool,
    pub mudos: [bool; 5],
    pub sons_de_noite: bool,
    /// Passos: o cliente anterior no ar não toca (`steps.js` não é importado). Desligado até o dono decidir.
    pub passos: bool,
}

impl Default for Opcoes {
    /// Começa mudo: só o jogo de verdade liga o som.
    fn default() -> Self {
        Self {
            niveis: Volumes {
                master: 0.7,
                music: 0.35,
                sfx: 0.8,
                ambient: 0.45,
                ui: 0.6,
                voice: 0.8,
            },
            mudo_geral: true,
            mudos: [false; 5],
            sons_de_noite: true,
            passos: false,
        }
    }
}

impl Opcoes {
    #[must_use]
    pub fn volumes(&self) -> Volumes {
        let v = |ligado: bool, n: f32| if ligado { n.clamp(0.0, 1.0) } else { 0.0 };
        let n = self.niveis;
        let [music, sfx, ambient, ui, voice] = self.mudos;
        Volumes {
            master: v(!self.mudo_geral, n.master),
            music: v(!music, n.music),
            sfx: v(!sfx, n.sfx),
            ambient: v(!ambient, n.ambient),
            ui: v(!ui, n.ui),
            voice: v(!voice, n.voice),
        }
    }
}

struct Golpe {
    em: f64,
    atacante: i32,
    alvo: i32,
    pos: Vec3,
    batida: Batida,
}

/// O que o pacote e o equipamento dizem de um golpe que acertou.
#[derive(Debug, Clone, Copy, Default)]
pub struct Batida {
    pub critico: bool,
    pub soulshot: bool,
    /// Item do escudo que segurou.
    pub escudo: Option<u32>,
    /// Arma de quem bateu.
    pub arma: Option<u32>,
}

/// `ALAudio.int`, seção `EtcSound`.
const SOM_DO_CRITICO: &str = "skillsound.critical_hit_02";
const SOM_DO_SOULSHOT: &str = "skillsound.soul_shot_shot";
const VOLUME_DA_BATIDA: f32 = 250.0;
const RAIO_DA_BATIDA: f32 = 50.0;

#[derive(Default)]
pub struct Sons {
    pub banco: Banco,
    pub passos: Passos,
    pub mapa: Mapa,
    pub magias: Magias,
    pub quedas: Quedas,
    pub portas: Portas,
    do_mundo: do_mundo::Memoria,
    opcoes: Opcoes,
    pub eu: i32,
    arma: u32,
    npcs: HashMap<i32, u32>,
    golpes: Vec<Golpe>,
    conjurando: Vec<(i32, u32)>,
    gestos: Vec<do_gesto::Devido>,
    fases: HashMap<i32, (String, f32)>,
    ouvinte: Option<Vec3>,
    vivos: Vec<String>,
    chuva: Option<da_chuva::Chove>,
    zona: Option<usize>,
    musica: Option<String>,
    dia_noite: Option<(bool, bool)>,
    acumulado: f32,
    agora: f64,
    serie: u32,
    sorteio: u32,
    fila: Vec<Comando>,
}

impl Sons {
    #[must_use]
    pub fn novo() -> Self {
        let mut s = Self {
            sorteio: 0x2545_F491,
            ..Default::default()
        };
        s.definir_opcoes(Opcoes::default());
        s
    }

    /// Os comandos acumulados desde a última chamada.
    pub fn comandos(&mut self) -> std::vec::Drain<'_, Comando> {
        self.fila.drain(..)
    }

    /// Aba escondida: o que só valia naquele instante não toca na volta; parar e trocar ficam.
    pub fn descartar_momentaneos(&mut self) {
        self.golpes.clear();
        self.gestos.clear();
        self.fila.retain(|c| {
            !matches!(
                c,
                Comando::Tocar { .. } | Comando::Voz { .. } | Comando::Precarregar { .. }
            )
        });
    }

    #[must_use]
    pub fn opcoes(&self) -> Opcoes {
        self.opcoes
    }

    pub fn definir_opcoes(&mut self, o: Opcoes) {
        self.opcoes = o;
        self.fila.push(Comando::Volumes {
            volumes: o.volumes(),
        });
    }

    pub fn ouvinte(&mut self, pos: Vec3, frente: Vec3, cima: Vec3) {
        if self.ouvinte.is_some_and(|o| o.distance_squared(pos) < 1e-6) {
            return;
        }
        self.ouvinte = Some(pos);
        let (pos, frente, cima) = (pos.to_array(), frente.to_array(), cima.to_array());
        self.fila.push(Comando::Ouvinte { pos, frente, cima });
    }

    fn sortear(&mut self, n: usize) -> usize {
        self.sorteio ^= self.sorteio << 13;
        self.sorteio ^= self.sorteio >> 17;
        self.sorteio ^= self.sorteio << 5;
        self.sorteio as usize % n.max(1)
    }

    /// Um som no mundo, se estiver ao alcance; devolve o número para parar.
    pub fn tocar_em(&mut self, som: &str, pos: Vec3, volume: f32, raio: f32) -> Option<u32> {
        if som.is_empty() || !audivel(self.ouvinte, pos, raio) {
            return None;
        }
        self.serie = self.serie.wrapping_add(1);
        self.fila.push(Comando::Tocar {
            som: som.to_lowercase(),
            pos: Some(pos.to_array()),
            ganho: volume / 255.0,
            alcance: alcance(raio),
            tom: 1.0,
            canal: Canal::Sfx,
            id: Some(self.serie),
        });
        Some(self.serie)
    }

    /// Som de interface, sem posição.
    pub fn tocar_2d(&mut self, som: &str, volume: f32) {
        let som = som.to_lowercase();
        self.fila.push(Comando::Tocar {
            som,
            pos: None,
            ganho: volume / 255.0,
            alcance: 0.0,
            tom: 1.0,
            canal: Canal::Ui,
            id: None,
        });
    }

    fn um_de(&mut self, sons: &[usize], pos: Vec3, volume: f32, raio: f32) {
        if sons.is_empty() {
            return;
        }
        let i = sons[self.sortear(sons.len())];
        if let Some(n) = self.banco.names.get(i).cloned() {
            self.tocar_em(&n, pos, volume, raio);
        }
    }

    /// Liga um ser ao banco de sons da sua criatura e adianta o download.
    pub fn seguir_npc(&mut self, id: i32, npc_id: u32) {
        self.npcs.insert(id, npc_id);
        let Some(c) = self.banco.npc.get(&npc_id.to_string()) else {
            return;
        };
        let indices: Vec<usize> = c.a.iter().chain(&c.d).chain(&c.m).copied().collect();
        let sons: Vec<String> = self
            .banco
            .nomes(&indices)
            .iter()
            .map(|s| s.to_lowercase())
            .collect();
        if !sons.is_empty() {
            self.fila.push(Comando::Precarregar { sons });
        }
    }

    pub fn esquecer(&mut self, id: i32) {
        // O golpe que não chegou a acertar não soa.
        self.golpes
            .retain(|g| g.atacante != id || g.em <= self.agora);
        self.conjurando.retain(|&(q, _)| q != id);
        self.esquecer_do_mundo(id);
        self.npcs.remove(&id);
        self.fases.remove(&id);
    }

    pub fn definir_arma(&mut self, item: u32) {
        self.arma = item;
    }

    /// `attack` que não errou: o som sai quando o golpe acerta.
    pub fn ataque(
        &mut self,
        atacante: i32,
        alvo: i32,
        batida: Batida,
        atraso_s: f32,
        pos_do_alvo: Vec3,
    ) {
        let em = self.agora + f64::from(atraso_s.max(0.0));
        self.golpes.push(Golpe {
            em,
            atacante,
            alvo,
            pos: pos_do_alvo,
            batida,
        });
        if atraso_s <= 0.0 {
            self.vencidos();
        }
    }

    fn criatura(&self, id: i32) -> Option<crate::banco::Criatura> {
        self.npcs
            .get(&id)
            .and_then(|n| self.banco.npc.get(&n.to_string()))
            .cloned()
    }

    fn vencidos(&mut self) {
        while let Some(i) = self.golpes.iter().position(|g| g.em <= self.agora) {
            let g = self.golpes.remove(i);
            let padrao = |v: Option<f32>, d| v.unwrap_or(d);
            let vitima = self.criatura(g.alvo);
            // `Action_Attack`: um só, nesta ordem: escudo, crítico, tiro de alma ou a pele.
            let escudo = g.batida.escudo.and_then(|e| self.batidas(e));
            if let Some(sons) = escudo {
                self.um_de(&sons, g.pos, VOLUME_PADRAO, RAIO_DA_ARMA);
            } else if g.batida.critico {
                self.tocar_em(SOM_DO_CRITICO, g.pos, VOLUME_DA_BATIDA, RAIO_DA_BATIDA);
            } else if g.batida.soulshot {
                self.tocar_em(SOM_DO_SOULSHOT, g.pos, VOLUME_DA_BATIDA, RAIO_DA_BATIDA);
            } else if let Some(c) = &vitima {
                let (v, r) = (
                    padrao(c.v, VOLUME_PADRAO),
                    padrao(c.r, crate::regras::RAIO_PADRAO),
                );
                self.um_de(&c.d, g.pos, v, r);
            }
            if let Some(c) = &vitima {
                let (v, r) = (
                    padrao(c.v, VOLUME_PADRAO),
                    padrao(c.r, crate::regras::RAIO_PADRAO),
                );
                self.um_de(&c.m, g.pos, v, r); // o grito
            }
            if let Some(c) = self.criatura(g.atacante) {
                let (v, r) = (
                    padrao(c.v, VOLUME_PADRAO),
                    padrao(c.r, crate::regras::RAIO_PADRAO),
                );
                self.um_de(&c.a, g.pos, v, r);
            }
            let minha = (g.atacante == self.eu).then_some(self.arma);
            if let Some(sons) = g.batida.arma.or(minha).and_then(|a| self.batidas(a)) {
                self.um_de(&sons, g.pos, VOLUME_PADRAO, RAIO_DA_ARMA);
            }
        }
    }

    /// Sons de batida de uma arma ou de um escudo.
    fn batidas(&self, item: u32) -> Option<Vec<usize>> {
        let a = self.banco.weapon.get(&item.to_string())?;
        (!a.h.is_empty()).then(|| a.h.clone())
    }

    pub fn morte(&mut self, id: i32, pos: Vec3) {
        self.parar_conjuracao(id);
        if let Some(c) = self.criatura(id) {
            let (v, r) = (
                c.v.unwrap_or(VOLUME_PADRAO),
                c.r.unwrap_or(crate::regras::RAIO_PADRAO),
            );
            self.um_de(&c.m, pos, v, r);
        }
        self.esquecer(id);
    }

    fn magia(
        &mut self,
        fase: Fase,
        id: u32,
        nivel: u32,
        pos: Vec3,
        voz: Option<u8>,
        quem: Option<i32>,
    ) -> bool {
        if calada(id, nivel) {
            return false;
        }
        let Some(mut sons) = self.banco.magia(id, nivel, fase) else {
            return false;
        };
        sons.extend(voz.and_then(|v| self.banco.voz(id, nivel, fase, v)));
        for s in &sons {
            if let Some(n) = self.tocar_em(&s.som, pos, s.volume, s.raio)
                && let Some(q) = quem
            {
                self.conjurando.push((q, n));
            }
        }
        !sons.is_empty()
    }

    /// Começo da conjuração; `voz` é o tipo de malha de um jogador.
    pub fn conjurar(&mut self, quem: i32, id: u32, nivel: u32, pos: Vec3, voz: Option<u8>) -> bool {
        // Só a última conjuração de um ser se cancela; as anteriores já acabaram.
        self.conjurando.retain(|&(q, _)| q != quem);
        self.magia(Fase::Conjuracao, id, nivel, pos, voz, Some(quem))
    }

    /// Tiro: lançamento de uma magia, ou o clarão de um soulshot.
    pub fn tiro(&mut self, id: u32, nivel: u32, pos: Vec3, voz: Option<u8>) -> bool {
        self.magia(Fase::Tiro, id, nivel, pos, voz, None)
    }

    pub fn impacto(&mut self, id: u32, nivel: u32, pos: Vec3) -> bool {
        self.magia(Fase::Impacto, id, nivel, pos, None, None)
    }

    pub fn parar_conjuracao(&mut self, quem: i32) {
        self.gesto(quem, [], Vec3::ZERO);
        let fila = &mut self.fila;
        self.conjurando.retain(|&(q, id)| {
            if q == quem {
                fila.push(Comando::Parar { id });
            }
            q != quem
        });
    }

    pub fn social(&mut self, acao: i32, pos: Vec3) -> bool {
        acao == ACAO_DE_LEVEL_UP
            && self.magia(Fase::Conjuracao, SOM_DE_LEVEL_UP, 1, pos, None, None)
    }

    /// Voz de uma `SystemMessage` (o campo `voice` do texto da mensagem).
    pub fn voz_de_sistema(&mut self, nome: &str) {
        if !nome.is_empty() {
            let nome = nome.to_lowercase();
            self.fila.push(Comando::Voz { nome });
        }
    }

    /// `PlaySound` do servidor: 0 som estéreo sem posição (missão), 2 fala do tutorial. A música
    /// (1) não é tocada, como no cliente anterior.
    pub fn do_servidor(&mut self, tipo: i32, nome: &str) {
        match tipo {
            0 if !nome.is_empty() => self.tocar_2d(nome, 255.0),
            2 => self.voz_de_sistema(nome),
            _ => {}
        }
    }

    pub fn equipar(&mut self, item: u32) {
        let som = self
            .banco
            .weapon
            .get(&item.to_string())
            .and_then(|a| a.e)
            .and_then(|i| self.banco.names.get(i).cloned());
        if let Some(s) = som {
            self.tocar_2d(&s, VOLUME_PADRAO);
        }
    }

    /// Cada quadro de um jogador visível: `fase` é a posição na animação, de 0 a 1.
    pub fn animacao(
        &mut self,
        id: i32,
        modelo: &str,
        animacao: &str,
        fase: f32,
        pes: Vec3,
        chao: &Chao<'_>,
    ) {
        if !self.opcoes.passos {
            return;
        }
        let Some(clipe) = self.passos.clipe(modelo, animacao).cloned() else {
            self.fases.remove(&id);
            return;
        };
        let antes = match self.fases.get_mut(&id) {
            Some((a, f)) if a == animacao => std::mem::replace(f, fase),
            _ => {
                self.fases.insert(id, (animacao.to_owned(), fase));
                return;
            }
        };
        for p in clipe.steps.iter().filter(|p| cruzou(p.u, antes, fase)) {
            let sons = self.passos.sons(chao, &clipe.gait);
            if sons.is_empty() {
                continue;
            }
            let n = sons.len();
            let som = self.passos.sons(chao, &clipe.gait)[self.sorteio as usize % n].clone();
            self.sortear(n);
            self.tocar_em(&som, pes, p.volume, p.radius);
        }
    }

    pub fn trocar_mapa(&mut self, mapa: Mapa) {
        self.fila.push(Comando::AmbientePararTudo);
        self.mapa = mapa;
        self.vivos.clear();
        self.chuva = None;
        self.zona = None;
        self.musica = None;
    }

    /// Um quadro. `jogador` é o corpo (não a câmera) que está dentro das zonas.
    pub fn avancar(&mut self, dt: f32, jogador: Vec3, hora: f32) {
        self.agora += f64::from(dt);
        self.vencidos();
        self.vencidos_do_mundo();
        self.acumulado += dt;
        if self.acumulado < PASSO_DO_MUNDO_S {
            return;
        }
        self.acumulado = 0.0;
        self.atualizar_musica(jogador);
        self.atualizar_ambiente(jogador, hora);
    }

    fn atualizar_musica(&mut self, jogador: Vec3) {
        let zona = self.mapa.zona_em(jogador);
        if zona == self.zona {
            return;
        }
        self.zona = zona;
        let musicas = zona
            .and_then(|z| self.mapa.zonas.get(z))
            .map(|z| z.musicas.clone())
            .unwrap_or_default();
        let musica = (!musicas.is_empty()).then(|| musicas[self.sortear(musicas.len())].clone());
        if musica != self.musica {
            self.musica.clone_from(&musica);
            self.fila.push(Comando::Musica {
                arquivo: musica,
                fade: FADE_DE_MUSICA_S,
            });
        }
    }

    fn atualizar_ambiente(&mut self, jogador: Vec3, hora: f32) {
        let noite_ligada = self.opcoes.sons_de_noite;
        let fase = (
            ambiente_ativo(DE_DIA, hora, noite_ligada),
            ambiente_ativo(DE_NOITE, hora, noite_ligada),
        );
        let fade = if self.dia_noite.is_some_and(|f| f != fase) {
            FADE_DIA_NOITE_S
        } else {
            0.0
        };
        self.dia_noite = Some(fase);
        let querem = self.mapa.querem(jogador, hora, noite_ligada, &self.vivos);
        let fila = &mut self.fila;
        let emissores = &self.mapa.emissores;
        self.vivos.retain(|chave| {
            let fica = querem.iter().any(|&i| emissores[i].chave == *chave);
            if !fica {
                fila.push(Comando::AmbienteParar {
                    chave: chave.clone(),
                    fade,
                });
            }
            fica
        });
        for i in querem {
            let e = &emissores[i];
            if self.vivos.contains(&e.chave) {
                continue;
            }
            self.vivos.push(e.chave.clone());
            fila.push(Comando::AmbienteIniciar {
                chave: e.chave.clone(),
                som: e.som.to_lowercase(),
                pos: Some(e.pos.to_array()),
                ganho: e.volume / 255.0,
                alcance: alcance(e.raio),
                fade,
                tom: 1.0,
            });
        }
    }
}

mod da_chuva;
mod do_gesto;
mod do_mundo;
pub use da_chuva::Chove;
pub use do_gesto::Marcado;
pub use do_mundo::VOAM;

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes;
#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes_do_mundo;
