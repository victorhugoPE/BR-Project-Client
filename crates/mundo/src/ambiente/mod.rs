//! Hora do jogo para luz, neblina, céu e lampiões (`daynight.js`, `timeenv.js`, `fog-atmos.js`,
//! `sky-dynamic.js`, `nightlights.js`).
pub mod ceu;
pub mod chuva;
pub mod dia;
pub mod lampadas;
pub mod neblina;
pub mod rampas;

use glam::Vec3;

/// Cor sRGB (como nos `0xrrggbb` do three) para linear.
#[must_use]
pub fn linear(rgb: u32) -> Vec3 {
    let c = |d: u32| {
        let v = ((rgb >> d) & 255) as f32 / 255.0;
        if v <= 0.040_45 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    Vec3::new(c(16), c(8), c(0))
}

#[must_use]
pub fn srgb(c: Vec3) -> Vec3 {
    Vec3::from_array(c.to_array().map(|v| {
        if v <= 0.003_130_8 {
            v * 12.92
        } else {
            1.055 * v.powf(1.0 / 2.4) - 0.055
        }
    }))
}

#[must_use]
pub fn de_srgb(c: Vec3) -> Vec3 {
    Vec3::from_array(c.to_array().map(|v| {
        if v <= 0.040_45 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    }))
}

#[must_use]
pub fn suave(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
