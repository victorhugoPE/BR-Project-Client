//! Linha e bóia de quem pesca (`app/fishing.js`, `fishing-state.js`).
use glam::Vec3;

/// A ponta da vara: um pouco à frente do corpo, para o lado da bóia.
#[must_use]
pub fn ponta_da_vara(pes: Vec3, boia: Vec3) -> Vec3 {
    let d = Vec3::new(boia.x - pes.x, 0.0, boia.z - pes.z).normalize_or_zero();
    pes + d * 0.2 + Vec3::Y * 0.4
}

/// Ponto `u` (0..1) da linha, com a barriga perto da bóia.
#[must_use]
pub fn ponto_da_linha(ponta: Vec3, boia: Vec3, u: f32) -> Vec3 {
    let mut meio = ponta.lerp(boia, 0.6);
    meio.y = boia.y + 0.08;
    let k = 1.0 - u;
    ponta * (k * k) + meio * (2.0 * k * u) + boia * (u * u)
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn linha_da_vara_ate_a_boia() {
        let boia = Vec3::new(2.0, -0.5, 0.0);
        let p = ponta_da_vara(Vec3::ZERO, boia);
        assert!(p.abs_diff_eq(Vec3::new(0.2, 0.4, 0.0), 1e-6));
        assert_eq!(ponto_da_linha(p, boia, 0.0), p);
        assert!(ponto_da_linha(p, boia, 1.0).abs_diff_eq(boia, 1e-6));
    }
}
