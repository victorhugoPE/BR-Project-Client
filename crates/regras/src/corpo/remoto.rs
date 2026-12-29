//! Correções dos outros seres (cliente anterior `EntityManager.move/validate/stopRemote/glideTo`):
//! só o erro grosso salta; o pequeno é absorvido pela velocidade.
use super::{Corpo, Piso, l2, planar};
use contratos::cena::{Gesto, Tipo};
use glam::{DVec2, DVec3};
use rede::mensagem::{Andar, Posicao};

pub const SNAP_M: f64 = 2.0;
const IGNORAR_M: f64 = 0.02;
const CORRIGIR_EM_S: f64 = 3.0;
const CORR_FRACAO: f64 = 0.5;
const DESLIZE_MIN_M: f64 = 0.2;
const DESLIZE_S: f64 = 0.2;

pub(crate) fn ponto(p: &Posicao) -> Option<DVec3> {
    Some(l2(p.x?, p.y?, p.z?))
}

impl Corpo {
    /// Põe o ser no ponto do servidor (x, z) e assenta no chão.
    pub(crate) fn saltar(&mut self, p: DVec3, piso: &Piso<'_>) {
        self.pos.x = p.x;
        self.pos.z = p.z;
        self.boia = 0.0;
        self.pos.y = if self.voando {
            p.y
        } else {
            piso.altura(p.x, p.z, p.y).unwrap_or(p.y)
        };
        self.chao_visto = None;
    }

    fn limitar_corr(&self, corr: f64) -> f64 {
        let limite = CORR_FRACAO * self.velocidade_base();
        corr.clamp(-limite, limite)
    }

    /// `MoveToLocation`: origem (onde o servidor diz que ele está) e destino.
    pub(crate) fn ordem_de_andar(&mut self, m: &Andar, piso: &Piso<'_>) {
        let alvo = l2(m.tx, m.ty, m.tz);
        self.server_z = Some(alvo.y);
        self.andar_para(alvo, self.tipo == Tipo::Npc, false);
        self.folga_parado = 0.0;
        let mut corr = 0.0;
        let mut dura = 0.0;
        if let (Some(x), Some(y), Some(z)) = (m.x, m.y, m.z) {
            let aqui = l2(x, y, z);
            if self.pos.distance(aqui) > SNAP_M {
                self.saltar(aqui, piso);
            }
            let perna = planar(aqui, alvo);
            let v = self.velocidade_base();
            if v > 0.0 && perna > 0.0 {
                dura = perna / v;
                corr = (planar(self.pos, alvo) - perna) / dura;
            }
        }
        self.corr = self.limitar_corr(corr);
        self.corr_resta = dura;
        if self.tipo == Tipo::Npc {
            self.acao = None;
        }
    }

    /// `ValidateLocation`: confere a posição, não é ordem; o rumo nunca se aplica.
    pub(crate) fn conferir(&mut self, p: DVec3, piso: &Piso<'_>) {
        if self.morto {
            return;
        }
        let falta = self.pos.distance(p);
        if falta <= IGNORAR_M {
            return;
        }
        // Parado no meio de um golpe: uma folga pequena não arrasta o monstro.
        if self.tipo == Tipo::Npc && !self.em_movimento() && falta < SNAP_M && self.acao.is_some() {
            return;
        }
        if let Some(alvo) = self.destino {
            if falta >= SNAP_M {
                self.server_z = Some(p.y);
                self.saltar(p, piso);
                self.corr_resta = 0.0;
                return;
            }
            let diferenca = planar(self.pos, alvo) - planar(p, alvo);
            self.corr = self.limitar_corr(diferenca / CORRIGIR_EM_S);
            self.corr_resta = CORRIGIR_EM_S;
            return;
        }
        if self.perseguindo.is_some() {
            return;
        }
        self.server_z = Some(p.y);
        if falta >= SNAP_M {
            self.saltar(p, piso);
            self.corr_resta = 0.0;
            return;
        }
        self.folga_parado = 0.0;
        self.andar_para(p, self.tipo == Tipo::Npc, false);
    }

    pub(crate) fn parar_remoto(&mut self, p: Option<DVec3>, piso: &Piso<'_>) {
        if let Some(p) = p
            && self.pos.distance(p) > SNAP_M
        {
            self.saltar(p, piso);
        }
        self.corr_resta = 0.0;
        self.parar_ordens();
        self.vel = DVec2::ZERO;
        self.folga_parado = 0.0;
        if matches!(self.gesto, Gesto::Andando | Gesto::Correndo) {
            self.gesto = Gesto::Parado;
        }
        if let Some(p) = p {
            self.deslizar(p, piso);
        }
    }

    /// Fecha um erro de 0,2 a 2 m sem correr nem virar, se não houver parede no meio.
    pub(crate) fn deslizar(&mut self, p: DVec3, piso: &Piso<'_>) {
        if self.tipo != Tipo::Npc {
            return;
        }
        self.deslize = None;
        let d = planar(self.pos, p);
        if self.morto || !(DESLIZE_MIN_M..=SNAP_M).contains(&d) {
            return;
        }
        let delta = DVec2::new(p.x - self.pos.x, p.z - self.pos.z);
        let aqui = DVec2::new(self.pos.x, self.pos.z);
        if !piso.tem_parede(aqui, aqui + delta, self.pos.y) {
            self.server_z = Some(p.y);
            self.deslize = Some((delta / DESLIZE_S, DESLIZE_S));
        }
    }
}

impl Corpo {
    pub(crate) fn ponto_de(p: &Posicao) -> Option<DVec3> {
        ponto(p)
    }
}
