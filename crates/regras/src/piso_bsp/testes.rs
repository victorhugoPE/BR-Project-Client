//! A loja da Herbiel em medidas reais (mapa 21_19): terreno em -3959, piso em -3011, e ao lado,
//! dentro do balcão, uma célula sem camada de piso, só a cobertura.
#![allow(clippy::unwrap_used)]
use super::*;
use crate::geodata::testes::fixo;

/// Trama de 2x2 blocos de 1 célula com as mesmas superfícies por célula.
pub(crate) fn piso(origem: [i32; 2], andar: impl Fn(i64, i64) -> Vec<i16>) -> Vec<u8> {
    let mut b = b"BSPF".to_vec();
    b.extend(1_u16.to_le_bytes());
    b.extend(0_u16.to_le_bytes());
    b.extend(origem[0].to_le_bytes());
    b.extend(origem[1].to_le_bytes());
    b.extend(128_i32.to_le_bytes());
    b.push(0);
    b.extend(MAGICA_WALK.to_le_bytes());
    b.extend(16_i32.to_le_bytes());
    b.extend(8_u16.to_le_bytes());
    b.extend(8_u16.to_le_bytes());
    b.push(2);
    for cy in 0..8 {
        for cx in 0..8 {
            let h = andar(cx, cy);
            b.push(h.len() as u8);
            for v in h {
                b.extend(v.to_le_bytes());
            }
        }
    }
    b
}

/// Célula 0: balcão (cobertura e o chão de baixo). Célula 1 em diante: a loja.
fn loja() -> (Geodata, PisoBsp) {
    let origem = [42_832.0, 49_984.0];
    let g = fixo(origem, 1, |cx, _| {
        if cx == 0 {
            vec![(-2664, 15), (-3928, 15)]
        } else {
            vec![(-2680, 15), (-2984, 15), (-3928, 15)]
        }
    });
    let p = piso([42_832, 49_984], |cx, _| {
        if cx == 0 {
            vec![-2700]
        } else {
            vec![-3023, -3011, -2716]
        }
    });
    (g, PisoBsp::novo(p).unwrap())
}

#[test]
fn na_loja_o_piso_do_predio_vale_e_nao_o_terreno() {
    let (g, p) = loja();
    let h = p.chao_desenhado(&g, 42_850.0, 49_990.0, Some(-3959.0), Some(-3011.0));
    assert_eq!(h, Some(-3011.0));
}

#[test]
fn na_divisa_vale_a_celula_de_dentro_apesar_da_conta_em_metros() {
    let (g, p) = loja();
    let x = 42_847.999_999_999_99;
    let h = p.chao_desenhado(&g, x, 49_990.0, Some(-3959.0), Some(-3011.0));
    assert_eq!(h, Some(-3011.0));
}

#[test]
fn arquivo_cortado_da_erro() {
    let b = piso([0, 0], |_, _| vec![1]);
    assert!(PisoBsp::novo(b[..b.len() - 1].to_vec()).is_err());
    assert!(PisoBsp::novo(b"BSPF".to_vec()).is_err());
}
