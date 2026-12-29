//! Onde nasce cada tufo (`decolayers-gen.js`), conta por conta igual ao cliente anterior.
use crate::chao::superficie::{Superficie, altura_l2, amostra_crua};
use crate::entrada::{Grama, Terreno};
use bytemuck::{Pod, Zeroable};
use contratos::medidas::l2_para_cena;
use std::collections::BTreeMap;

pub const CELULA_L2: f32 = 4800.0;
const SETOR: usize = 16;

/// Um tufo pronto: posição em cena, giro, escala (x, y, z da cena) e normal do chão.
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct Tufo {
    pub posicao: [f32; 3],
    pub giro: f32,
    pub escala: [f32; 3],
    pub normal: [f32; 3],
}

#[derive(Debug, Clone, Copy)]
pub struct Perfil {
    pub densidade: f32,
    pub distancia: f32,
    pub teto: f32,
}

pub const CELULAR: Perfil = Perfil {
    densidade: 0.4,
    distancia: 0.6,
    teto: 15_000.0,
};
pub const COMPUTADOR: Perfil = Perfil {
    densidade: 1.0,
    distancia: 1.0,
    teto: 250_000.0,
};

/// `appSRand` do UE2.
struct Sorteio(u32);

impl Sorteio {
    fn um(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(196_314_165).wrapping_add(907_633_515);
        f64::from(self.0 & 0x7f_ffff) / 8_388_608.0
    }

    fn entre(&mut self, [a, b]: [f32; 2]) -> f64 {
        f64::from(a) + f64::from(b - a) * self.um()
    }
}

fn hash(a: u32, b: u32) -> f64 {
    let mut h = (a ^ 0x9E37_79B9).wrapping_mul(0x85EB_CA6B)
        ^ b.wrapping_add(0x7F4A_7C15).wrapping_mul(0xC2B2_AE35);
    h ^= h >> 16;
    h = h.wrapping_mul(0x7FEB_352D);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846C_A68B);
    h ^= h >> 16;
    f64::from(h) / 4_294_967_296.0
}

/// Fração que fica depois do ralear do aparelho e do teto.
#[must_use]
pub fn fracao(g: &Grama, perfil: Perfil) -> f64 {
    let lado = g.lado;
    let esperado: f64 = g
        .camadas
        .iter()
        .map(|c| {
            let media = f64::from(c.multiplicador[0] + c.multiplicador[1]) / 2.0;
            let plano = g
                .densidade
                .get(c.deslocamento..c.deslocamento + lado * lado);
            let soma: f64 = plano.map_or(0.0, |p| {
                (0..lado - 1)
                    .flat_map(|y| (0..lado - 1).map(move |x| (x, y)))
                    .map(|(x, y)| (f64::from(p[y * lado + x]) / 255.0 * media).min(1.0))
                    .sum()
            });
            soma * f64::from(c.max_por_quadrado)
        })
        .sum();
    let (densidade, teto) = (f64::from(perfil.densidade), f64::from(perfil.teto));
    let pelo_teto = if esperado * densidade > teto {
        teto / (esperado * densidade)
    } else {
        1.0
    };
    (densidade * pelo_teto).clamp(0.0, 1.0)
}

struct Chao<'a> {
    t: &'a Terreno,
    s: &'a Superficie,
}

impl Chao<'_> {
    fn z(&self, x: usize, y: usize) -> f32 {
        let g = self.t.lado - 1;
        altura_l2(self.t, amostra_crua(self.t, x.min(g), y.min(g)))
    }

    /// Altura crua do terreno no ponto do quadrado, pela diagonal dele.
    fn altura(&self, x: usize, y: usize, fx: f32, fy: f32) -> f32 {
        let (a, b) = (self.z(x, y), self.z(x + 1, y));
        let (c, d) = (self.z(x, y + 1), self.z(x + 1, y + 1));
        if !self.s.corta_bc(x, y) {
            if fx >= fy {
                a * (1.0 - fx) + b * (fx - fy) + d * fy
            } else {
                a * (1.0 - fy) + d * fx + c * (fy - fx)
            }
        } else if fx + fy <= 1.0 {
            a * (1.0 - fx - fy) + b * fx + c * fy
        } else {
            b * (1.0 - fy) + d * (fx + fy - 1.0) + c * (1.0 - fx)
        }
    }

    /// Normal (eixos da cena) das quatro quinas, misturada.
    fn normal(&self, x: usize, y: usize, fx: f32, fy: f32, escala: [f32; 3]) -> [f32; 3] {
        let mut n = [0.0f32; 3];
        for (i, j, peso) in [
            (x, y, (1.0 - fx) * (1.0 - fy)),
            (x + 1, y, fx * (1.0 - fy)),
            (x, y + 1, (1.0 - fx) * fy),
            (x + 1, y + 1, fx * fy),
        ] {
            let dx = (self.z(i + 1, j) - self.z(i.saturating_sub(1), j)) / (2.0 * escala[0]);
            let dy = (self.z(i, j + 1) - self.z(i, j.saturating_sub(1))) / (2.0 * escala[1]);
            let k = peso / (dx * dx + dy * dy + 1.0).sqrt();
            n[0] -= dx * k;
            n[1] -= dy * k;
            n[2] += k;
        }
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-6);
        [n[0] / l, n[2] / l, -n[1] / l]
    }
}

/// Célula de 48 m -> tufos de uma camada.
pub type Celulas = BTreeMap<(i32, i32), Vec<Tufo>>;

/// Espalha uma camada como o UE2: um sorteio por camada e setor de 16x16 quadrados.
#[must_use]
pub fn camada(g: &Grama, t: &Terreno, s: &Superficie, indice: usize, fracao: f64) -> Celulas {
    let mut celulas = Celulas::new();
    let lado = g.lado;
    let Some(c) = g.camadas.get(indice) else {
        return celulas;
    };
    let Some(plano) = g
        .densidade
        .get(c.deslocamento..c.deslocamento + lado * lado)
    else {
        return celulas;
    };
    let chao = Chao { t, s };
    let quadrados = lado - 1;
    let setores = quadrados.div_ceil(SETOR);
    let mut oferecidos = 0u32;
    for sy in 0..setores {
        for sx in 0..setores {
            let mut r = Sorteio((c.semente + (sy * setores + sx) as i64) as u32);
            for y in sy * SETOR..quadrados.min((sy + 1) * SETOR) {
                for x in sx * SETOR..quadrados.min((sx + 1) * SETOR) {
                    let visivel = s.quadrado_visivel(x, y);
                    if !visivel && !c.em_chao_invisivel {
                        continue;
                    }
                    let peso = f64::from(plano[y * lado + x]) / 255.0;
                    for _ in 0..c.max_por_quadrado {
                        let dado = r.um();
                        if dado >= r.entre(c.multiplicador) * peso {
                            continue;
                        }
                        let fx = r.um() as f32;
                        let fy = (1.0 - r.um()) as f32;
                        let giro = if c.giro_sorteado {
                            (r.um() * 65535.0).trunc() as f32
                        } else {
                            0.0
                        };
                        let [ex, ey, ez] = c.escala.map(|e| r.entre(e) as f32);
                        let id = oferecidos;
                        oferecidos += 1;
                        if fracao < 1.0 && hash(c.indice as u32, id) >= fracao {
                            continue;
                        }
                        if x >= s.quadrados || y >= s.quadrados {
                            continue;
                        }
                        let l2 = [
                            g.posicao[0] + (x as f32 + fx - lado as f32 / 2.0) * g.escala[0],
                            g.posicao[1] + (y as f32 + fy - lado as f32 / 2.0) * g.escala[1],
                            chao.altura(x, y, fx, fy),
                        ];
                        let chave = (
                            (l2[0] / CELULA_L2).floor() as i32,
                            (l2[1] / CELULA_L2).floor() as i32,
                        );
                        celulas.entry(chave).or_default().push(Tufo {
                            posicao: l2_para_cena(l2[0], l2[1], l2[2]).to_array(),
                            giro: giro * std::f32::consts::PI / 32768.0,
                            // Convenção dos objetos: (sx, sz, sy).
                            escala: [ex, ez, ey],
                            normal: chao.normal(x, y, fx, fy, g.escala),
                        });
                    }
                }
            }
        }
    }
    celulas
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn mesmo_sorteio_do_ue2() {
        let mut r = Sorteio(0);
        assert!((r.um() - f64::from(907_633_515u32 & 0x7f_ffff) / 8_388_608.0).abs() < 1e-12);
    }
}
