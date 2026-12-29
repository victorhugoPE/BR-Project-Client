//! KTX2 fabricado em código, para testes e para a cena de demonstração (nada do jogo no repositório).
//! Cada bloco 4x4 é de uma cor só, o que os dois formatos gravam sem compressor.
use crate::ktx2::{Familia, Formato, LADO_DO_BLOCO, bytes_do_nivel, lado_do_nivel};

/// Bloco ASTC de cor constante ("void extent" LDR).
fn bloco_astc(rgba: [u8; 4]) -> [u8; 16] {
    let mut b = [0xFF; 16];
    b[0] = 0xFC;
    b[1] = 0xFD;
    for (i, c) in rgba.into_iter().enumerate() {
        b[8 + 2 * i] = c;
        b[9 + 2 * i] = c;
    }
    b
}

/// Bloco BC7 no modo 6 com as duas pontas iguais e índices zero.
fn bloco_bc7(rgba: [u8; 4]) -> [u8; 16] {
    let mut bits: u128 = 1 << 6;
    let mut posicao = 7;
    for c in rgba {
        let sete = u128::from(c >> 1);
        bits |= sete << posicao;
        bits |= sete << (posicao + 7);
        posicao += 14;
    }
    // Os dois bits P completam o 8º bit de cada canal.
    let p = u128::from(rgba[3] & 1);
    bits |= p << posicao;
    bits |= p << (posicao + 1);
    bits.to_le_bytes()
}

/// Casas claras e escuras; um quarto delas é transparente, para mostrar o recorte.
fn cor(x: u32, y: u32, lado: u32) -> [u8; 4] {
    let casa = (lado / 8).max(1);
    let (cx, cy) = (x / casa, y / casa);
    if cx % 4 == 1 && cy % 4 == 1 {
        return [0, 0, 0, 0];
    }
    if (cx + cy).is_multiple_of(2) {
        [233, 185, 73, 255]
    } else {
        [43, 75, 111, 255]
    }
}

/// KTX2 quadrado de `lado` pixels (múltiplo de 4), com a cadeia de mips inteira.
#[must_use]
pub fn ktx2_xadrez(formato: Formato, lado: u32) -> Vec<u8> {
    let quantos = lado.max(1).ilog2() + 1;
    let mut saida = vec![0u8; 80 + 24 * quantos as usize];
    saida[..12].copy_from_slice(b"\xABKTX 20\xBB\r\n\x1A\n");
    let cabecalho = [formato.vk(), 1, lado, lado, 0, 0, 1, quantos, 0];
    for (i, v) in cabecalho.into_iter().enumerate() {
        saida[12 + 4 * i..16 + 4 * i].copy_from_slice(&v.to_le_bytes());
    }
    for n in 0..quantos {
        let lado_n = lado_do_nivel(lado, n);
        let inicio = saida.len() as u64;
        let tamanho = bytes_do_nivel(lado_n, lado_n) as u64;
        let blocos = lado_n.div_ceil(LADO_DO_BLOCO);
        for by in 0..blocos {
            for bx in 0..blocos {
                let passo = LADO_DO_BLOCO << n;
                let rgba = cor(bx * passo, by * passo, lado);
                saida.extend_from_slice(&match formato.familia {
                    Familia::Astc4x4 => bloco_astc(rgba),
                    Familia::Bc7 => bloco_bc7(rgba),
                });
            }
        }
        let entrada = 80 + 24 * n as usize;
        for (i, v) in [inicio, tamanho, tamanho].into_iter().enumerate() {
            saida[entrada + 8 * i..entrada + 8 * i + 8].copy_from_slice(&v.to_le_bytes());
        }
    }
    saida
}
