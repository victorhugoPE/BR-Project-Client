//! Raio contra o que está desenhado (`camera-trace.js`): chão pela grade, prédios e objetos
//! sólidos por triângulo. Grama, água e folhagem não contam.
use crate::corte::Caixa;
use glam::{Mat4, Vec3};

const PASSO: f32 = 0.1;
const REFINOS: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Superficie {
    Chao,
    Mundo,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Toque {
    pub distancia: f32,
    pub ponto: Vec3,
    pub normal: Vec3,
    pub em: Superficie,
}

/// Distância até o triângulo (dos dois lados).
#[must_use]
pub fn triangulo(de: Vec3, dir: Vec3, [a, b, c]: [Vec3; 3]) -> Option<f32> {
    let (e1, e2) = (b - a, c - a);
    let p = dir.cross(e2);
    let det = e1.dot(p);
    if det.abs() < 1e-9 {
        return None;
    }
    let inv = 1.0 / det;
    let t = de - a;
    let u = t.dot(p) * inv;
    let q = t.cross(e1);
    let v = dir.dot(q) * inv;
    let d = e2.dot(q) * inv;
    (u >= 0.0 && v >= 0.0 && u + v <= 1.0 && d >= 0.0).then_some(d)
}

fn virada(n: Vec3, dir: Vec3) -> Vec3 {
    let n = n.normalize_or(Vec3::Y);
    if n.dot(dir) > 0.0 { -n } else { n }
}

/// Primeiro ponto do trecho abaixo do chão.
pub fn no_chao(
    chao: impl Fn(f32, f32) -> Option<f32>,
    de: Vec3,
    dir: Vec3,
    alcance: f32,
) -> Option<f32> {
    let abaixo = |t: f32| {
        let p = de + dir * t;
        chao(p.x, p.z).is_some_and(|y| p.y < y)
    };
    let mut antes = 0.0;
    let mut t = PASSO.min(alcance);
    loop {
        if abaixo(t) {
            let (mut lo, mut hi) = (antes, t);
            for _ in 0..REFINOS {
                let meio = (lo + hi) / 2.0;
                if abaixo(meio) {
                    hi = meio;
                } else {
                    lo = meio;
                }
            }
            return Some(hi);
        }
        if t >= alcance {
            return None;
        }
        antes = t;
        t = (t + PASSO).min(alcance);
    }
}

pub struct Malha {
    pub triangulos: Vec<[Vec3; 3]>,
    pub caixa: Caixa,
}

impl Malha {
    #[must_use]
    pub fn nova(triangulos: Vec<[Vec3; 3]>) -> Self {
        let mut caixa = Caixa::VAZIA;
        for p in triangulos.iter().flatten() {
            caixa.crescer(*p);
        }
        Self { triangulos, caixa }
    }

    /// Acerto mais próximo que `perto`, no espaço da malha.
    #[must_use]
    pub fn acertar(&self, de: Vec3, dir: Vec3, perto: f32) -> Option<(f32, Vec3)> {
        self.caixa.raio(de, dir, perto)?;
        self.triangulos
            .iter()
            .filter_map(|&t| {
                triangulo(de, dir, t)
                    .filter(|d| *d < perto)
                    .map(|d| (d, (t[1] - t[0]).cross(t[2] - t[0])))
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))
    }

    /// Uma cópia colocada no mundo por `matriz`.
    #[must_use]
    pub fn acertar_colocada(
        &self,
        matriz: &Mat4,
        de: Vec3,
        dir: Vec3,
        perto: f32,
    ) -> Option<(f32, Vec3)> {
        let inv = matriz.inverse();
        // A direção não é normalizada: a distância continua em metros do mundo.
        let (d, n) = self.acertar(inv.transform_point3(de), inv.transform_vector3(dir), perto)?;
        Some((d, inv.transpose().transform_vector3(n)))
    }
}

#[must_use]
pub fn toque(distancia: f32, normal: Vec3, de: Vec3, dir: Vec3, em: Superficie) -> Toque {
    Toque {
        distancia,
        ponto: de + dir * distancia,
        normal: virada(normal, dir),
        em,
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn chao_plano() {
        let d = no_chao(|_, _| Some(0.0), Vec3::new(0.0, 1.0, 0.0), Vec3::NEG_Y, 5.0).unwrap();
        assert!((d - 1.0).abs() < 1e-3);
        assert_eq!(no_chao(|_, _| None, Vec3::ONE, Vec3::NEG_Y, 5.0), None);
    }

    #[test]
    fn copia_colocada_mede_no_mundo() {
        let m = Malha::nova(vec![[
            Vec3::new(-1.0, -1.0, 0.0),
            Vec3::new(1.0, -1.0, 0.0),
            Vec3::new(0.0, 1.0, 0.0),
        ]]);
        let onde = Mat4::from_scale_rotation_translation(
            Vec3::splat(3.0),
            glam::Quat::IDENTITY,
            Vec3::new(0.0, 0.0, -5.0),
        );
        let (d, _) = m
            .acertar_colocada(&onde, Vec3::ZERO, Vec3::NEG_Z, 100.0)
            .unwrap();
        assert!((d - 5.0).abs() < 1e-4);
        assert!(
            m.acertar_colocada(&onde, Vec3::ZERO, Vec3::Z, 100.0)
                .is_none()
        );
    }
}
