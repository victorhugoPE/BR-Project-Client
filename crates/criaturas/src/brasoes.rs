//! Brasões de clã e aliança: DDS DXT1 pequeno (`crestdds.js`), como o servidor manda.
use crate::entrada::{FormatoDeImagem, Imagem};

const CABECALHO: usize = 128;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Brasao {
    Cla,
    Alianca,
}

impl Brasao {
    /// A parte visível da textura.
    #[must_use]
    pub fn visivel(self) -> (u32, u32) {
        match self {
            Self::Cla => (16, 12),
            Self::Alianca => (8, 12),
        }
    }
}

fn palavra(b: &[u8], i: usize) -> u32 {
    b.get(i..i + 4)
        .and_then(|v| v.try_into().ok())
        .map_or(0, u32::from_le_bytes)
}

fn rgb565(c: u16) -> [u16; 3] {
    let canal = |v: u16, max: u16| (u32::from(v) * 255 + u32::from(max) / 2) / u32::from(max);
    [
        canal(c >> 11 & 31, 31) as u16,
        canal(c >> 5 & 63, 63) as u16,
        canal(c & 31, 31) as u16,
    ]
}

/// RGBA só da parte visível; `None` quando não é um DXT1 pequeno.
#[must_use]
pub fn decodificar(dds: &[u8], tipo: Brasao) -> Option<Imagem> {
    if dds.len() < CABECALHO || palavra(dds, 0) != 0x2053_4444 || palavra(dds, 84) != 0x3154_5844 {
        return None;
    }
    let (altura, largura) = (palavra(dds, 12), palavra(dds, 16));
    if largura == 0 || altura == 0 || largura > 64 || altura > 64 {
        return None;
    }
    let (blocos_x, blocos_y) = (largura.div_ceil(4), altura.div_ceil(4));
    let dados = dds.get(CABECALHO..CABECALHO + (blocos_x * blocos_y * 8) as usize)?;
    let (vl, va) = tipo.visivel();
    let (vl, va) = (vl.min(largura), va.min(altura));
    let mut rgba = vec![0; (vl * va * 4) as usize];
    for (n, bloco) in (0u32..).zip(dados.as_chunks::<8>().0) {
        let c0 = u16::from_le_bytes([bloco[0], bloco[1]]);
        let c1 = u16::from_le_bytes([bloco[2], bloco[3]]);
        let (a, b) = (rgb565(c0), rgb565(c1));
        let mistura =
            |p: u16, q: u16| std::array::from_fn(|i| (a[i] * p + b[i] * q + (p + q) / 2) / (p + q));
        let paleta: [Option<[u16; 3]>; 4] = if c0 > c1 {
            [Some(a), Some(b), Some(mistura(2, 1)), Some(mistura(1, 2))]
        } else {
            [Some(a), Some(b), Some(mistura(1, 1)), None]
        };
        let bits = palavra(bloco, 4);
        for i in 0..16 {
            let (x, y) = (n % blocos_x * 4 + i % 4, n / blocos_x * 4 + i / 4);
            let cor = paleta[(bits >> (i * 2) & 3) as usize];
            if let Some([r, g, b]) = cor.filter(|_| x < vl && y < va) {
                let p = ((y * vl + x) * 4) as usize;
                rgba[p..p + 4].copy_from_slice(&[r as u8, g as u8, b as u8, 255]);
            }
        }
    }
    Some(Imagem {
        formato: FormatoDeImagem::Rgba8,
        srgb: true,
        largura: vl,
        altura: va,
        niveis: vec![rgba],
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn corta_na_parte_visivel() {
        let mut dds = vec![0; CABECALHO + 16 * 8];
        for (i, v) in [(0, 0x2053_4444u32), (12, 16), (16, 16), (84, 0x3154_5844)] {
            dds[i..i + 4].copy_from_slice(&v.to_le_bytes());
        }
        // Todos os blocos vermelhos.
        for b in dds[CABECALHO..].as_chunks_mut::<8>().0 {
            b[..2].copy_from_slice(&0xF800u16.to_le_bytes());
        }
        let i = decodificar(&dds, Brasao::Cla).unwrap();
        assert_eq!((i.largura, i.altura), (16, 12));
        assert_eq!(&i.niveis[0][..4], &[255, 0, 0, 255]);
        assert!(decodificar(b"nada", Brasao::Cla).is_none());
    }
}
