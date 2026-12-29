//! Voos que o servidor ordena (`flyTo`: investida, empurrão, lançamento). O cliente anterior não trata o
//! `flyTo` (só o `validate` seguinte põe no lugar): velocidades e arco são autorais.
use super::{Corpo, M, Piso, Tipo};
use contratos::cena::Gesto;
use glam::DVec3;

/// Unidades L2 por segundo.
const INVESTIDA: f64 = 1200.0;
const EMPURRAO: f64 = 700.0;
const MINIMO_S: f64 = 0.15;
const MAXIMO_S: f64 = 1.0;
/// Altura do arco do lançamento para cima.
const ARCO_L2: f64 = 100.0;
const LANCAR_PARA_CIMA: i32 = 0;
const INVESTIR: i32 = 3;

#[derive(Debug, Clone, Copy)]
pub(crate) struct Voo {
    de: DVec3,
    ate: DVec3,
    tipo: i32,
    comeco: f64,
    duracao: f64,
}

impl Voo {
    pub fn novo(de: DVec3, ate: DVec3, tipo: i32, agora: f64) -> Self {
        let v = if tipo == INVESTIR {
            INVESTIDA
        } else {
            EMPURRAO
        };
        Self {
            de,
            ate,
            tipo,
            comeco: agora,
            duracao: (de.distance(ate) / M / v).clamp(MINIMO_S, MAXIMO_S),
        }
    }
}

impl Corpo {
    pub(crate) fn lancar(&mut self, v: Voo) {
        self.parar_ordens();
        self.acao = None;
        self.deslize = None;
        self.zerar_correcao();
        self.vel = glam::DVec2::ZERO;
        self.pos = v.de;
        // Investida olha para onde vai; empurrado olha para quem empurrou.
        let d = if v.tipo == INVESTIR {
            v.ate - v.de
        } else {
            v.de - v.ate
        };
        if d.x != 0.0 || d.z != 0.0 {
            self.giro = d.x.atan2(d.z);
        }
        self.voo = Some(v);
    }

    /// Um passo do voo ordenado; `false` se não há voo.
    pub(super) fn passo_de_voo(&mut self, agora: f64, piso: &Piso<'_>) -> bool {
        let Some(v) = self.voo else { return false };
        let u = ((agora - v.comeco) / v.duracao).clamp(0.0, 1.0);
        self.pos = v.de.lerp(v.ate, u);
        if v.tipo == LANCAR_PARA_CIMA {
            self.pos.y += ARCO_L2 * M * 4.0 * u * (1.0 - u);
        }
        let gesto = if v.tipo == INVESTIR {
            Gesto::Correndo
        } else {
            Gesto::ParadoEmCombate
        };
        self.mostrar(gesto, 1.0, agora);
        if u >= 1.0 {
            self.pousar(piso);
        }
        true
    }

    /// Acaba o voo no chão do destino, que é onde o servidor já tem o corpo (também quem morreu
    /// no meio do caminho).
    pub(super) fn pousar(&mut self, piso: &Piso<'_>) {
        let Some(v) = self.voo.take() else { return };
        self.pos = v.ate;
        if !self.voando
            && let Some(y) = piso.altura(v.ate.x, v.ate.z, v.ate.y)
        {
            self.pos.y = y;
        }
        // O meu não guarda altura do servidor.
        self.server_z = (self.tipo != Tipo::Eu).then_some(v.ate.y);
        self.chao_visto = None;
    }
}
