//! Geometria do chão em pedaços de 16x16 quadrados, com três níveis de detalhe e saia.
use super::superficie::Superficie;
use crate::corte::Caixa;
use bytemuck::{Pod, Zeroable};
use glam::Vec3;
use std::ops::Range;

pub const QUADRADOS_POR_PEDACO: usize = 16;
pub const NIVEIS: usize = 3;
/// Sobra da saia abaixo do que o nível grosso deixaria aberto.
const SOBRA_DA_SAIA: f32 = 0.05;
/// Metros por unidade da profundidade da saia, que vai no quarto byte da normal.
const UNIDADE_DA_SAIA: f32 = 0.1;

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct Vertice {
    pub grade: [u16; 2],
    pub altura: f32,
    pub normal: [i8; 4],
}

pub struct Pedaco {
    /// Quadrados `[x0, x1) x [y0, y1)`.
    pub quadrados: [usize; 4],
    pub caixa: Caixa,
    pub indices: [Range<u32>; NIVEIS],
}

pub struct Geometria {
    pub vertices: Vec<Vertice>,
    pub indices: Vec<u32>,
    pub pedacos: Vec<Pedaco>,
}

/// Quanto a saia desce num vértice de uma beira de pedaço: o maior desvio, por perto, entre a
/// linha fina e as dos níveis grossos. Saia mais funda que isso vira um paredão riscado para quem
/// olha por baixo do chão (o cliente anterior não tem saia e mostra o céu).
fn fundo_da_saia(altura: impl Fn(usize) -> f32, i: usize, ultimo: usize) -> f32 {
    let alcance = 1usize << (NIVEIS - 1);
    let mut maior = 0.0f32;
    for k in i.saturating_sub(alcance)..=(i + alcance).min(ultimo) {
        for nivel in 1..NIVEIS {
            let passo = 1usize << nivel;
            let a = k - k % passo;
            let b = (a + passo).min(ultimo);
            let t = (k - a) as f32 / (b - a).max(1) as f32;
            let linha = altura(a) + (altura(b) - altura(a)) * t;
            maior = maior.max((altura(k) - linha).abs());
        }
    }
    maior
}

pub(crate) fn snorm(n: Vec3) -> [i8; 4] {
    let c = |v: f32| (v.clamp(-1.0, 1.0) * 127.0).round() as i8;
    [c(n.x), c(n.y), c(n.z), 0]
}

fn passos(inicio: usize, fim: usize, passo: usize) -> Vec<usize> {
    let mut v: Vec<usize> = (inicio..fim).step_by(passo).collect();
    v.push(fim);
    v
}

/// Os índices dos pedaços entram na ordem dada (para juntar desenhos vizinhos do mesmo tipo).
#[must_use]
pub fn gerar(s: &Superficie, ordem: &[usize]) -> Geometria {
    let normais = s.normais();
    let lado = s.quadrados + 1;
    let por_lado = s.quadrados.div_ceil(QUADRADOS_POR_PEDACO);
    let mut vertices = Vec::new();
    let mut pedacos = Vec::with_capacity(por_lado * por_lado);
    let mut bases = Vec::with_capacity(por_lado * por_lado);
    let na_beira = |v: usize| v.is_multiple_of(QUADRADOS_POR_PEDACO) || v == s.quadrados;
    let desce = |x: usize, y: usize| {
        let mut fundo = 0.0f32;
        if na_beira(y) {
            fundo = fundo_da_saia(|i| s.altura(i, y), x, s.quadrados);
        }
        if na_beira(x) {
            fundo = fundo.max(fundo_da_saia(|j| s.altura(x, j), y, s.quadrados));
        }
        fundo + SOBRA_DA_SAIA
    };
    // Os dois vértices ficam na altura do chão; o shader desce o da saia só onde há níveis
    // diferentes (longe), para ela não existir perto da câmera.
    let vertice = |x: usize, y: usize, saia: bool| {
        let mut normal = snorm(normais[y * lado + x]);
        if saia {
            normal[3] = (desce(x, y) / UNIDADE_DA_SAIA).ceil().min(127.0) as i8;
        }
        Vertice {
            grade: [s.coordenada(x) as u16, s.coordenada(y) as u16],
            altura: s.altura(x, y),
            normal,
        }
    };
    for p in 0..por_lado * por_lado {
        let x0 = p % por_lado * QUADRADOS_POR_PEDACO;
        let y0 = p / por_lado * QUADRADOS_POR_PEDACO;
        let x1 = (x0 + QUADRADOS_POR_PEDACO).min(s.quadrados);
        let y1 = (y0 + QUADRADOS_POR_PEDACO).min(s.quadrados);
        let (w, h) = (x1 - x0 + 1, y1 - y0 + 1);
        let base = vertices.len() as u32;
        let mut caixa = Caixa::VAZIA;
        for saia in [false, true] {
            for y in y0..=y1 {
                for x in x0..=x1 {
                    vertices.push(vertice(x, y, saia));
                    if !saia {
                        caixa.crescer(s.ponto(x, y));
                    }
                }
            }
        }
        bases.push((base, w, w * h));
        pedacos.push(Pedaco {
            quadrados: [x0, x1, y0, y1],
            caixa,
            indices: [0..0, 0..0, 0..0],
        });
    }

    let mut indices = Vec::new();
    for nivel in 0..NIVEIS {
        let passo = 1usize << nivel;
        for &p in ordem {
            let [x0, x1, y0, y1] = pedacos[p].quadrados;
            let (base, w, saia) = bases[p];
            let inicio = indices.len() as u32;
            let v = |x: usize, y: usize| base + ((y - y0) * w + (x - x0)) as u32;
            let xs = passos(x0, x1, passo);
            let ys = passos(y0, y1, passo);
            let cheio = |x: usize, y: usize, x2: usize, y2: usize| {
                (y..y2).all(|j| (x..x2).all(|i| s.quadrado_visivel(i, j)))
            };
            let algum = |x: usize, y: usize, x2: usize, y2: usize| {
                (y..y2).any(|j| (x..x2).any(|i| s.quadrado_visivel(i, j)))
            };
            for j in ys.windows(2) {
                for i in xs.windows(2) {
                    let (x, x2, y, y2) = (i[0], i[1], j[0], j[1]);
                    // Perto de buraco, o nível grosso volta aos quadrados finos.
                    if passo > 1 && !cheio(x, y, x2, y2) && !algum(x, y, x2, y2) {
                        continue;
                    }
                    let finos = passo == 1 || !cheio(x, y, x2, y2);
                    let (sx, sy) = if finos { (1, 1) } else { (x2 - x, y2 - y) };
                    for qy in (y..y2).step_by(sy) {
                        for qx in (x..x2).step_by(sx) {
                            if !s.quadrado_visivel(qx, qy) {
                                continue;
                            }
                            let (a, b) = (v(qx, qy), v(qx + sx, qy));
                            let (c, d) = (v(qx, qy + sy), v(qx + sx, qy + sy));
                            if s.corta_bc(qx, qy) {
                                indices.extend([a, b, c, b, d, c]);
                            } else {
                                indices.extend([a, d, c, a, b, d]);
                            }
                        }
                    }
                }
            }
            // Saia nas quatro beiras, visível dos dois lados.
            let mut saia_de = |a: u32, b: u32| {
                let (c, d) = (a + saia as u32, b + saia as u32);
                indices.extend([a, b, c, b, d, c, a, c, b, b, c, d]);
            };
            // Na beira de um buraco não há saia: ela apareceria por dentro dele como um
            // paredão riscado (o cliente anterior mostra o céu).
            let inteiro = |i: usize, j: usize| {
                i >= s.quadrados || j >= s.quadrados || s.quadrado_visivel(i, j)
            };
            for i in xs.windows(2) {
                for y in [y0, y1] {
                    let dos_dois_lados =
                        (i[0]..i[1]).all(|x| (y == 0 || inteiro(x, y - 1)) && inteiro(x, y));
                    if dos_dois_lados {
                        saia_de(v(i[0], y), v(i[1], y));
                    }
                }
            }
            for j in ys.windows(2) {
                for x in [x0, x1] {
                    let dos_dois_lados =
                        (j[0]..j[1]).all(|y| (x == 0 || inteiro(x - 1, y)) && inteiro(x, y));
                    if dos_dois_lados {
                        saia_de(v(x, j[0]), v(x, j[1]));
                    }
                }
            }
            pedacos[p].indices[nivel] = inicio..indices.len() as u32;
        }
    }
    Geometria {
        vertices,
        indices,
        pedacos,
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use crate::chao::superficie::testes::rampa;

    #[test]
    fn niveis_tem_menos_triangulos() {
        let s = Superficie::nova(&rampa(33));
        let g = gerar(&s, &[0, 1, 2, 3]);
        assert_eq!(g.pedacos.len(), 4);
        let n = |p: &Pedaco, i: usize| p.indices[i].len();
        let p = &g.pedacos[0];
        // 256 quadrados x 6 + saia de 16 trechos x 4 beiras x 12.
        assert_eq!(n(p, 0), 256 * 6 + 16 * 4 * 12);
        assert_eq!(n(p, 1), 64 * 6 + 8 * 4 * 12);
        assert_eq!(n(p, 2), 16 * 6 + 4 * 4 * 12);
    }

    #[test]
    fn saia_so_desce_o_que_o_nivel_grosso_abriria() {
        assert_eq!(fundo_da_saia(|i| i as f32 * 3.0, 5, 32), 0.0);
        let pico = |i: usize| if i == 5 { 2.0 } else { 0.0 };
        assert_eq!(fundo_da_saia(pico, 5, 32), 2.0);
        assert_eq!(fundo_da_saia(pico, 20, 32), 0.0);
    }

    #[test]
    fn beira_de_buraco_nao_tem_saia() {
        let mut t = rampa(33);
        // Só o quadrado (15, 0), encostado na divisa entre os pedaços 0 e 1, é buraco.
        let mut visivel = vec![u32::MAX; 33 * 33 / 32 + 1];
        let k = 15;
        visivel[k / 32] &= !(1 << (k % 32));
        t.visivel = Some(visivel);
        let g = gerar(&Superficie::nova(&t), &[0, 1, 2, 3]);
        // Pedaço 0 perde um quadrado e dois trechos de saia (leste e sul); o 1 perde o do oeste.
        assert_eq!(g.pedacos[0].indices[0].len(), 255 * 6 + (16 * 4 - 2) * 12);
        assert_eq!(g.pedacos[1].indices[0].len(), 256 * 6 + (16 * 4 - 1) * 12);
    }
}
