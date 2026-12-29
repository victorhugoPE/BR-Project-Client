//! A cor média de uma textura, tirada do último mip (1x1) sem decodificar a textura: no ASTC o
//! bloco de um mip liso é um "void-extent" (a cor vem escrita); no BC7 são os modos 5 e 6.
use crate::ktx2::{Familia, Ktx2};

const PESOS_2: [u32; 4] = [0, 21, 43, 64];
const PESOS_4: [u32; 16] = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64];

/// RGBA de 0 a 1 como está no arquivo (sRGB nas texturas de cor). `None`: bloco que não se lê.
#[must_use]
pub fn cor_media(k: &Ktx2<'_>) -> Option<[f32; 4]> {
    let nivel = k.niveis.last()?;
    let bloco: [u8; 16] = nivel.get(..16)?.try_into().ok()?;
    let b = u128::from_le_bytes(bloco);
    match k.formato.familia {
        Familia::Astc4x4 => astc_liso(b),
        Familia::Bc7 => bc7_primeiro_pixel(b),
    }
}

fn bits(b: u128, de: u32, quantos: u32) -> u32 {
    ((b >> de) & ((1u128 << quantos) - 1)) as u32
}

fn astc_liso(b: u128) -> Option<[f32; 4]> {
    // Bits 0..9 = 0x1FC marcam o void-extent; o bit 9 é o HDR, que não usamos.
    if bits(b, 0, 10) != 0x1fc {
        return None;
    }
    Some(std::array::from_fn(|i| {
        bits(b, 64 + 16 * i as u32, 16) as f32 / 65535.0
    }))
}

fn entre(a: u32, b: u32, peso: u32) -> f32 {
    (((64 - peso) * a + peso * b + 32) >> 6) as f32 / 255.0
}

fn bc7_primeiro_pixel(b: u128) -> Option<[f32; 4]> {
    match (b as u8).trailing_zeros() {
        6 => {
            let (p0, p1) = (bits(b, 63, 1), bits(b, 64, 1));
            // O primeiro pixel é a âncora: índice de 3 bits.
            let peso = PESOS_4[bits(b, 65, 3) as usize];
            Some(std::array::from_fn(|i| {
                let de = 7 + 14 * i as u32;
                let e0 = bits(b, de, 7) << 1 | p0;
                let e1 = bits(b, de + 7, 7) << 1 | p1;
                entre(e0, e1, peso)
            }))
        }
        5 => {
            let rotacao = bits(b, 6, 2);
            let sete = |v: u32| v << 1 | v >> 6;
            let peso_cor = PESOS_2[bits(b, 66, 1) as usize];
            // 66 + 31 bits de índices de cor, depois os do alfa.
            let peso_alfa = PESOS_2[bits(b, 97, 1) as usize];
            let mut c: [f32; 4] = std::array::from_fn(|i| {
                if i == 3 {
                    return entre(bits(b, 50, 8), bits(b, 58, 8), peso_alfa);
                }
                let de = 8 + 14 * i as u32;
                entre(sete(bits(b, de, 7)), sete(bits(b, de + 7, 7)), peso_cor)
            });
            if rotacao > 0 {
                c.swap(3, rotacao as usize - 1);
            }
            Some(c)
        }
        _ => None,
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::ktx2::Formato;

    fn k(familia: Familia, bloco: &[u8]) -> Ktx2<'_> {
        Ktx2 {
            formato: Formato {
                familia,
                srgb: true,
            },
            largura: 4,
            altura: 4,
            niveis: vec![bloco],
        }
    }

    #[test]
    fn astc_void_extent_traz_a_cor() {
        let mut b: u128 = 0x1fc;
        b |= 0xffffu128 << 64 | 0x8000u128 << 80 | 0xffffu128 << 112;
        let c = cor_media(&k(Familia::Astc4x4, &b.to_le_bytes())).unwrap();
        assert_eq!((c[0], c[2], c[3]), (1.0, 0.0, 1.0));
        assert!((c[1] - 0.5).abs() < 0.01);
        assert_eq!(cor_media(&k(Familia::Astc4x4, &[0; 16])), None);
    }

    #[test]
    fn bc7_modos_6_e_5() {
        // Modo 6: vermelho cheio nos dois extremos.
        let mut b: u128 = 1 << 6;
        b |= 127 << 7 | 127 << 14; // R0, R1
        b |= 127 << 49 | 127 << 56; // A0, A1
        b |= 1 << 63 | 1 << 64;
        let c = cor_media(&k(Familia::Bc7, &b.to_le_bytes())).unwrap();
        assert_eq!(c[0], 1.0);
        assert!(c[1] < 0.01 && c[2] < 0.01 && c[3] == 1.0);
        // Modo 5: verde cheio, sem rotação.
        let mut b: u128 = 1 << 5;
        b |= 127 << 22 | 127 << 29; // G0, G1
        b |= 255 << 50 | 255 << 58;
        let c = cor_media(&k(Familia::Bc7, &b.to_le_bytes())).unwrap();
        assert_eq!((c[0], c[1], c[2], c[3]), (0.0, 1.0, 0.0, 1.0));
    }
}
