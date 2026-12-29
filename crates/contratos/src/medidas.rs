//! Medidas: L2 (Z para cima, 100 unidades = 1 m) e cena (metros, Y para cima), iguais às do cliente anterior.
use glam::Vec3;
use std::f32::consts::{FRAC_PI_2, TAU};

pub const L2_PARA_M: f32 = 0.01;
/// Lado de um mapa (tile), em unidades L2.
pub const LADO_DO_MAPA: i32 = 32768;

#[must_use]
pub fn l2_para_cena(x: f32, y: f32, z: f32) -> Vec3 {
    Vec3::new(x, z, -y) * L2_PARA_M
}

#[must_use]
pub fn cena_para_l2(p: Vec3) -> [i32; 3] {
    [p.x, -p.z, p.y].map(|v| (v / L2_PARA_M).round() as i32)
}

/// Rumo do L2 (0..65536) para giro em volta do Y; 0 olha para +Z da cena.
#[must_use]
pub fn rumo_para_giro(rumo: i32) -> f32 {
    FRAC_PI_2 + rumo as f32 * TAU / 65536.0
}

/// Nome do mapa que cobre um ponto L2: Elven (46588, 60503) fica em `21_19`.
#[must_use]
pub fn mapa_em(x: i32, y: i32) -> String {
    format!(
        "{}_{}",
        x.div_euclid(LADO_DO_MAPA) + 20,
        y.div_euclid(LADO_DO_MAPA) + 18
    )
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn vai_e_volta() {
        let p = l2_para_cena(46588.0, 60503.0, -3540.0);
        assert_eq!(cena_para_l2(p), [46588, 60503, -3540]);
        assert!((p.z + 605.03).abs() < 1e-3);
    }

    #[test]
    fn mapas_conhecidos() {
        assert_eq!(mapa_em(46588, 60503), "21_19");
        assert_eq!(mapa_em(15670, 142983), "20_22");
        assert_eq!(mapa_em(-1, -1), "19_17");
    }
}
