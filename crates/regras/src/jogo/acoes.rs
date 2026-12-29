//! Ações do jogador que janelas, macros e teclas pedem (cliente anterior `actions.js`, `app/combat.js`,
//! `app/input.js`, `app/player-state.js`).
use super::Jogo;
use crate::corpo::{M, l2, para_l2, voo::Voo};
use crate::geodata::DESLOCAMENTO_Z;
use crate::toque::{ALCANCE_CLIQUE, raio_da_tela};
use glam::{DVec3, Vec2, Vec3};
use rede::Pedido;
use rede::mensagem::Voo as VooMsg;

/// Alcance do alvo de uma habilidade, do `skillgrp` que a página lê.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TipoAlvo {
    Si,
    Um,
    Chao,
    Outro,
}

/// Aviso das regras para o jogador (a página mostra no chat, como o cliente anterior).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Aviso {
    NenhumAlvoPorPerto,
    NenhumOutroAlvoPorPerto,
    SemMascote,
}

impl Aviso {
    #[must_use]
    pub fn texto(self) -> &'static str {
        match self {
            Self::NenhumAlvoPorPerto => "Nenhum alvo por perto.",
            Self::NenhumOutroAlvoPorPerto => "Nenhum outro alvo por perto.",
            Self::SemMascote => "Você não tem um animal de estimação ou servitor invocado.",
        }
    }
}

/// O que o cursor mostra sobre o ponto.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cursor {
    Nenhum,
    Atacar,
    Interagir,
    Pegar,
}

impl Jogo {
    /// Ataca o alvo; contra jogador é o ataque forçado (mesma operação do cliente).
    pub fn atacar_alvo(&mut self) -> bool {
        let vivo = |id: &i32| self.seres.ver(*id).is_some_and(|c| !c.morto);
        let Some(id) = self.alvo.filter(vivo) else {
            return false;
        };
        self.saidas.push(Pedido::Attack { id });
        true
    }

    /// Passa ao alvo do meu alvo.
    pub fn assistir(&mut self) -> bool {
        let Some(t) = self.alvo else { return false };
        let Some(&dele) = self.estados.alvos_dos_outros.get(&t) else {
            return false;
        };
        if Some(dele) == self.eu.id || dele == t || self.seres.ver(dele).is_none() {
            return false;
        }
        self.clicar(dele);
        true
    }

    /// Ação de macro ou atalho (`actionname`); `false`: não é do mundo, a página trata.
    pub fn executar_acao(&mut self, action_id: i32) -> bool {
        match action_id {
            0 => self.levantar_ou_sentar(),
            2 => {
                self.atacar_alvo();
            }
            4 => self.proximo_alvo(),
            5 => self.pegar_o_mais_perto(),
            6 => {
                self.assistir();
            }
            18 => self.mascote_pega(),
            _ => return false,
        }
        true
    }

    /// Clique numa habilidade. De chão: espera o próximo toque (repetir desiste).
    pub fn usar_habilidade(
        &mut self,
        skill_id: i32,
        tipo: TipoAlvo,
        benefica: bool,
        ctrl: bool,
        shift: bool,
    ) -> bool {
        if !self.armas.permite(skill_id) || self.meu_corpo().is_none_or(|c| c.morto || c.sentado) {
            return false;
        }
        if tipo == TipoAlvo::Chao {
            self.mirando = (self.mirando != Some(skill_id)).then_some(skill_id);
            return true;
        }
        let mut target_id = self.alvo.filter(|_| tipo != TipoAlvo::Si);
        if target_id.is_none() && tipo == TipoAlvo::Um && benefica {
            target_id = self.eu.id;
        }
        self.saidas.push(Pedido::UseSkill {
            skill_id,
            target_id,
            ctrl,
            shift,
        });
        true
    }

    /// Habilidade de chão esperando o ponto.
    #[must_use]
    pub fn mirando(&self) -> Option<i32> {
        self.mirando
    }

    /// Toque enquanto se mira: o ponto do mundo vai ao servidor. `false`: não estava mirando.
    pub(super) fn soltar_no_chao(&mut self, ponto: Option<Vec3>) -> bool {
        let Some(skill_id) = self.mirando else {
            return false;
        };
        if let Some(p) = ponto {
            let [x, y, z] = para_l2(p.as_dvec3());
            let (ctrl, shift) = (self.controles.ctrl, self.controles.shift);
            self.saidas.push(Pedido::SkillUseGround {
                skill_id,
                x,
                y,
                z,
                ctrl,
                shift,
            });
            self.mirando = None;
        }
        true
    }

    /// O cursor sobre `(x, y)` do quadro, como o jogador o vê no cliente anterior: NPC ou monstro é
    /// "interagir" (lá o teste de tipo `monster` nunca casa), outro jogador é "atacar". O ponteiro
    /// parado não respeita parede nem porta.
    #[must_use]
    pub fn cursor(&self, x: f32, y: f32) -> Cursor {
        if self.meu_corpo().is_none() {
            return Cursor::Nenhum;
        }
        let camera = self.camera.camera();
        let dir = raio_da_tela(&camera, self.controles.tela, Vec2::new(x, y));
        if let Some((_, id)) = self.ser_no_raio(camera.olho, dir, ALCANCE_CLIQUE, false, true) {
            // Monstro é ataque; NPC de conversa, balão; outro jogador fica com a seta.
            return if self.atacavel(id) {
                Cursor::Atacar
            } else if self.e_personagem(id) {
                Cursor::Nenhum
            } else {
                Cursor::Interagir
            };
        }
        match self.item_no_raio(camera.olho, dir, ALCANCE_CLIQUE) {
            Some(_) => Cursor::Pegar,
            None => Cursor::Nenhum,
        }
    }

    /// O ser sob `(x, y)` do quadro, para o destaque do PC (cliente anterior `actor-highlight.js`): o mesmo
    /// que o cursor acha.
    #[must_use]
    pub fn ser_sob(&self, x: f32, y: f32) -> Option<i32> {
        self.meu_corpo()?;
        let camera = self.camera.camera();
        let dir = raio_da_tela(&camera, self.controles.tela, Vec2::new(x, y));
        self.ser_no_raio(camera.olho, dir, ALCANCE_CLIQUE, false, true)
            .map(|(_, id)| id)
    }

    /// `flyTo`: investida, empurrão ou lançamento até o ponto do servidor.
    pub(super) fn voar(&mut self, v: &VooMsg, agora: f64) {
        // 2: DUMMY, não move.
        if !self.voo_do_fly_to || v.fly_type == 2 {
            return;
        }
        if Some(v.id) == self.eu.id {
            self.esquecer_ordens();
            self.camera.invalidar();
        }
        // O Z do meu no servidor é o chão mais 16 (como em `colocar_no_servidor`).
        let meu = Some(v.id) == self.eu.id && self.meu_corpo().is_some_and(|c| !c.voando);
        let descer = DVec3::Y * if meu { DESLOCAMENTO_Z * M } else { 0.0 };
        let (de, ate) = (l2(v.x, v.y, v.z) - descer, l2(v.tx, v.ty, v.tz) - descer);
        let voo = Voo::novo(de, ate, v.fly_type, agora);
        if let Some(c) = self.seres.mudar(v.id)
            && !c.morto
        {
            c.ordem_em = agora;
            c.lancar(voo);
        }
    }
}
