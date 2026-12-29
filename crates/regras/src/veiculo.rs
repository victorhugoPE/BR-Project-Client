//! Barcos: matemática do navio e do passageiro (cliente anterior `vehicle-math.js`). Unidades L2 e
//! ângulos em 65536 por volta.
use glam::DVec3;
use std::collections::HashMap;
use std::f64::consts::TAU;

const VOLTA: f64 = 65536.0;
const QUARTO: f64 = 16384.0;
pub const ERGUE_PASSAGEIRO: f64 = 10.0;
const BALANCO: f64 = 4.0;
const PERIODO_DO_BALANCO_S: f64 = 6.0;
const LADRILHO: f64 = 100.0;
/// Componente vertical mínima da normal de um piso (cliente anterior `raycastDeck`: 0,6).
const PARA_CIMA: f64 = 0.6;

#[must_use]
pub fn dar_a_volta(u: f64) -> f64 {
    u.rem_euclid(VOLTA)
}

/// Menor diferença com sinal `b - a`, em (-32768, 32768].
#[must_use]
pub fn diferenca(a: f64, b: f64) -> f64 {
    let d = dar_a_volta(b - a);
    if d > VOLTA / 2.0 { d - VOLTA } else { d }
}

#[must_use]
pub fn girar_z(x: f64, y: f64, unidades: f64) -> (f64, f64) {
    let (s, c) = (unidades * TAU / VOLTA).sin_cos();
    (x * c - y * s, x * s + y * c)
}

/// Guinada do casco para o rumo do pacote.
#[must_use]
pub fn guinada(rumo: f64) -> f64 {
    rumo + QUARTO
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Barco {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub rumo: f64,
    pub velocidade: f64,
    pub giro_por_s: f64,
    /// Destino da viagem em curso.
    pub destino: Option<(f64, f64)>,
}

impl Barco {
    /// Balanço parado: ±4 em 6 s.
    #[must_use]
    pub fn balanco(&self, agora: f64) -> f64 {
        if self.destino.is_some() {
            return 0.0;
        }
        BALANCO * (TAU * agora.rem_euclid(PERIODO_DO_BALANCO_S) / PERIODO_DO_BALANCO_S).sin()
    }

    /// Ponto do barco no mundo (`OnGetOnVehicle`).
    #[must_use]
    pub fn para_o_mundo(&self, rel: [f64; 3], balanco: f64) -> [f64; 3] {
        let (x, y) = girar_z(rel[0], rel[1], guinada(self.rumo));
        [
            self.x + x,
            self.y + y,
            self.z + rel[2] + ERGUE_PASSAGEIRO + balanco,
        ]
    }

    #[must_use]
    pub fn para_o_barco(&self, p: [f64; 3], balanco: f64) -> [f64; 3] {
        let (x, y) = girar_z(p[0] - self.x, p[1] - self.y, -guinada(self.rumo));
        [x, y, p[2] - self.z - ERGUE_PASSAGEIRO - balanco]
    }

    /// Um `PassengerShip.Tick`.
    pub fn passo(&mut self, dt: f64) {
        let Some((tx, ty)) = self.destino.filter(|_| self.velocidade > 0.0) else {
            return;
        };
        let (dx, dy) = (tx - self.x, ty - self.y);
        let dist = dx.hypot(dy);
        let anda = self.velocidade * dt;
        if dist > 1.0 {
            // O eixo -Y do casco aponta para o destino.
            let quer = dar_a_volta(dx.atan2(-dy) / TAU * VOLTA - QUARTO);
            let d = diferenca(self.rumo, quer);
            let maximo = self.giro_por_s.max(0.0) * dt;
            self.rumo = dar_a_volta(self.rumo + d.signum() * d.abs().min(maximo));
        }
        if dist <= anda {
            (self.x, self.y, self.destino) = (tx, ty, None);
            return;
        }
        let (fx, fy) = girar_z(0.0, -1.0, guinada(self.rumo));
        self.x += fx * anda;
        self.y += fy * anda;
    }
}

/// Triângulos virados para cima do convés (casco), em hash por ladrilho.
#[derive(Debug, Clone, Default)]
pub struct Conves {
    tris: Vec<f64>,
    ladrilhos: HashMap<(i64, i64), Vec<usize>>,
}

impl Conves {
    /// `tris`: `[x, y, z] * 3` por triângulo, no espaço do barco (`ship_l01_deck.json`).
    #[must_use]
    pub fn novo(tris: Vec<f64>) -> Self {
        let mut ladrilhos: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
        for (i, t) in tris.as_chunks::<9>().0.iter().enumerate() {
            let faixa = |a: usize| {
                let v = [t[a], t[a + 3], t[a + 6]];
                let (min, max) = v
                    .iter()
                    .fold((f64::MAX, f64::MIN), |m, v| (m.0.min(*v), m.1.max(*v)));
                (
                    (min / LADRILHO).floor() as i64,
                    (max / LADRILHO).floor() as i64,
                )
            };
            let ((x0, x1), (y0, y1)) = (faixa(0), faixa(1));
            for x in x0..=x1 {
                for y in y0..=y1 {
                    ladrilhos.entry((x, y)).or_default().push(i * 9);
                }
            }
        }
        Self { tris, ladrilhos }
    }

    /// Primeiro triângulo virado para cima que o raio atinge pela frente (cliente anterior `raycastDeck`):
    /// parâmetro do raio e ponto, no espaço do barco.
    #[must_use]
    pub fn raio(&self, o: [f64; 3], d: [f64; 3]) -> Option<(f64, [f64; 3])> {
        let (o, d) = (DVec3::from(o), DVec3::from(d));
        let mut melhor: Option<f64> = None;
        for t in self.tris.as_chunks::<9>().0 {
            let [a, b, c] = [0, 3, 6].map(|i| DVec3::new(t[i], t[i + 1], t[i + 2]));
            let (e1, e2) = (b - a, c - a);
            let n = e1.cross(e2);
            // Parede não vale, nem o convés visto por baixo.
            if n.z < PARA_CIMA * n.length() || d.dot(n) >= 0.0 {
                continue;
            }
            let p = d.cross(e2);
            let det = e1.dot(p);
            if det.abs() < 1e-12 {
                continue;
            }
            let s = o - a;
            let q = s.cross(e1);
            let (u, v) = (s.dot(p) / det, d.dot(q) / det);
            let k = e2.dot(q) / det;
            if u >= 0.0 && v >= 0.0 && u + v <= 1.0 && k >= 0.0 && melhor.is_none_or(|m| k < m) {
                melhor = Some(k);
            }
        }
        melhor.map(|k| (k, (o + d * k).to_array()))
    }

    /// Superfície mais alta em `(x, y)` que não passe de `referencia + subida`.
    #[must_use]
    pub fn altura(&self, x: f64, y: f64, referencia: f64, subida: f64) -> Option<f64> {
        let chave = ((x / LADRILHO).floor() as i64, (y / LADRILHO).floor() as i64);
        let mut melhor: Option<f64> = None;
        for &i in self.ladrilhos.get(&chave)? {
            let Some(&[ax, ay, az, bx, by, bz, cx, cy, cz]) = self.tris[i..].first_chunk::<9>()
            else {
                continue;
            };
            let den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
            if den.abs() < 1e-9 {
                continue;
            }
            let l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den;
            let l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
            let l3 = 1.0 - l1 - l2;
            if l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6 {
                continue;
            }
            let z = l1 * az + l2 * bz + l3 * cz;
            if z <= referencia + subida && melhor.is_none_or(|m| z > m) {
                melhor = Some(z);
            }
        }
        melhor
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn mundo_e_barco_sao_inversos() {
        let b = Barco {
            x: 100.0,
            y: 200.0,
            z: -50.0,
            rumo: 12345.0,
            ..Barco::default()
        };
        let rel = [30.0, -40.0, 5.0];
        let volta = b.para_o_barco(b.para_o_mundo(rel, 2.0), 2.0);
        for (a, b) in rel.iter().zip(volta) {
            assert!((a - b).abs() < 1e-9);
        }
    }

    #[test]
    fn conves_com_dois_andares() {
        let tri = |z: f64| [0.0, 0.0, z, 100.0, 0.0, z, 0.0, 100.0, z];
        let c = Conves::novo([tri(10.0), tri(200.0)].concat());
        assert_eq!(c.altura(10.0, 10.0, 20.0, 40.0), Some(10.0));
        assert_eq!(c.altura(10.0, 10.0, 190.0, 40.0), Some(200.0));
        assert_eq!(c.altura(90.0, 90.0, 190.0, 40.0), None);
    }
}
