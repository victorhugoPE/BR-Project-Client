//! O ruído do piso novo, feito uma vez ao abrir: 512 x 512, repete a cada [`PERIODO_M`]. Ler uma
//! textura sai muito mais barato que calcular o ruído em cada ponto da tela.
use crate::entrada::{Formato, Imagem};
use crate::textura::niveis;
use wgpu::util::DeviceExt;

const LADO: u32 = 512;
/// Metros até as manchas se repetirem (`piso.wgsl` usa o mesmo número).
#[cfg(test)]
const PERIODO_M: f32 = 256.0;
/// Manchas grandes, médias e pequenas: células por período e peso.
const MANCHAS: [(u32, f32); 3] = [(18, 0.45), (58, 0.35), (180, 0.2)];
/// Células do tremor das bordas entre camadas.
const TREMOR: u32 = 128;

fn sorteio(x: u32, y: u32, semente: u32) -> f32 {
    let mut h = x.wrapping_mul(0x9E37_79B1)
        ^ y.wrapping_mul(0x85EB_CA77)
        ^ semente.wrapping_mul(0xC2B2_AE3D);
    h = (h ^ (h >> 15)).wrapping_mul(0x2C1B_3C6D);
    h = (h ^ (h >> 12)).wrapping_mul(0x297A_2D39);
    ((h ^ (h >> 15)) >> 8) as f32 / 16_777_215.0
}

/// Ruído de `celulas` por lado, que emenda nas bordas.
fn ruido(x: u32, y: u32, celulas: u32, semente: u32) -> f32 {
    let eixo = |v: u32| {
        let p = (v as f32 + 0.5) / LADO as f32 * celulas as f32;
        let f = p.fract();
        let i = p as u32;
        (i % celulas, (i + 1) % celulas, f * f * (3.0 - 2.0 * f))
    };
    let ((x0, x1, u), (y0, y1, v)) = (eixo(x), eixo(y));
    let linha = |y| {
        let (a, b) = (sorteio(x0, y, semente), sorteio(x1, y, semente));
        a + (b - a) * u
    };
    let (a, b) = (linha(y0), linha(y1));
    a + (b - a) * v
}

/// R: manchas de tom; G e B: tremor em x e y.
fn imagem() -> Imagem {
    let mut pontos = Vec::with_capacity((LADO * LADO * 4) as usize);
    for y in 0..LADO {
        for x in 0..LADO {
            let manchas: f32 = (1u32..)
                .zip(MANCHAS)
                .map(|(s, (celulas, peso))| ruido(x, y, celulas, s) * peso)
                .sum();
            let b = |v: f32| (v * 255.0 + 0.5) as u8;
            pontos.extend([
                b(manchas),
                b(ruido(x, y, TREMOR, 11)),
                b(ruido(x, y, TREMOR, 12)),
                255,
            ]);
        }
    }
    Imagem {
        formato: Formato::Rgba8,
        srgb: false,
        largura: LADO,
        altura: LADO,
        niveis: vec![pontos.into()],
    }
}

pub(crate) fn criar(device: &wgpu::Device, queue: &wgpu::Queue) -> wgpu::TextureView {
    let imagem = imagem();
    let niveis = niveis(&imagem);
    let dados: Vec<u8> = niveis.iter().flat_map(|n| n.iter().copied()).collect();
    device
        .create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("ruido do piso"),
                size: wgpu::Extent3d {
                    width: LADO,
                    height: LADO,
                    depth_or_array_layers: 1,
                },
                mip_level_count: niveis.len() as u32,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
                texture_binding_view_dimension: None,
            },
            wgpu::util::TextureDataOrder::MipMajor,
            &dados,
        )
        .create_view(&wgpu::TextureViewDescriptor::default())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn media_no_meio_e_sem_emenda() {
        let i = imagem();
        let p = |x: u32, y: u32| f32::from(i.niveis[0][((y * LADO + x) * 4) as usize]) / 255.0;
        let media: f32 =
            (0..LADO * LADO).map(|k| p(k % LADO, k / LADO)).sum::<f32>() / (LADO * LADO) as f32;
        assert!(
            (media - 0.5).abs() < 0.03,
            "as manchas mudariam o tom do mapa: {media}"
        );
        // Da última coluna para a primeira o passo é igual ao de quaisquer vizinhas.
        let salto = |a: u32, b: u32| {
            (0..LADO)
                .map(|y| (p(a, y) - p(b, y)).abs())
                .fold(0.0, f32::max)
        };
        assert!(salto(LADO - 1, 0) < 0.2);
        assert!((PERIODO_M / LADO as f32 - 0.5).abs() < f32::EPSILON);
    }
}
