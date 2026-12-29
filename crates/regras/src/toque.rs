//! Tela e mundo: raio do dedo, projeção, cilindro do ser (cliente anterior `picking.js`, `tap-assist.js`).
//! Vale a convenção do espelho de `camera`.
use contratos::cena::Camera;
use glam::{Vec2, Vec3};

pub const FOLGA_MONSTRO_PX: f32 = 40.0;
pub const FOLGA_AMIGO_PX: f32 = 28.0;
pub const ARRASTO_TOQUE_PX: f32 = 14.0;
pub const ARRASTO_MOUSE_PX: f32 = 5.0;
/// Alcance do clique (10000 unidades L2), em metros.
pub const ALCANCE_CLIQUE: f32 = 100.0;
pub const NORMAL_ANDAVEL: f32 = 0.35;

fn base(c: &Camera) -> (Vec3, Vec3, Vec3) {
    let frente = (c.alvo - c.olho).normalize_or(Vec3::Z);
    let direita = frente.cross(Vec3::Y).normalize_or(Vec3::X);
    (frente, direita, direita.cross(frente))
}

/// Direção do raio pelo ponto da tela (origem no alto à esquerda).
#[must_use]
pub fn raio_da_tela(c: &Camera, tela: Vec2, ponto: Vec2) -> Vec3 {
    let (frente, direita, cima) = base(c);
    let t = (c.abertura / 2.0).tan();
    let x = -(ponto.x / tela.x * 2.0 - 1.0) * t * (tela.x / tela.y);
    let y = (1.0 - ponto.y / tela.y * 2.0) * t;
    (frente + direita * x + cima * y).normalize()
}

/// Ponto da tela de um ponto do mundo; `None` atrás da câmera.
#[must_use]
pub fn projetar(c: &Camera, tela: Vec2, p: Vec3) -> Option<Vec2> {
    let (frente, direita, cima) = base(c);
    let d = p - c.olho;
    let z = d.dot(frente);
    if z <= 0.01 {
        return None;
    }
    let t = (c.abertura / 2.0).tan() * z;
    let x = d.dot(direita) / (t * (tela.x / tela.y));
    let y = d.dot(cima) / t;
    Some(Vec2::new(
        (1.0 - x) / 2.0 * tela.x,
        (1.0 - y) / 2.0 * tela.y,
    ))
}

/// Distância até o cilindro em pé com os pés em `pes`.
#[must_use]
pub fn raio_no_cilindro(o: Vec3, d: Vec3, pes: Vec3, raio: f32, altura: f32) -> Option<f32> {
    let (mut t0, mut t1) = (0.0_f32, f32::INFINITY);
    let (ox, oz) = (o.x - pes.x, o.z - pes.z);
    let a = d.x * d.x + d.z * d.z;
    let c = ox * ox + oz * oz - raio * raio;
    if a < 1e-12 {
        if c > 0.0 {
            return None;
        }
    } else {
        let b = ox * d.x + oz * d.z;
        let delta = b * b - a * c;
        if delta < 0.0 {
            return None;
        }
        t0 = t0.max((-b - delta.sqrt()) / a);
        t1 = t1.min((-b + delta.sqrt()) / a);
    }
    if d.y.abs() < 1e-9 {
        if o.y < pes.y || o.y > pes.y + altura {
            return None;
        }
    } else {
        let (a, b) = ((pes.y - o.y) / d.y, (pes.y + altura - o.y) / d.y);
        t0 = t0.max(a.min(b));
        t1 = t1.min(a.max(b));
    }
    (t0 <= t1).then_some(t0)
}

/// Distância do ponto ao segmento.
#[must_use]
pub fn distancia_ao_segmento(p: Vec2, a: Vec2, b: Vec2) -> f32 {
    let d = b - a;
    let t = if d.length_squared() > 0.0 {
        ((p - a).dot(d) / d.length_squared()).clamp(0.0, 1.0)
    } else {
        0.0
    };
    p.distance(a + d * t)
}

#[cfg(test)]
mod testes {
    use super::*;

    fn camera() -> Camera {
        Camera {
            olho: Vec3::new(0.0, 1.0, -5.0),
            alvo: Vec3::new(0.0, 1.0, 0.0),
            abertura: 0.8,
        }
    }

    #[test]
    fn imagem_espelhada_e_projecao_desfaz_o_raio() {
        let tela = Vec2::new(800.0, 400.0);
        // Câmera olhando para +Z: +X do mundo aparece à direita (sem espelho estaria à esquerda).
        let p = projetar(&camera(), tela, Vec3::new(1.0, 1.0, 0.0));
        assert!(p.is_some_and(|p| p.x > 400.0));
        let ponto = Vec2::new(610.0, 130.0);
        let d = raio_da_tela(&camera(), tela, ponto);
        let volta = projetar(&camera(), tela, camera().olho + d * 3.0);
        assert!(volta.is_some_and(|v| v.distance(ponto) < 0.01));
    }

    #[test]
    fn cilindro() {
        let o = Vec3::new(0.0, 1.0, -5.0);
        let t = raio_no_cilindro(o, Vec3::Z, Vec3::ZERO, 0.5, 2.0);
        assert!(t.is_some_and(|t| (t - 4.5).abs() < 1e-5));
        assert_eq!(
            raio_no_cilindro(o, Vec3::Z, Vec3::new(1.0, 0.0, 0.0), 0.5, 2.0),
            None
        );
        assert_eq!(raio_no_cilindro(o, -Vec3::Z, Vec3::ZERO, 0.5, 2.0), None);
    }

    #[test]
    fn segmento() {
        let d = distancia_ao_segmento(Vec2::new(5.0, 3.0), Vec2::ZERO, Vec2::new(10.0, 0.0));
        assert_eq!(d, 3.0);
    }
}
