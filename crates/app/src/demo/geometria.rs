use placa::wgpu::{VertexBufferLayout, VertexStepMode, vertex_attr_array};

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct VerticeCubo {
    posicao: [f32; 3],
    normal: [f32; 3],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Instancia {
    posicao: [f32; 3],
    altura: f32,
    cor: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct VerticePainel {
    posicao: [f32; 3],
    uv: [f32; 2],
}

pub const CHAO: &[VertexBufferLayout<'static>] = &[VertexBufferLayout {
    array_stride: 12,
    step_mode: VertexStepMode::Vertex,
    attributes: &vertex_attr_array![0 => Float32x3],
}];

pub const CUBOS: &[VertexBufferLayout<'static>] = &[
    VertexBufferLayout {
        array_stride: size_of::<VerticeCubo>() as u64,
        step_mode: VertexStepMode::Vertex,
        attributes: &vertex_attr_array![0 => Float32x3, 1 => Float32x3],
    },
    VertexBufferLayout {
        array_stride: size_of::<Instancia>() as u64,
        step_mode: VertexStepMode::Instance,
        attributes: &vertex_attr_array![2 => Float32x3, 3 => Float32, 4 => Float32x4],
    },
];

pub const PAINEL: &[VertexBufferLayout<'static>] = &[VertexBufferLayout {
    array_stride: size_of::<VerticePainel>() as u64,
    step_mode: VertexStepMode::Vertex,
    attributes: &vertex_attr_array![0 => Float32x3, 1 => Float32x2],
}];

/// Faces vistas de fora no sentido anti-horário.
const FACE: [u32; 6] = [0, 1, 2, 0, 2, 3];

pub fn chao() -> ([[f32; 3]; 4], [u32; 6]) {
    let m = 24.0;
    (
        [[-m, 0.0, m], [m, 0.0, m], [m, 0.0, -m], [-m, 0.0, -m]],
        FACE,
    )
}

/// Cubo de lado 1 apoiado em y = 0.
pub fn cubo() -> (Vec<VerticeCubo>, Vec<u32>) {
    // normal, direita, cima
    let faces: [[[f32; 3]; 3]; 6] = [
        [[0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
        [[0.0, 0.0, -1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
        [[1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]],
        [[-1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, 1.0, 0.0]],
        [[0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]],
        [[0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]],
    ];
    let mut vertices = Vec::with_capacity(24);
    let mut indices = Vec::with_capacity(36);
    for [n, d, c] in faces {
        let base = vertices.len() as u32;
        for (u, v) in [(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)] {
            let mut p: [f32; 3] = std::array::from_fn(|i| 0.5 * n[i] + u * d[i] + v * c[i]);
            p[1] += 0.5;
            vertices.push(VerticeCubo {
                posicao: p,
                normal: n,
            });
        }
        indices.extend(FACE.map(|i| base + i));
    }
    (vertices, indices)
}

/// Grade de cubos com o meio livre para o painel.
pub fn instancias() -> Vec<Instancia> {
    let mut saida = Vec::new();
    for ix in -10..=10i32 {
        for iz in -10..=10i32 {
            if ix.abs() <= 3 && iz.abs() <= 3 {
                continue;
            }
            let semente = (ix * 37 + iz * 101).rem_euclid(17) as f32 / 16.0;
            saida.push(Instancia {
                posicao: [ix as f32 * 1.8, 0.0, iz as f32 * 1.8],
                altura: 0.4 + 1.6 * semente,
                cor: [0.15 + 0.5 * semente, 0.35, 0.6 - 0.45 * semente, 1.0],
            });
        }
    }
    saida
}

pub fn painel() -> ([VerticePainel; 4], [u32; 6]) {
    let v = |x, y, u, w| VerticePainel {
        posicao: [x, y, 0.0],
        uv: [u, w],
    };
    (
        [
            v(-3.0, 0.2, 0.0, 1.0),
            v(3.0, 0.2, 1.0, 1.0),
            v(3.0, 6.2, 1.0, 0.0),
            v(-3.0, 6.2, 0.0, 0.0),
        ],
        FACE,
    )
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn centenas_de_cubos() {
        assert_eq!(instancias().len(), 441 - 49);
    }

    #[test]
    fn faces_viradas_para_fora() {
        let (v, i) = cubo();
        for t in i.as_chunks::<3>().0 {
            let p = |k: usize| glam::Vec3::from(v[t[k] as usize].posicao);
            let normal = glam::Vec3::from(v[t[0] as usize].normal);
            assert!((p(1) - p(0)).cross(p(2) - p(0)).dot(normal) > 0.0);
        }
    }
}
