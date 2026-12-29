//! Amostragem de clipes e matrizes dos ossos, sem alocar.
use glam::{Affine3A, Quat, Vec3};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Trs {
    pub posicao: Vec3,
    pub giro: Quat,
    pub escala: Vec3,
}

impl Trs {
    #[must_use]
    pub fn matriz(&self) -> Affine3A {
        Affine3A::from_scale_rotation_translation(self.escala, self.giro, self.posicao)
    }

    /// Mistura como o `AnimationMixer`: `peso` é o do destino.
    #[must_use]
    pub fn misturar(&self, destino: &Trs, peso: f32) -> Trs {
        Trs {
            posicao: self.posicao.lerp(destino.posicao, peso),
            giro: self.giro.slerp(destino.giro, peso),
            escala: self.escala.lerp(destino.escala, peso),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Chaves {
    Posicao(Vec<Vec3>),
    Giro(Vec<Quat>),
    Escala(Vec<Vec3>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Trilha {
    pub no: usize,
    pub tempos: Vec<f32>,
    pub chaves: Chaves,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Clipe {
    pub duracao: f32,
    pub trilhas: Vec<Trilha>,
}

/// Índices das duas chaves e a fração entre elas, presa nas pontas.
fn intervalo_de_chaves(tempos: &[f32], t: f32) -> (usize, usize, f32) {
    let depois = tempos.partition_point(|&k| k <= t);
    if depois == 0 {
        return (0, 0, 0.0);
    }
    if depois >= tempos.len() {
        let fim = tempos.len() - 1;
        return (fim, fim, 0.0);
    }
    let (a, b) = (depois - 1, depois);
    let passo = tempos[b] - tempos[a];
    let f = if passo > 0.0 {
        (t - tempos[a]) / passo
    } else {
        0.0
    };
    (a, b, f)
}

impl Clipe {
    /// Escreve sobre `locais` (que já contém o repouso) o que o clipe anima no instante `t`.
    pub fn amostrar(&self, t: f32, locais: &mut [Trs]) {
        for trilha in &self.trilhas {
            let Some(local) = locais.get_mut(trilha.no) else {
                continue;
            };
            if trilha.tempos.is_empty() {
                continue;
            }
            let (a, b, f) = intervalo_de_chaves(&trilha.tempos, t);
            match &trilha.chaves {
                Chaves::Posicao(v) => local.posicao = v[a].lerp(v[b], f),
                Chaves::Escala(v) => local.escala = v[a].lerp(v[b], f),
                Chaves::Giro(v) => local.giro = v[a].slerp(v[b], f),
            }
        }
    }
}

/// Matrizes globais; o pai vem sempre antes do filho.
pub fn globais(pais: &[Option<usize>], locais: &[Trs], saida: &mut Vec<Affine3A>) {
    saida.clear();
    for (i, local) in locais.iter().enumerate() {
        let m = local.matriz();
        let global = match pais.get(i).copied().flatten() {
            Some(p) if p < i => saida[p] * m,
            _ => m,
        };
        saida.push(global);
    }
}

/// Osso na placa: as três primeiras linhas de uma matriz 4x4.
pub type Osso = [[f32; 4]; 3];

#[must_use]
pub fn linhas(m: &Affine3A) -> Osso {
    let x = m.matrix3.x_axis;
    let y = m.matrix3.y_axis;
    let z = m.matrix3.z_axis;
    let t = m.translation;
    [
        [x.x, y.x, z.x, t.x],
        [x.y, y.y, z.y, t.y],
        [x.z, y.z, z.z, t.z],
    ]
}

pub const IDENTIDADE: Osso = [
    [1.0, 0.0, 0.0, 0.0],
    [0.0, 1.0, 0.0, 0.0],
    [0.0, 0.0, 1.0, 0.0],
];

#[cfg(test)]
mod testes {
    use super::*;

    fn repouso() -> Trs {
        Trs {
            posicao: Vec3::ZERO,
            giro: Quat::IDENTITY,
            escala: Vec3::ONE,
        }
    }

    #[test]
    fn interpola_e_prende_nas_pontas() {
        let clipe = Clipe {
            duracao: 1.0,
            trilhas: vec![Trilha {
                no: 0,
                tempos: vec![0.0, 1.0],
                chaves: Chaves::Posicao(vec![Vec3::ZERO, Vec3::X * 2.0]),
            }],
        };
        let mut locais = [repouso()];
        clipe.amostrar(0.25, &mut locais);
        assert_eq!(locais[0].posicao.x, 0.5);
        clipe.amostrar(9.0, &mut locais);
        assert_eq!(locais[0].posicao.x, 2.0);
        clipe.amostrar(-1.0, &mut locais);
        assert_eq!(locais[0].posicao.x, 0.0);
    }

    #[test]
    fn hierarquia_e_linhas() {
        let mut pai = repouso();
        pai.posicao = Vec3::Y;
        pai.giro = Quat::from_rotation_y(std::f32::consts::FRAC_PI_2);
        let mut filho = repouso();
        filho.posicao = Vec3::X;
        let mut g = Vec::new();
        globais(&[None, Some(0)], &[pai, filho], &mut g);
        let p = g[1].transform_point3(Vec3::ZERO);
        assert!(p.abs_diff_eq(Vec3::new(0.0, 1.0, -1.0), 1e-5));
        let l = linhas(&g[1]);
        assert!((l[2][3] + 1.0).abs() < 1e-5);
    }
}
