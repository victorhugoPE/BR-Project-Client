//! Tremor da câmera (cliente anterior `camera.js` `shake`, `world-fx.js` `earthquake`).
use glam::Vec3;

const PERTO_L2: f64 = 1500.0;
const LONGE_L2: f64 = 9000.0;
const MAXIMO_M: f64 = 0.35;
const MAXIMO_S: f64 = 30.0;

#[derive(Debug, Clone, Copy, Default)]
pub struct Tremor {
    forca: f64,
    duracao: f64,
    resta: f64,
    deslocamento: Vec3,
}

impl Tremor {
    /// `earthquake`: `distancia` (L2) até o epicentro; no celular metade da força.
    pub fn terremoto(&mut self, intensidade: i32, segundos: i32, distancia: f64, celular: bool) {
        let perto = ((LONGE_L2 - distancia) / (LONGE_L2 - PERTO_L2)).clamp(0.0, 1.0);
        let forca = (f64::from(intensidade) / 40.0).clamp(0.0, 1.0)
            * perto
            * MAXIMO_M
            * if celular { 0.5 } else { 1.0 };
        self.sacudir(forca, f64::from(segundos).min(MAXIMO_S));
    }

    pub fn sacudir(&mut self, forca: f64, segundos: f64) {
        if forca <= 0.0 || segundos <= 0.0 {
            return;
        }
        self.forca = self.forca.max(forca);
        self.duracao = self.duracao.max(segundos);
        self.resta = self.duracao;
    }

    pub fn parar(&mut self) {
        *self = Self::default();
    }

    pub fn passo(&mut self, dt: f64) {
        if self.resta <= 0.0 {
            return;
        }
        self.resta -= dt;
        if self.resta <= 0.0 {
            self.parar();
            return;
        }
        let f = self.resta / self.duracao;
        let freq = (self.duracao - self.resta) * 35.0;
        let amp = self.forca * f * f;
        self.deslocamento = Vec3::new(
            ((freq * 1.3).sin() * amp * 0.4) as f32,
            ((freq * 1.7).cos() * amp) as f32,
            ((freq * 1.1).sin() * amp * 0.4) as f32,
        );
    }

    pub fn deslocamento(&self) -> Vec3 {
        self.deslocamento
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn treme_perto_e_para_no_fim() {
        let mut t = Tremor::default();
        t.terremoto(40, 2, 0.0, false);
        t.passo(0.1);
        assert!(t.deslocamento().length() > 0.01 && t.deslocamento().length() < 0.5);
        t.passo(5.0);
        assert_eq!(t.deslocamento(), Vec3::ZERO);
        t.terremoto(40, 2, 9500.0, false);
        t.passo(0.1);
        assert_eq!(t.deslocamento(), Vec3::ZERO);
    }
}
