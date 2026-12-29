//! De quanto em quanto tempo a pose de um ser é calculada (cliente anterior `anim-lod.js`).

const LONGE_ANDANDO_M: f32 = 60.0;
const MEDIO_ANDANDO_M: f32 = 30.0;
const PARADO_M: [(f32, f32); 4] = [
    (100.0, 0.5),
    (60.0, 0.2),
    (30.0, 1.0 / 15.0),
    (10.0, 1.0 / 30.0),
];
pub const INTERVALO_PROTEGIDO_PARADO_S: f32 = 1.0 / 30.0;
/// Folga da esfera de visão, como no cliente anterior.
pub const MARGEM_DE_VISAO_M: f32 = 1.0;

/// Segundos entre amostras; `d2` é a distância no chão ao quadrado, em metros.
#[must_use]
pub fn intervalo(d2: f32, estado_mudou: bool, andando: bool) -> f32 {
    if estado_mudou {
        return 0.0;
    }
    if andando {
        return if d2 > LONGE_ANDANDO_M * LONGE_ANDANDO_M {
            1.0 / 15.0
        } else if d2 > MEDIO_ANDANDO_M * MEDIO_ANDANDO_M {
            1.0 / 30.0
        } else {
            0.0
        };
    }
    PARADO_M
        .iter()
        .find(|(m, _)| d2 > m * m)
        .map_or(0.0, |&(_, s)| s)
}

/// Quem é o alvo ou está atacando nunca perde qualidade.
#[must_use]
pub fn intervalo_protegido(intervalo: f32, andando: bool) -> f32 {
    if andando {
        0.0
    } else {
        intervalo.min(INTERVALO_PROTEGIDO_PARADO_S)
    }
}

/// Fase em `[0, intervalo)` por FNV-1a do id, para os seres não amostrarem no mesmo quadro.
#[must_use]
pub fn fase(id: i32, intervalo: f32) -> f32 {
    let mut h: u32 = 0x811c_9dc5;
    for b in id.to_string().bytes() {
        h ^= u32::from(b);
        h = h.wrapping_mul(0x0100_0193);
    }
    (f64::from(h) / 4_294_967_296.0 * f64::from(intervalo)) as f32
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn igual_ao_referencia() {
        assert_eq!(intervalo(1.0, false, false), 0.0);
        assert_eq!(intervalo(121.0, false, false), 1.0 / 30.0);
        assert_eq!(intervalo(31.0 * 31.0, false, false), 1.0 / 15.0);
        assert_eq!(intervalo(61.0 * 61.0, false, false), 0.2);
        assert_eq!(intervalo(101.0 * 101.0, false, false), 0.5);
        assert_eq!(intervalo(31.0 * 31.0, false, true), 1.0 / 30.0);
        assert_eq!(intervalo(61.0 * 61.0, false, true), 1.0 / 15.0);
        assert_eq!(intervalo(1e6, true, false), 0.0);
        assert_eq!(intervalo_protegido(0.5, false), 1.0 / 30.0);
        assert_eq!(intervalo_protegido(0.5, true), 0.0);
    }

    #[test]
    fn fase_dentro_do_intervalo() {
        for id in 0..200 {
            let f = fase(id, 0.5);
            assert!((0.0..0.5).contains(&f));
        }
        // Valores de `animPhaseOffset` do cliente anterior.
        assert!((fase(2_000_001, 1.0) - 0.769_050_2).abs() < 1e-6);
        assert!((fase(7, 1.0) - 0.195_505_38).abs() < 1e-6);
    }
}
