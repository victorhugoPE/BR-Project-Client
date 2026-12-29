//! NPC (cliente anterior `NpcEntity.update`): passo direto, folga de 0,1 s antes de ficar parado.
use super::{Corpo, Piso, planar};
use contratos::cena::Gesto;
use glam::DVec3;

pub(super) const FOLGA_PARADO_S: f64 = 0.1;

impl Corpo {
    fn assentar(&mut self, piso: &Piso<'_>) {
        if let Some(y) = self.chao_em(piso, self.pos.x, self.pos.z) {
            self.pos.y = y;
        }
    }

    /// Golpe ou magia tocando: o movimento não corta.
    fn ocupado_ou(&mut self, agora: f64, senao: impl FnOnce(&mut Self)) {
        match self.acao {
            Some(a) => self.mostrar(a.gesto, a.ritmo, agora),
            None => senao(self),
        }
    }

    /// Avança até `alvo` sem passar de `alcance`; devolve a distância andada.
    fn avancar(&mut self, alvo: DVec3, alcance: f64, dt: f64, piso: &Piso<'_>) -> f64 {
        let d = planar(self.pos, alvo);
        let passo = (self.velocidade() * dt).min(alcance);
        if passo > 0.0 && d > 0.0 {
            let (dx, dz) = (alvo.x - self.pos.x, alvo.z - self.pos.z);
            self.pos.x += dx / d * passo;
            self.pos.z += dz / d * passo;
            self.assentar(piso);
            self.girar_para(dx.atan2(dz), dt);
        }
        passo
    }

    fn animar_passo(&mut self, passo: f64, agora: f64) {
        self.ocupado_ou(agora, |e| {
            if passo > 1e-4 {
                let v = e.velocidade();
                e.gesto_andando(e.correndo, v, agora);
            } else {
                e.gesto_parado(agora);
            }
        });
    }

    pub(super) fn passo_npc(
        &mut self,
        dt: f64,
        agora: f64,
        peao: Option<(DVec3, bool)>,
        piso: &Piso<'_>,
    ) {
        self.corr_resta = (self.corr_resta - dt).max(0.0);
        if let Some((v, resta)) = self.deslize {
            if self.em_movimento() {
                self.deslize = None;
            } else {
                let h = dt.min(resta);
                self.pos.x += v.x * h;
                self.pos.z += v.y * h;
                self.assentar(piso);
                self.deslize = (resta - h > 1e-9).then_some((v, resta - h));
            }
        }

        if self.perseguindo.is_some() {
            let Some((alvo, false)) = peao else {
                self.parar_ordens();
                self.gesto_parado(agora);
                return;
            };
            let d = planar(self.pos, alvo);
            let parada = if self.aproximacao > 0.0 {
                self.aproximacao
            } else {
                0.4
            };
            if d <= parada {
                // No alcance: a perseguição fica armada e o NPC só se vira.
                self.destino = None;
                if d > 0.001 {
                    let g = (alvo.x - self.pos.x).atan2(alvo.z - self.pos.z);
                    self.giro_desejado = Some(g);
                    self.girar_para(g, dt);
                }
                self.ocupado_ou(agora, |e| e.gesto_parado(agora));
                return;
            }
            let passo = self.avancar(alvo, d - parada, dt, piso);
            self.animar_passo(passo, agora);
            return;
        }

        let Some(alvo) = self.destino else {
            if let Some(g) = self.giro_desejado {
                self.girar_para(g, dt);
            }
            let andava = matches!(self.gesto, Gesto::Andando | Gesto::Correndo);
            if self.folga_parado > 0.0 {
                self.folga_parado -= dt;
                if self.folga_parado > 0.0 && andava && self.acao.is_none() {
                    return;
                }
            }
            self.gesto_parado(agora);
            return;
        };

        let d = planar(self.pos, alvo);
        if d <= self.velocidade() * dt {
            self.pos.x = alvo.x;
            self.pos.z = alvo.z;
            self.assentar(piso);
            self.destino = None;
            self.folga_parado = FOLGA_PARADO_S;
            return;
        }
        let passo = self.avancar(alvo, d, dt, piso);
        self.animar_passo(passo, agora);
    }
}
