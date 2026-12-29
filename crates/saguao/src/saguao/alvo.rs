//! A passagem própria de uma tela: fundo transparente, com a câmera ligada no grupo 0.
use crate::memoria::{Buffer, Memoria, Textura};
use placa::{Camera, FORMATO_PROFUNDIDADE, Placa, wgpu};

/// O mesmo formato do uniforme de câmera de `placa` (`comum.wgsl`).
#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct CameraUniforme {
    vista_projecao: [[f32; 4]; 4],
    olho: [f32; 3],
    tempo: f32,
    /// A curva de cor de `placa`; os shaders do saguão têm o próprio ACES e não a leem.
    tom: [f32; 4],
}

pub struct Alvo {
    pub tamanho: (u32, u32),
    profundidade: (Textura, wgpu::TextureView),
    multiamostra: Option<(Textura, wgpu::TextureView)>,
    camera: Buffer,
    grupo: wgpu::BindGroup,
}

impl Alvo {
    pub fn novo(placa: &Placa, memoria: &Memoria, tamanho: (u32, u32)) -> Self {
        // Os dois formatos (cor e profundidade) têm 4 bytes por amostra.
        let bytes = tamanho.0 as usize * tamanho.1 as usize * 4 * placa.amostras() as usize;
        let textura = |format: wgpu::TextureFormat| {
            let textura = memoria.textura(
                placa,
                &wgpu::TextureDescriptor {
                    label: Some("saguao"),
                    size: wgpu::Extent3d {
                        width: tamanho.0,
                        height: tamanho.1,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: placa.amostras(),
                    dimension: wgpu::TextureDimension::D2,
                    // Como em `placa/quadro.rs` (Adreno 619): criada sem sRGB, vista como sRGB.
                    format: format.remove_srgb_suffix(),
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                    view_formats: &[format],
                    texture_binding_view_dimension: None,
                },
                bytes,
            );
            let vista = textura.create_view(&wgpu::TextureViewDescriptor {
                format: Some(format),
                ..Default::default()
            });
            (textura, vista)
        };
        let camera = memoria.buffer(
            placa,
            &wgpu::BufferDescriptor {
                label: Some("camera do saguao"),
                size: size_of::<CameraUniforme>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            },
        );
        // Entrada igual à de `placa`: grupos com a mesma descrição são compatíveis.
        let layout = placa
            .device
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("camera"),
                entries: &[wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                }],
            });
        let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("camera"),
            layout: &layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: camera.as_entire_binding(),
            }],
        });
        Self {
            tamanho,
            profundidade: textura(FORMATO_PROFUNDIDADE),
            multiamostra: (placa.amostras() > 1).then(|| textura(placa.formato())),
            camera,
            grupo,
        }
    }

    pub fn passagem(
        &mut self,
        placa: &Placa,
        destino: &wgpu::TextureView,
        camera: Option<&Camera>,
        desenhar: impl FnOnce(&mut wgpu::RenderPass<'_>),
    ) {
        if let Some(c) = camera {
            let u = CameraUniforme {
                vista_projecao: c.vista_projecao.to_cols_array_2d(),
                olho: c.olho.to_array(),
                tempo: c.tempo,
                tom: [0.0; 4],
            };
            placa
                .queue
                .write_buffer(&self.camera, 0, bytemuck::bytes_of(&u));
        }
        let mut encoder = placa.device.create_command_encoder(&Default::default());
        {
            let (view, resolve_target, store) = match &self.multiamostra {
                Some((_, m)) => (m, Some(destino), wgpu::StoreOp::Discard),
                None => (destino, None, wgpu::StoreOp::Store),
            };
            let mut passe = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("saguao"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store,
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &self.profundidade.1,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(0.0),
                        store: wgpu::StoreOp::Discard,
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            passe.set_bind_group(0, &self.grupo, &[]);
            if camera.is_some() {
                desenhar(&mut passe);
            }
        }
        placa.queue.submit([encoder.finish()]);
    }
}
