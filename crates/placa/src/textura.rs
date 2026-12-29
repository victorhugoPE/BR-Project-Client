//! Texturas comprimidas direto para a placa.
use crate::ktx2::{self, Familia, LADO_DO_BLOCO};
use crate::{ErroPlaca, Placa};

pub struct Textura {
    pub textura: wgpu::Texture,
    pub vista: wgpu::TextureView,
    /// Memória de vídeo ocupada, com os mips.
    pub bytes: usize,
}

fn formato_wgpu(f: ktx2::Formato) -> wgpu::TextureFormat {
    use wgpu::{AstcBlock, AstcChannel, TextureFormat as T};
    match (f.familia, f.srgb) {
        (Familia::Bc7, false) => T::Bc7RgbaUnorm,
        (Familia::Bc7, true) => T::Bc7RgbaUnormSrgb,
        (Familia::Astc4x4, srgb) => T::Astc {
            block: AstcBlock::B4x4,
            channel: if srgb {
                AstcChannel::UnormSrgb
            } else {
                AstcChannel::Unorm
            },
        },
    }
}

impl Textura {
    /// Sobe um KTX2 nativo (ASTC 4x4 ou BC7) com todos os mips do arquivo.
    pub fn de_ktx2(placa: &Placa, dados: &[u8]) -> Result<Self, ErroPlaca> {
        let k = ktx2::ler(dados)?;
        if !placa.capacidades().le(k.formato.familia) {
            return Err(ErroPlaca::FormatoNaoSuportado(k.formato.familia));
        }
        let limite = placa.device.limits().max_texture_dimension_2d;
        if k.largura > limite || k.altura > limite {
            return Err(ErroPlaca::TexturaGrande {
                largura: k.largura,
                altura: k.altura,
                limite,
            });
        }
        let tamanho = wgpu::Extent3d {
            width: k.largura,
            height: k.altura,
            depth_or_array_layers: 1,
        };
        let textura = placa.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("ktx2"),
            size: tamanho,
            mip_level_count: k.niveis.len() as u32,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: formato_wgpu(k.formato),
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        for (n, nivel) in (0u32..).zip(&k.niveis) {
            let blocos_x = ktx2::lado_do_nivel(k.largura, n).div_ceil(LADO_DO_BLOCO);
            let blocos_y = ktx2::lado_do_nivel(k.altura, n).div_ceil(LADO_DO_BLOCO);
            placa.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &textura,
                    mip_level: n,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                nivel,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(blocos_x * ktx2::BYTES_POR_BLOCO as u32),
                    rows_per_image: Some(blocos_y),
                },
                // Nos mips menores que um bloco, a cópia é do bloco inteiro.
                wgpu::Extent3d {
                    width: blocos_x * LADO_DO_BLOCO,
                    height: blocos_y * LADO_DO_BLOCO,
                    depth_or_array_layers: 1,
                },
            );
        }
        Ok(Self {
            vista: textura.create_view(&Default::default()),
            textura,
            bytes: k.niveis.iter().map(|n| n.len()).sum(),
        })
    }
}
