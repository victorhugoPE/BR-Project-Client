//! A grade do chão como o cliente anterior a monta (`terrain-surface.js`): alturas, bordas do vizinho,
//! buracos, diagonal de cada quadrado e a amostragem sobre os triângulos.
use crate::entrada::Terreno;
use contratos::medidas::L2_PARA_M;
use glam::Vec3;

/// Vértices vão de 0 a `quadrados` nos dois eixos.
pub struct Superficie {
    pub quadrados: usize,
    pub(super) origem: [f32; 2],
    pub espacamento: f32,
    /// Onde a última fileira de vértices cai, em quadrados (`gridVertexCoordinate`).
    pub(super) divisa: usize,
    /// `(quadrados + 1)²` alturas em metros; NaN onde não há vértice.
    pub(super) alturas: Vec<f32>,
    pub(super) visivel: Vec<bool>,
    pub(super) bc: Vec<bool>,
}

fn bit(palavras: Option<&Vec<u32>>, i: usize) -> bool {
    palavras
        .and_then(|p| p.get(i / 32))
        .is_none_or(|w| (w >> (i % 32)) & 1 == 1)
}

#[must_use]
pub fn amostra_crua(t: &Terreno, x: usize, y: usize) -> u16 {
    let i = (y * t.lado + x) * 2;
    t.alturas
        .get(i..i + 2)
        .and_then(|b| b.try_into().ok())
        .map_or(32768, u16::from_le_bytes)
}

/// Altura L2 de uma amostra crua.
#[must_use]
pub fn altura_l2(t: &Terreno, amostra: u16) -> f32 {
    match t.transformacao {
        Some(tr) => (f32::from(amostra) - tr.origem_z) * tr.escala_z,
        None => t.origem[2] + (f32::from(amostra) - 32768.0) * t.escala_altura,
    }
}

impl Superficie {
    #[must_use]
    pub fn nova(t: &Terreno) -> Self {
        let g = t.lado;
        let tem_bordas = t.bordas.leste.is_some() || t.bordas.sul.is_some();
        // Sem bordas, a última fileira é esticada até a divisa (como no cliente anterior).
        let quadrados = if tem_bordas { g } else { g - 1 };
        let lado = quadrados + 1;
        let mut alturas = vec![f32::NAN; lado * lado];
        for y in 0..lado {
            for x in 0..lado {
                let z = if x < g && y < g {
                    Some(altura_l2(t, amostra_crua(t, x, y)))
                } else if x == g && y < g {
                    t.bordas.leste.as_ref().and_then(|v| v.get(y).copied())
                } else if y == g && x < g {
                    t.bordas.sul.as_ref().and_then(|v| v.get(x).copied())
                } else {
                    t.bordas.sudeste
                };
                if let Some(z) = z {
                    alturas[y * lado + x] = z * L2_PARA_M;
                }
            }
        }
        let existe = |x: usize, y: usize| !alturas[y * lado + x].is_nan();
        let mut visivel = vec![false; quadrados * quadrados];
        let mut bc = vec![true; quadrados * quadrados];
        for y in 0..quadrados {
            for x in 0..quadrados {
                let i = y * quadrados + x;
                let interno = x < g - 1 && y < g - 1;
                visivel[i] = existe(x, y)
                    && existe(x + 1, y)
                    && existe(x, y + 1)
                    && existe(x + 1, y + 1)
                    && (!interno || bit(t.visivel.as_ref(), y * g + x));
                if x < g && y < g {
                    bc[i] = bit(t.diagonal_bc.as_ref(), y * g + x);
                }
            }
        }
        Self {
            quadrados,
            origem: [t.origem[0], t.origem[1]],
            espacamento: t.espacamento,
            divisa: if tem_bordas { quadrados } else { g },
            alturas,
            visivel,
            bc,
        }
    }

    #[must_use]
    pub fn origem_m(&self) -> [f32; 2] {
        [self.origem[0] * L2_PARA_M, self.origem[1] * L2_PARA_M]
    }

    #[must_use]
    pub fn passo_m(&self) -> f32 {
        self.espacamento * L2_PARA_M
    }

    /// Altura do vértice em metros (0 onde não há).
    #[must_use]
    pub fn altura(&self, x: usize, y: usize) -> f32 {
        let h = self.alturas[y * (self.quadrados + 1) + x];
        if h.is_nan() { 0.0 } else { h }
    }

    /// Posição do vértice `i` na grade, em quadrados do mapa.
    #[must_use]
    pub fn coordenada(&self, i: usize) -> usize {
        if i == self.quadrados { self.divisa } else { i }
    }

    #[must_use]
    pub fn ponto(&self, x: usize, y: usize) -> Vec3 {
        let o = self.origem_m();
        Vec3::new(
            o[0] + self.coordenada(x) as f32 * self.passo_m(),
            self.altura(x, y),
            -(o[1] + self.coordenada(y) as f32 * self.passo_m()),
        )
    }

    #[must_use]
    pub fn quadrado_visivel(&self, x: usize, y: usize) -> bool {
        x < self.quadrados && y < self.quadrados && self.visivel[y * self.quadrados + x]
    }

    #[must_use]
    pub fn corta_bc(&self, x: usize, y: usize) -> bool {
        self.bc[y * self.quadrados + x]
    }

    /// Normais por vértice, ponderadas pela área (`computeVertexNormals`).
    #[must_use]
    pub fn normais(&self) -> Vec<Vec3> {
        let lado = self.quadrados + 1;
        let mut n = vec![Vec3::ZERO; lado * lado];
        for y in 0..self.quadrados {
            for x in 0..self.quadrados {
                if !self.quadrado_visivel(x, y) {
                    continue;
                }
                let (a, b) = (y * lado + x, y * lado + x + 1);
                let (c, d) = (a + lado, b + lado);
                let tris = if self.corta_bc(x, y) {
                    [[a, b, c], [b, d, c]]
                } else {
                    [[a, d, c], [a, b, d]]
                };
                for t in tris {
                    let p = t.map(|i| self.ponto(i % lado, i / lado));
                    let face = (p[1] - p[0]).cross(p[2] - p[0]);
                    for i in t {
                        n[i] += face;
                    }
                }
            }
        }
        for v in &mut n {
            *v = v.try_normalize().unwrap_or(Vec3::Y);
        }
        n
    }

    /// Altura do chão desenhado em `(x, z)` da cena; `None` fora do mapa ou em buraco.
    #[must_use]
    pub fn amostrar(&self, x: f32, z: f32) -> Option<f32> {
        let o = self.origem_m();
        let fx = (x - o[0]) / self.passo_m();
        let fy = (-z - o[1]) / self.passo_m();
        let q = self.divisa as f32;
        if !(0.0..=q).contains(&fx) || !(0.0..=q).contains(&fy) {
            return None;
        }
        let cx = (fx.floor() as usize).min(self.quadrados - 1);
        let cy = (fy.floor() as usize).min(self.quadrados - 1);
        if !self.quadrado_visivel(cx, cy) {
            return None;
        }
        // O último quadrado esticado tem o dobro da largura.
        let fracao = |f: f32, c: usize| {
            let largura = self.coordenada(c + 1) - c;
            (f - c as f32) / largura as f32
        };
        let (tx, ty) = (fracao(fx, cx), fracao(fy, cy));
        let [a, b, c, d] =
            [(0, 0), (1, 0), (0, 1), (1, 1)].map(|(i, j)| self.altura(cx + i, cy + j));
        Some(if !self.corta_bc(cx, cy) {
            if tx >= ty {
                a * (1.0 - tx) + b * (tx - ty) + d * ty
            } else {
                a * (1.0 - ty) + d * tx + c * (ty - tx)
            }
        } else if tx + ty <= 1.0 {
            a * (1.0 - tx - ty) + b * tx + c * ty
        } else {
            b * (1.0 - ty) + d * (tx + ty - 1.0) + c * (1.0 - tx)
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
pub(crate) mod testes {
    use super::*;
    use crate::entrada::Bordas;

    /// 3x3 amostras, uma rampa em x.
    pub(crate) fn rampa(lado: usize) -> Terreno {
        let alturas: Vec<u8> = (0..lado * lado)
            .flat_map(|i| (32768 + (i % lado) as u16 * 100).to_le_bytes())
            .collect();
        Terreno {
            lado,
            origem: [0.0, 0.0, 0.0],
            espacamento: 100.0,
            escala_altura: 1.0,
            alturas: alturas.into(),
            bordas: Bordas::default(),
            visivel: None,
            diagonal_bc: None,
            transformacao: None,
        }
    }

    #[test]
    fn amostra_sobre_o_triangulo() {
        let s = Superficie::nova(&rampa(3));
        assert_eq!(s.quadrados, 2);
        // Como no cliente anterior: o espaçamento é o do mapa e só a última fileira vai até a divisa.
        assert_eq!(s.ponto(1, 0).x, 1.0);
        assert_eq!(s.ponto(2, 0).x, 3.0);
        assert!((s.amostrar(0.75, -0.1).unwrap() - 0.75).abs() < 1e-5);
        assert!((s.amostrar(2.0, -0.1).unwrap() - 1.5).abs() < 1e-5);
        assert_eq!(s.amostrar(-1.0, 0.0), None);
    }

    #[test]
    fn bordas_acrescentam_uma_fileira_e_buraco_some() {
        let mut t = rampa(3);
        t.bordas.leste = Some(vec![300.0; 3]);
        t.bordas.sul = Some(vec![0.0, 100.0, 200.0]);
        t.bordas.sudeste = Some(300.0);
        t.visivel = Some(vec![!1]);
        let s = Superficie::nova(&t);
        assert_eq!(s.quadrados, 3);
        assert!(!s.quadrado_visivel(0, 0) && s.quadrado_visivel(2, 2));
        assert_eq!(s.amostrar(0.1, -0.1), None);
        assert!((s.altura(3, 1) - 3.0).abs() < 1e-5);
    }

    #[test]
    fn normais_da_rampa() {
        let n = Superficie::nova(&rampa(3)).normais();
        assert!(n[0].x < 0.0 && n[0].y > 0.0 && n[0].z.abs() < 1e-5);
    }
}
