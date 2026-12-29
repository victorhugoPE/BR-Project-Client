//! As contas do `audio.js` e do `worldaudio.js`: distância, alcance, hora, zona.
use glam::Vec3;

/// `GAudioMaxRadiusMultiplier` do `original client`.
pub const UNIDADE_DE_RAIO: f32 = 50.0;
/// `GAudioDefaultRadius`.
pub const RAIO_PADRAO: f32 = 80.0;
pub const VOLUME_PADRAO: f32 = 250.0;

/// Distância, em metros, em que o som some.
#[must_use]
pub fn alcance(raio: f32) -> f32 {
    (raio * UNIDADE_DE_RAIO * 0.01).max(1.0)
}

/// Ganho final que o panner linear com `refDistance` 0 entrega à distância `d`.
#[must_use]
pub fn ganho_a(d: f32, volume: f32, raio: f32) -> f32 {
    volume / 255.0 * (1.0 - d / alcance(raio)).clamp(0.0, 1.0)
}

/// Longe demais: nem se baixa nem se toca.
#[must_use]
pub fn audivel(ouvinte: Option<Vec3>, pos: Vec3, raio: f32) -> bool {
    ouvinte.is_none_or(|o| o.distance_squared(pos) <= alcance(raio) * alcance(raio))
}

pub const SEMPRE: i64 = 0;
pub const DE_DIA: i64 = 1;
pub const DE_NOITE: i64 = 2;

/// Emissores de dia e de noite pela hora do jogo (os dois valem nas viradas das 0h e 6h).
#[must_use]
pub fn ambiente_ativo(tipo: i64, hora: f32, sons_de_noite: bool) -> bool {
    match tipo {
        DE_DIA => !sons_de_noite || !(hora > 0.001 && hora < 5.999),
        DE_NOITE => sons_de_noite && !(6.001..=23.999).contains(&hora),
        _ => true,
    }
}
