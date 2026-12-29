//! Os efeitos do plano do cliente original (`skillvfx-native.js`).
use crate::cena::Cena;
use crate::efeito::Lugar;
use crate::magias::{Fase, giro_do_ator, giro_do_par};
use crate::motor::Motor;
use crate::plano;
use crate::voo::Voo;
use glam::{Quat, Vec3};
use serde_json::Value;

const CAUDA_DA_CONJURACAO_S: f32 = 1.0;
const RAIO_LARGO_M: f32 = 0.11;

impl Motor {
    pub(crate) fn atirar_nativo(
        &mut self,
        cena: &dyn Cena,
        ef: &Value,
        quem: i32,
        alvo: i32,
        numero: u32,
    ) -> bool {
        let pos = plano::colocacao(ef, false);
        let (de, para) = if pos.dreno.is_some() {
            (alvo, quem)
        } else {
            (quem, alvo)
        };
        let (Some(a), Some(b)) = (cena.corpo(de), cena.corpo(para)) else {
            return false;
        };
        let nome = ef["cls"].as_str().unwrap_or("");
        let Some(classe) = self.tabelas.classe(nome) else {
            return false;
        };
        let (vel, acel) = match pos.dreno {
            Some((v, a)) => (Some(v), Some(a)),
            None => (classe.velocidade, classe.aceleracao),
        };
        let origem = a.centro()
            + Vec3::Y
                * if pos.dreno.is_some() {
                    0.0
                } else {
                    a.altura / 3.0
                };
        let voo = Voo::novo(origem, para, b.centro(), vel, acel, 0.0);
        let Some(mut e) = self.montar(nome, Lugar::Voo(voo), 1.0) else {
            return false;
        };
        e.lancamento = Some(numero);
        e.dono = Some(quem);
        (e.pos, e.giro) = (voo.atual, voo.giro);
        self.por(e);
        true
    }

    /// Um efeito do plano nativo (`_playNative`).
    pub(crate) fn nativo(&mut self, cena: &dyn Cena, ef: &Value, quem: i32, alvo: i32, fase: Fase) {
        let p = plano::colocacao(ef, matches!(fase, Fase::Explosao { .. }));
        let (ator, outro) = if p.no_alvo {
            (alvo, quem)
        } else {
            (quem, alvo)
        };
        let Some(c) = cena.corpo(ator) else { return };
        let (tiro, morto) = match fase {
            Fase::Inicio { tiro, morto } => (tiro, morto),
            _ => (0.0, false),
        };
        if morto {
            return;
        }
        let nome = ef["cls"].as_str().unwrap_or("").to_owned();
        let mut escala = p.tamanho;
        if tiro > 0.0 && p.cima != 0.0 && c.raio > RAIO_LARGO_M {
            escala *= c.raio / 0.09;
        }
        let vida = p.vida.or(match fase {
            Fase::Inicio { .. } if tiro > 0.0 => Some(tiro + CAUDA_DA_CONJURACAO_S),
            Fase::Canal { vida } => Some(vida),
            _ => None,
        });
        let mut pos = c.centro() + Vec3::Y * (p.cima * c.altura);
        if p.frente != 0.0 {
            pos += Vec3::new(c.giro.sin(), 0.0, c.giro.cos()) * (p.frente * c.raio);
        }
        let mut giro = match fase {
            Fase::Explosao { giro } => giro,
            _ if p.atras != 0.0 => giro_do_par(cena, outro, ator),
            _ if p.frente != 0.0 => giro_do_ator(&c),
            _ => Quat::IDENTITY,
        };
        if p.atras != 0.0 {
            pos -= giro * Vec3::X * (p.atras * c.raio);
            if let Fase::Explosao { giro: g } = fase {
                giro = g;
            }
        }
        let lugar = if let Some(osso) = ef["bone"].as_str() {
            Lugar::Osso {
                ator,
                nome: osso.to_owned(),
                giro: 0.0,
            }
        } else if p.segue {
            Lugar::Ponto {
                ator,
                cima: p.cima,
                frente: p.frente,
            }
        } else {
            Lugar::Fixo
        };
        let Some(mut e) = self.montar(&nome, lugar, escala) else {
            return;
        };
        e.ajustar(escala, vida);
        (e.pos, e.giro, e.dono) = (pos, giro, Some(ator));
        match fase {
            Fase::Inicio { tiro, .. } => {
                e.conjurador = Some(quem);
                if p.ate_o_tiro {
                    e.vida_max = tiro;
                }
            }
            Fase::Canal { .. } => e.conjurador = Some(quem),
            _ => {}
        }
        if e.colocar(cena, 0.0) {
            self.por(e);
        }
    }
}
