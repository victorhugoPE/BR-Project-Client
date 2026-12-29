//! O que o servidor conta e vira som com regra própria do cliente anterior: troca de arma, magia
//! (`skill-events.js`), item caindo (`drops.js`) e porta (`doors.js`).
use super::Sons;
use crate::banco::Fase;
use glam::Vec3;
use std::collections::HashMap;

/// `drop-arrival.js`, `THROW_SOUND`.
const SOM_DO_ARREMESSO: &str = "itemsound.item_throw";
/// `world-events.js`: volume e raio do som de item caindo.
const DA_QUEDA: (f32, f32) = (250.0, 30.0);
/// `world.js`: volume e raio do som de porta.
const DA_PORTA: (f32, f32) = (220.0, 40.0);
/// Animações de queda que voam.
/// Animações de queda em que o item voa antes de bater no chão.
pub const VOAM: std::ops::RangeInclusive<i32> = 1..=3;
/// Graus de dano da porta; no último ela está quebrada.
const GRAUS_DE_DANO: i32 = 7;
/// Poção de cura: a única sem gesto que tem som por nível.
const COM_SOM_POR_NIVEL: u32 = 2036;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Dono {
    Item(i32),
    Porta(i32),
}

struct Agendado {
    em: f64,
    dono: Dono,
    som: String,
    pos: Vec3,
    volume: f32,
    raio: f32,
}

#[derive(Default)]
pub(super) struct Memoria {
    /// Última arma vista na mão; `None` antes da primeira.
    arma: Option<u32>,
    /// Última magia de cada um: (skill, nível, voz), para o disparo que vem depois.
    lancadas: HashMap<i32, (u32, u32, Option<u8>)>,
    /// (fechada, dano) das portas que o servidor já contou.
    portas: HashMap<i32, (bool, i32)>,
    agendados: Vec<Agendado>,
}

impl Sons {
    /// Entrou no mundo: nada do personagem anterior vale.
    pub fn nova_sessao(&mut self) {
        self.do_mundo = Memoria::default();
        self.definir_arma(0);
    }

    /// A arma na minha mão agora (0: nenhuma); `None`: ainda não se sabe. O som de equipar só
    /// toca na troca, não na primeira vez (`sheet.js`).
    pub fn equipamento(&mut self, arma: Option<u32>) {
        let Some(arma) = arma else {
            self.do_mundo.arma = None;
            return;
        };
        let antes = self.do_mundo.arma.replace(arma);
        self.definir_arma(arma);
        if arma > 0 && antes.is_some_and(|a| a != arma) {
            self.equipar(arma);
        }
    }

    /// `skillCast`: tiro de alma toca já o disparo; magia sem gesto toca sem voz e sem parar;
    /// as outras tocam a conjuração com a voz de quem lança.
    pub fn magia_do_servidor(
        &mut self,
        quem: i32,
        id: u32,
        nivel: u32,
        voz: Option<u8>,
        pos: Vec3,
    ) {
        self.do_mundo.lancadas.insert(quem, (id, nivel, voz));
        if self.magias.e_tiro(id) {
            self.tiro(id, nivel, pos, voz);
        } else if self.magias.sem_corpo(id, nivel) {
            let linha = if id == COM_SOM_POR_NIVEL { nivel } else { 1 };
            self.magia(Fase::Conjuracao, id, linha, pos, None, None);
        } else {
            self.conjurar(quem, id, nivel, pos, voz);
        }
    }

    /// O disparo que o relógio dos efeitos marcou. O de tiro de alma já tocou.
    pub fn tiro_de(&mut self, quem: i32, id: u32, nivel: u32, pos: Vec3) {
        if self.magias.e_tiro(id) {
            return;
        }
        let (nivel, voz) = match self.do_mundo.lancadas.get(&quem) {
            Some(&(skill, n, v)) if skill == id => (n, v),
            _ => (nivel, None),
        };
        self.tiro(id, nivel, pos, voz);
    }

    /// Item arremessado (`addDrop` com `thrown`): `de` é o centro de quem largou e `ate` o chão.
    pub fn queda(&mut self, objeto: i32, item: i32, de: Vec3, ate: Vec3, duracao_s: f32) {
        let Some((animacao, som)) = self.quedas.item(item) else {
            return;
        };
        let som = som.map(str::to_owned);
        let (volume, raio) = DA_QUEDA;
        let voa = VOAM.contains(&animacao);
        if voa {
            self.tocar_em(SOM_DO_ARREMESSO, de, volume, raio);
        }
        let Some(som) = som else {
            return;
        };
        if voa && duracao_s > 0.0 {
            self.agendar(Dono::Item(objeto), duracao_s, som, ate, DA_QUEDA);
        } else {
            self.tocar_em(&som, ate, volume, raio);
        }
    }

    /// `doorInfo` (`mudou` falso: acerta calado) e `doorStatus`.
    pub fn porta(&mut self, id: i32, fechada: bool, dano: i32, mudou: bool) {
        let antes = self.do_mundo.portas.insert(id, (fechada, dano));
        let Some(porta) = self.portas.porta(id).cloned() else {
            return;
        };
        let estava_fechada = antes.is_none_or(|a| a.0);
        if !mudou {
            if estava_fechada != fechada {
                self.cancelar_agendados(Dono::Porta(id));
            }
            return;
        }
        let (volume, raio) = DA_PORTA;
        if antes.is_some_and(|a| dano > a.1) {
            let banco = if dano >= GRAUS_DE_DANO - 1 {
                &porta.sons.broken
            } else {
                &porta.sons.damage
            };
            if !banco.is_empty()
                && let Some(som) = &banco[self.sortear(banco.len())]
            {
                self.tocar_em(som, porta.pos, volume, raio);
            }
        }
        if estava_fechada == fechada {
            return;
        }
        self.cancelar_agendados(Dono::Porta(id));
        let (movendo, parada) = if fechada {
            (porta.sons.closing, porta.sons.closed)
        } else {
            (porta.sons.opening, porta.sons.opened)
        };
        if let Some(som) = movendo {
            self.tocar_em(&som, porta.pos, volume, raio);
        }
        if let Some(som) = parada {
            self.agendar(Dono::Porta(id), porta.movimento_s, som, porta.pos, DA_PORTA);
        }
    }

    fn agendar(
        &mut self,
        dono: Dono,
        daqui_s: f32,
        som: String,
        pos: Vec3,
        (volume, raio): (f32, f32),
    ) {
        self.do_mundo.agendados.push(Agendado {
            em: self.agora + f64::from(daqui_s),
            dono,
            som,
            pos,
            volume,
            raio,
        });
    }

    fn cancelar_agendados(&mut self, dono: Dono) {
        self.do_mundo.agendados.retain(|a| a.dono != dono);
    }

    pub(super) fn esquecer_do_mundo(&mut self, id: i32) {
        self.do_mundo.lancadas.remove(&id);
        self.cancelar_agendados(Dono::Item(id));
    }

    pub(super) fn vencidos_do_mundo(&mut self) {
        let agora = self.agora;
        while let Some(i) = self.do_mundo.agendados.iter().position(|a| a.em <= agora) {
            let a = self.do_mundo.agendados.remove(i);
            self.tocar_em(&a.som, a.pos, a.volume, a.raio);
        }
    }
}
