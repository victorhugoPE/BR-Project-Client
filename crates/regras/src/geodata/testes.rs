//! Casos portados de cliente anterior `editor/world/test/geodata.test.mjs`.
#![allow(clippy::unwrap_used)]
use super::*;

/// Monta o formato de disco a partir de camadas `(altura, nswe)` por célula.
pub(crate) fn fixo(
    origem: [f64; 2],
    blocos: i32,
    celulas: impl Fn(i32, i32) -> Vec<(i32, u8)>,
) -> Geodata {
    let mut b = vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0];
    for bx in 0..blocos {
        for by in 0..blocos {
            b.push(2);
            for x in 0..8 {
                for y in 0..8 {
                    let camadas = celulas(bx * 8 + x, by * 8 + y);
                    b.push(camadas.len() as u8);
                    for (h, f) in camadas {
                        let w = (((h * 2) & 0xFFF0) as u16) | u16::from(f);
                        b.extend_from_slice(&w.to_le_bytes());
                    }
                }
            }
        }
    }
    Geodata::nova(
        Meta {
            origin: origem,
            cells: blocos * 8,
            blocks: blocos,
            ..Meta::default()
        },
        b,
    )
    .unwrap()
}

#[test]
fn andar_de_baixo_de_aden_usa_o_proprio_nswe() {
    let g = fixo([146_240.0, 6880.0], 1, |x, _| {
        if x == 0 {
            vec![(1384, 2), (792, 15), (-400, 15)]
        } else {
            vec![(1424, 7), (792, 15), (-400, 15)]
        }
    });
    let de = (146_248.0, 6888.0);
    let ate = (146_264.0, 6888.0);
    assert!(g.passavel(de, ate, Some(792.0)));
    assert!(!g.passavel(de, ate, Some(1384.0)));
}

#[test]
fn telhado_aberto_nao_libera_a_parede_de_baixo() {
    let g = fixo([0.0, 0.0], 1, |_, _| vec![(160, 15), (0, 14)]);
    assert!(!g.passavel((8.0, 8.0), (24.0, 8.0), Some(0.0)));
    assert!(g.passavel((8.0, 8.0), (24.0, 8.0), Some(160.0)));
    assert!(
        !g.passavel((8.0, 8.0), (24.0, 8.0), None),
        "sem z, o mais baixo"
    );
}

#[test]
fn meio_termo_desce_e_subida_e_estrita() {
    let g = fixo([0.0, 0.0], 1, |_, _| vec![(80, 15), (0, 15)]);
    assert_eq!(g.mais_proxima(8.0, 8.0, 40.0), Some(0.0));
    for (sobe, esperado) in [(56, 56.0), (64, 0.0), (72, 0.0)] {
        let g = fixo([0.0, 0.0], 1, |_, _| vec![(sobe, 15)]);
        assert_eq!(g.andando(8.0, 8.0, 0.0, 64.0), Some(esperado), "{sobe}");
    }
}

#[test]
fn alturas_negativas_e_bloco_plano() {
    let g = fixo([-128.0, -128.0], 1, |_, _| vec![(-3064, 15)]);
    assert_eq!(g.mais_baixa(-100.0, -100.0), Some(-3064.0));
    let mut b = vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0, 0];
    b.extend_from_slice(&(-104_i16).to_le_bytes());
    let meta = Meta {
        cells: 8,
        blocks: 1,
        ..Meta::default()
    };
    let p = Geodata::nova(meta, b).unwrap();
    assert_eq!(p.mais_baixa(50.0, 50.0), Some(-104.0));
}

#[test]
fn ancorada_segue_o_desenho_sem_perder_o_andar() {
    // Ponte: chão em 0 e tabuleiro em 200; o desenho fica 30 abaixo do chão.
    let g = fixo([0.0, 0.0], 1, |_, _| vec![(200, 15), (0, 15)]);
    assert_eq!(g.ancorada(8.0, 8.0, Some(-30.0), -30.0), Some(-30.0));
    assert_eq!(g.ancorada(8.0, 8.0, Some(170.0), -30.0), Some(170.0));
    // Longe do desenho (masmorra, prédio): vale a geodata.
    assert_eq!(g.ancorada(8.0, 8.0, Some(200.0), -900.0), Some(200.0));
}

#[test]
fn clique() {
    let g = fixo([0.0, 0.0], 1, |x, _| vec![(0, if x == 0 { 0 } else { 15 })]);
    assert_eq!(g.chao_do_clique(8.0, 8.0, -32.0), Some(None));
    assert_eq!(g.chao_do_clique(24.0, 8.0, -32.0), Some(Some(0.0)));
    assert_eq!(g.chao_do_clique(24.0, 8.0, 500.0), Some(None));
}

#[test]
fn bytes_ruins_sao_erro() {
    let meta = Meta {
        cells: 8,
        blocks: 1,
        ..Meta::default()
    };
    for b in [
        vec![],
        vec![0; 16],
        vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0],
        vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0, 1, 2],
        vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0, 9],
    ] {
        assert!(Geodata::nova(meta.clone(), b).is_err());
    }
}
