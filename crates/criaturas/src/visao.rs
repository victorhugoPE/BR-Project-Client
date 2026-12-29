//! Corte do que está fora da tela e a matriz de um ser na cena.
use glam::{Affine3A, Mat4, Quat, Vec3, Vec4};

/// Planos do volume de visão de uma projeção em Z invertido sem plano distante.
#[derive(Debug, Clone, Copy)]
pub struct Visao([Vec4; 5]);

impl Visao {
    #[must_use]
    pub fn de(vp: Mat4) -> Self {
        let (x, y, z, w) = (vp.row(0), vp.row(1), vp.row(2), vp.row(3));
        Self([w + x, w - x, w + y, w - y, w - z].map(|p| {
            let n = p.truncate().length();
            if n > 1e-6 { p / n } else { p }
        }))
    }

    #[must_use]
    pub fn ve_esfera(&self, centro: Vec3, raio: f32) -> bool {
        self.0.iter().all(|p| p.dot(centro.extend(1.0)) >= -raio)
    }
}

/// Taxa de giro do cliente: 65000 de 65536 por segundo.
pub const GIRO_RAD_S: f32 = 65000.0 / 65536.0 * std::f32::consts::TAU;

/// Aproxima `atual` de `alvo` pelo lado mais curto.
#[must_use]
pub fn virar(atual: f32, alvo: f32, maximo: f32) -> f32 {
    use std::f32::consts::{PI, TAU};
    let d = (alvo - atual + PI).rem_euclid(TAU) - PI;
    if d.abs() <= maximo {
        alvo
    } else {
        atual + d.signum() * maximo
    }
}

/// `(inclinação, rolagem)` de um corpo sobre um chão de normal `n` (`FindSlopeRotation`).
#[must_use]
pub fn inclinacao(normal: Vec3, giro: f32) -> (f32, f32) {
    let (s, c) = giro.sin_cos();
    let limite = |v: f32| v.clamp(-0.6, 0.6).asin();
    (
        -limite(s * normal.x + c * normal.z),
        limite(c * normal.x - s * normal.z),
    )
}

/// Ordem de Euler YXZ: o rumo primeiro, a inclinação fica no referencial do corpo.
#[must_use]
pub fn matriz_do_ser(
    pes: Vec3,
    giro: f32,
    inclina: (f32, f32),
    deslocamento: Vec3,
    escala: Vec3,
) -> Affine3A {
    let rot = Quat::from_rotation_y(giro)
        * Quat::from_rotation_x(inclina.0)
        * Quat::from_rotation_z(inclina.1);
    Affine3A::from_rotation_translation(rot, pes)
        * Affine3A::from_scale_rotation_translation(escala, Quat::IDENTITY, deslocamento)
}

#[cfg(test)]
mod testes {
    use super::*;
    use placa::Camera;

    #[test]
    fn corta_o_que_esta_atras() {
        let c = Camera::olhando(Vec3::ZERO, Vec3::NEG_Z, 1.0, 1.0, 0.1, 0.0);
        let v = Visao::de(c.vista_projecao);
        assert!(v.ve_esfera(Vec3::new(0.0, 0.0, -10.0), 1.0));
        assert!(v.ve_esfera(Vec3::new(0.0, 0.0, -10_000.0), 1.0));
        assert!(!v.ve_esfera(Vec3::new(0.0, 0.0, 10.0), 1.0));
        assert!(!v.ve_esfera(Vec3::new(50.0, 0.0, -10.0), 1.0));
    }

    #[test]
    fn gira_pelo_lado_curto() {
        assert!((virar(3.0, -3.0, 0.1) - 3.1).abs() < 1e-6);
        assert_eq!(virar(0.0, 0.05, 0.1), 0.05);
        let (i, r) = inclinacao(Vec3::Y, 1.0);
        assert!(i.abs() < 1e-6 && r.abs() < 1e-6);
    }
}
