//! Corte do que está fora da tela, por caixa.
use glam::{Mat4, Vec3, Vec4};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Caixa {
    pub min: Vec3,
    pub max: Vec3,
}

impl Caixa {
    pub const VAZIA: Self = Self {
        min: Vec3::INFINITY,
        max: Vec3::NEG_INFINITY,
    };

    pub fn crescer(&mut self, p: Vec3) {
        self.min = self.min.min(p);
        self.max = self.max.max(p);
    }

    pub fn juntar(&mut self, o: &Self) {
        self.min = self.min.min(o.min);
        self.max = self.max.max(o.max);
    }

    /// A caixa que contém esta depois de `m`.
    #[must_use]
    pub fn levada(&self, m: &Mat4) -> Self {
        let mut c = Self::VAZIA;
        for i in 0..8 {
            let canto = [self.min, self.max];
            c.crescer(m.transform_point3(Vec3::new(
                canto[i & 1].x,
                canto[i >> 1 & 1].y,
                canto[i >> 2 & 1].z,
            )));
        }
        c
    }

    #[must_use]
    pub fn centro(&self) -> Vec3 {
        (self.min + self.max) * 0.5
    }

    #[must_use]
    pub fn distancia(&self, p: Vec3) -> f32 {
        p.clamp(self.min, self.max).distance(p)
    }

    /// Distância em que o raio entra na caixa, se entra antes de `alcance`.
    #[must_use]
    pub fn raio(&self, de: Vec3, dir: Vec3, alcance: f32) -> Option<f32> {
        let inv = dir.recip();
        let a = (self.min - de) * inv;
        let b = (self.max - de) * inv;
        let entra = a.min(b).max_element().max(0.0);
        let sai = a.max(b).min_element().min(alcance);
        (entra <= sai).then_some(entra)
    }
}

/// Os planos do que a câmera vê (sem o plano de longe: ela vai até o infinito).
#[derive(Debug, Clone, Copy)]
pub struct Visao([Vec4; 5]);

impl Visao {
    #[must_use]
    pub fn de(vista_projecao: Mat4) -> Self {
        let m = vista_projecao.transpose();
        let (x, y, z, w) = (m.x_axis, m.y_axis, m.z_axis, m.w_axis);
        // Z invertido: o plano de perto é z <= w.
        Self([w + x, w - x, w + y, w - y, w - z])
    }

    #[must_use]
    pub fn ve(&self, c: &Caixa) -> bool {
        self.0.iter().all(|p| {
            let canto = Vec3::new(
                if p.x > 0.0 { c.max.x } else { c.min.x },
                if p.y > 0.0 { c.max.y } else { c.min.y },
                if p.z > 0.0 { c.max.z } else { c.min.z },
            );
            p.truncate().dot(canto) + p.w >= 0.0
        })
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use placa::Camera;

    fn cubo(c: Vec3) -> Caixa {
        Caixa {
            min: c - Vec3::ONE,
            max: c + Vec3::ONE,
        }
    }

    #[test]
    fn frente_dentro_atras_fora() {
        let camera = Camera::olhando(Vec3::ZERO, Vec3::NEG_Z, 1.0, 2.0, 0.1, 0.0);
        let v = Visao::de(camera.vista_projecao);
        assert!(v.ve(&cubo(Vec3::new(0.0, 0.0, -10.0))));
        assert!(!v.ve(&cubo(Vec3::new(0.0, 0.0, 10.0))));
        assert!(!v.ve(&cubo(Vec3::new(100.0, 0.0, -10.0))));
        assert!(!v.ve(&cubo(Vec3::new(0.0, -100.0, -10.0))));
    }

    #[test]
    fn raio_na_caixa() {
        let c = cubo(Vec3::new(0.0, 0.0, -5.0));
        assert_eq!(c.raio(Vec3::ZERO, Vec3::NEG_Z, 10.0), Some(4.0));
        assert_eq!(c.raio(Vec3::ZERO, Vec3::Z, 10.0), None);
    }
}
