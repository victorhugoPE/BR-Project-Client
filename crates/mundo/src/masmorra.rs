//! As luzes de uma masmorra: a tocha que anda com o jogador e os braseiros que tremulam.
use crate::ambiente::linear;
use crate::globais::Globais;
use crate::mundo::{Mundo, Nivel};
use glam::Vec3;
use placa::Camera;

/// 2,2 alturas de um personagem de 1,75 m.
const ALTURA_DA_TOCHA: f32 = 3.85;
/// `MOBILE_FIRE_LIGHTS` do cliente anterior.
const FOGOS_NO_CELULAR: usize = 4;
const FOGOS_NO_COMPUTADOR: usize = 16;

impl Mundo {
    pub(crate) fn luzes_da_masmorra(&self, camera: &Camera, g: &mut Globais) {
        let foco = self.foco.unwrap_or(camera.olho);
        g.lampada_pos[0] = (foco + Vec3::Y * ALTURA_DA_TOCHA).extend(60.0).to_array();
        g.lampada_cor[0] = (linear(0x00ff_b070) * 3.2).extend(1.3).to_array();
        let fogo = linear(0x00ff_9540) * 16.0;
        let quantos = match self.nivel {
            Nivel::Celular => FOGOS_NO_CELULAR,
            Nivel::Computador => FOGOS_NO_COMPUTADOR,
        };
        // Os mais próximos primeiro, sem alocar.
        let mut perto = [(f32::INFINITY, Vec3::ZERO, 0usize); FOGOS_NO_COMPUTADOR];
        for (i, &p) in self.mapas.values().flat_map(|m| &m.fogos).enumerate() {
            let d = p.distance_squared(foco);
            let mut j = perto.len();
            while j > 0 && perto[j - 1].0 > d {
                j -= 1;
            }
            if j < perto.len() {
                let fim = perto.len() - 1;
                perto.copy_within(j..fim, j + 1);
                perto[j] = (d, p, i);
            }
        }
        for (vaga, &(d, p, i)) in perto.iter().take(quantos).enumerate() {
            if !d.is_finite() {
                break;
            }
            // O cliente anterior sorteia a fase de cada braseiro; aqui ela sai do índice.
            let fase = i as f32 * 2.4;
            let t = self.relogio_do_cenario.unwrap_or(camera.tempo);
            let tremor = 0.88 + 0.16 * (t * 11.0 + fase).sin() * (t * 5.3 + fase * 2.0).sin();
            g.lampada_pos[vaga + 1] = p.extend(40.0).to_array();
            g.lampada_cor[vaga + 1] = (fogo * tremor).extend(1.5).to_array();
        }
    }
}
