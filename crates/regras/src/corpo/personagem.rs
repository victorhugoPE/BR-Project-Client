//! O jogador e os outros jogadores (cliente anterior `Character.update`, caminho com servidor:
//! sem colisão local, o servidor manda).
use super::npc::FOLGA_PARADO_S;
use super::{Corpo, DEGRAU_QUEDA, GRAVIDADE, Piso, planar};
use contratos::cena::Gesto;
use glam::{DVec2, DVec3};

/// Quem sai do lugar dá os primeiros passos andando (12 quadros a 30 por segundo) e só então corre.
const ARRANCADA_S: f64 = 0.4;
/// Desligado: o roteador de altura do cliente anterior não dá a normal do chão, então lá o corpo não inclina.
const INCLINACAO_NO_DECLIVE_LIGADA: bool = false;
const AMOSTRA_M: f64 = 0.2;
const DECLIVE_MAXIMO: f64 = 0.6;
const INCLINA_POR_S: f64 = 8.0;
const ENDIREITA_POR_S: f64 = 6.0;
const PARADO_ABAIXO_DE: f64 = 0.04;
const CHEGOU_M: f64 = 1e-3;
/// Quanto dos pés fica debaixo d'água ao nadar, em meias alturas: o corpo vai deitado.
const IMERSO: f64 = 1.2;
const BOIA_POR_S: f64 = 4.0;

impl Corpo {
    /// `GetCurSpeed`: nos primeiros 0,4 s de corrida a velocidade é a de andar.
    fn arrancando(&self) -> bool {
        self.correndo && self.andando_ha < ARRANCADA_S
    }

    fn velocidade_do_passo(&self) -> f64 {
        let cheia = self.velocidade();
        if self.arrancando() {
            cheia.min(self.velocidade_de_andar())
        } else {
            cheia
        }
    }

    /// Velocidade pedida neste passo e se há ordem em andamento.
    fn pedida(&mut self, dt: f64, peao: Option<(DVec3, bool)>, piso: &Piso<'_>) -> (DVec2, bool) {
        let nada = (DVec2::ZERO, false);
        if self.perseguindo.is_some() {
            let Some((alvo, false)) = peao else {
                self.parar_ordens();
                return nada;
            };
            let d = planar(self.pos, alvo);
            let parada = if self.aproximacao > 0.0 {
                self.aproximacao
            } else {
                0.4
            };
            let dir = DVec2::new(alvo.x - self.pos.x, alvo.z - self.pos.z) / d.max(1e-9);
            self.giro_desejado = Some(dir.x.atan2(dir.y));
            // A conta nunca cai no ponto exato: sem a folga ele corre no lugar para sempre.
            if d - parada <= CHEGOU_M {
                return nada;
            }
            let passo = (self.velocidade_do_passo() * dt).min(d - parada);
            return (dir * (passo / dt), true);
        }
        let Some(alvo) = self.destino else {
            return nada;
        };
        let d = planar(self.pos, alvo);
        let v = self.velocidade_do_passo();
        if d <= v * dt {
            let chao = self.chao_em(piso, alvo.x, alvo.z);
            let y = if self.voando {
                alvo.y
            } else {
                chao.unwrap_or(self.pos.y)
            };
            self.pos = DVec3::new(alvo.x, y, alvo.z);
            self.destino = None;
            return nada;
        }
        let vel = DVec2::new(alvo.x - self.pos.x, alvo.z - self.pos.z) / d * v;
        (vel, true)
    }

    pub(super) fn passo_personagem(
        &mut self,
        dt: f64,
        agora: f64,
        peao: Option<(DVec3, bool)>,
        piso: &Piso<'_>,
    ) {
        let (pedida, andando) = self.pedida(dt, peao, piso);
        self.corr_resta = (self.corr_resta - dt).max(0.0);

        // No original a velocidade é cheia no primeiro quadro e a parada é seca no ponto.
        self.vel = pedida;
        if andando {
            self.andando_ha += dt;
            self.folga_parado = FOLGA_PARADO_S;
        } else {
            self.folga_parado = (self.folga_parado - dt).max(0.0);
            if self.folga_parado == 0.0 {
                self.andando_ha = 0.0;
            }
        }
        let efetiva = self.vel.length();
        let anda_mesmo = efetiva > PARADO_ABAIXO_DE;

        self.nadando = piso.fundo_na_agua(self.pos) >= crate::agua::FUNDO_DE_NADAR_M;
        if anda_mesmo || self.caindo {
            let x = self.pos.x + self.vel.x * dt;
            let z = self.pos.z + self.vel.y * dt;
            let chao = self.chao_em(piso, x, z).unwrap_or(self.pos.y);
            self.pos.x = x;
            self.pos.z = z;
            if self.voando {
                // Sobe ou desce na proporção do caminho que falta.
                if let Some(d) = self.destino {
                    let falta = (d.x - x).hypot(d.z - z);
                    let andou = efetiva * dt;
                    self.pos.y += (d.y - self.pos.y) * (andou / (falta + andou).max(1e-9));
                }
            } else if chao - self.pos.y < -DEGRAU_QUEDA || self.caindo {
                self.caindo = true;
                self.vel_vertical -= GRAVIDADE * dt;
                self.pos.y += self.vel_vertical * dt;
                if self.pos.y <= chao {
                    self.pos.y = chao;
                    self.vel_vertical = 0.0;
                    self.caindo = false;
                }
            } else {
                self.pos.y = chao;
            }
            if INCLINACAO_NO_DECLIVE_LIGADA {
                self.inclinar_no_declive(dt, piso);
            }
            if efetiva > 0.0 {
                self.girar_para(self.vel.x.atan2(self.vel.y), dt);
            }
            let conjurando = self.acao.is_some_and(|a| a.gesto == Gesto::Conjurando);
            if !conjurando && andando && anda_mesmo {
                // A locomoção substitui o golpe.
                self.acao = None;
                self.gesto_andando(self.correndo && !self.arrancando(), efetiva, agora);
            } else {
                self.gesto_parado(agora);
            }
        } else {
            let k = (ENDIREITA_POR_S * dt).min(1.0);
            self.inclinacao.0 -= self.inclinacao.0 * k;
            self.inclinacao.1 -= self.inclinacao.1 * k;
            // Entre um trecho e o seguinte do servidor o passo não se interrompe.
            let emendando = self.folga_parado > 0.0
                && self.acao.is_none()
                && matches!(self.gesto, Gesto::Andando | Gesto::Correndo);
            if !emendando {
                self.gesto_parado(agora);
            }
        }

        self.boiar(dt, piso);

        if self.perseguindo.is_none()
            && self.encarando.is_some()
            && let Some((alvo, morto)) = peao
        {
            if morto {
                self.encarando = None;
            } else if alvo.x != self.pos.x || alvo.z != self.pos.z {
                self.giro_desejado = Some((alvo.x - self.pos.x).atan2(alvo.z - self.pos.z));
            }
        }
        if !anda_mesmo && let Some(g) = self.giro_desejado {
            self.girar_para(g, dt);
        }
    }
}

impl Corpo {
    fn boiar(&mut self, dt: f64, piso: &Piso<'_>) {
        let alvo = if self.nadando && !self.voando {
            (piso.fundo_na_agua(self.pos) - self.meia_altura * IMERSO * super::M).max(0.0)
        } else {
            0.0
        };
        self.boia += (alvo - self.boia) * (BOIA_POR_S * dt).min(1.0);
    }

    /// `FindSlopeRotation`: o corpo acompanha o declive de leve.
    pub(super) fn inclinar_no_declive(&mut self, dt: f64, piso: &Piso<'_>) {
        let (p, y) = (self.pos, self.pos.y);
        let h = |x: f64, z: f64| piso.altura(x, z, y).unwrap_or(y);
        let alvo = if self.voando || self.nadando {
            (0.0, 0.0)
        } else {
            let normal = DVec3::new(
                -(h(p.x + AMOSTRA_M, p.z) - h(p.x - AMOSTRA_M, p.z)) / (2.0 * AMOSTRA_M),
                1.0,
                -(h(p.x, p.z + AMOSTRA_M) - h(p.x, p.z - AMOSTRA_M)) / (2.0 * AMOSTRA_M),
            )
            .normalize();
            let (fx, fz) = self.giro.sin_cos();
            let seno = |v: f64| v.clamp(-DECLIVE_MAXIMO, DECLIVE_MAXIMO).asin();
            (
                -seno(fx * normal.x + fz * normal.z),
                seno(fz * normal.x - fx * normal.z),
            )
        };
        let k = (INCLINA_POR_S * dt).min(1.0);
        self.inclinacao.0 += (alvo.0 - self.inclinacao.0) * k;
        self.inclinacao.1 += (alvo.1 - self.inclinacao.1) * k;
    }
}
