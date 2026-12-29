//! A neblina do mundo sobre a fumaça (`fogSmokeMaterial` do cliente anterior): a mesma conta da neblina por
//! vértice do mundo (`fog-atmos.js`), feita aqui por partícula.
use glam::Vec3;

/// Os números de `mundo::ambiente::neblina::Neblina` que a conta usa.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Neblina {
    /// Linear.
    pub cor: [f32; 3],
    pub densidade: f32,
    pub queda: f32,
    pub base_y: f32,
    pub opacidade_max: f32,
    /// Metros sem neblina perto da câmera.
    pub limpo: f32,
    /// Onde o mundo some de vez (m).
    pub borda: [f32; 2],
}

fn suave(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a).max(1e-6)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

impl Neblina {
    /// Quanto da neblina cobre `p` visto de `olho`, 0 a 1.
    #[must_use]
    pub fn quantidade(&self, olho: Vec3, p: Vec3) -> f32 {
        let raio = p - olho;
        let dist = raio.length().max(1e-4);
        let k = raio.y / dist * self.queda;
        let mut od = self.densidade * (-(olho.y - self.base_y) * self.queda).exp() * dist;
        if (k * dist).abs() > 1e-3 {
            od *= (1.0 - (-k * dist).exp()) / (k * dist);
        }
        od *= (dist - self.limpo).max(0.0) / dist;
        let f = (1.0 - (-od.max(0.0)).exp()).min(self.opacidade_max);
        f.max(suave(self.borda[0], self.borda[1], dist))
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn nada_perto_e_cheia_na_borda() {
        let n = Neblina {
            cor: [0.5; 3],
            densidade: 0.005,
            queda: 0.006,
            base_y: 0.0,
            opacidade_max: 0.97,
            limpo: 55.0,
            borda: [500.0, 600.0],
        };
        assert_eq!(n.quantidade(Vec3::ZERO, Vec3::X * 10.0), 0.0);
        let meio = n.quantidade(Vec3::ZERO, Vec3::X * 200.0);
        assert!(meio > 0.3 && meio < 0.8, "{meio}");
        assert_eq!(n.quantidade(Vec3::ZERO, Vec3::X * 700.0), 1.0);
    }
}
