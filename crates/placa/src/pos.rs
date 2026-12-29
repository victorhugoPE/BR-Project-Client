//! Passada final opcional do computador (`InterludePostPipeline` do cliente anterior): FXAA, brilho (bloom) e
//! pontilhado numa só leitura da imagem. No celular fica desligada (sem segunda passagem).
use crate::Tom;
use crate::{Dono, Placa};

/// Os valores do `optionwnd.js` do cliente anterior.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pos {
    pub brilho: bool,
    pub limiar: f32,
    pub joelho: f32,
    pub forca: f32,
    pub fxaa: bool,
    /// Contraste a partir do qual o FXAA age (`fxaaThreshold`).
    pub limiar_fxaa: f32,
    pub pontilhado: bool,
    /// Quanto os cantos escurecem (`vignetteDarkness`); 0 desliga.
    pub vinheta: f32,
}

impl Default for Pos {
    fn default() -> Self {
        Self {
            brilho: true,
            limiar: 0.55,
            joelho: 0.50,
            forca: 1.0,
            fxaa: true,
            limiar_fxaa: 0.031,
            pontilhado: true,
            vinheta: 0.0,
        }
    }
}

impl Pos {
    /// `tom` entra aqui, depois do brilho, como no cliente anterior.
    fn uniforme(self, tom: Tom) -> [f32; 12] {
        let b = |v: bool| f32::from(u8::from(v));
        [
            self.limiar,
            self.joelho,
            if self.brilho { self.forca } else { 0.0 },
            self.vinheta,
            b(self.fxaa),
            b(self.pontilhado),
            self.limiar_fxaa,
            0.0,
            b(tom.aces),
            tom.exposicao,
            tom.contraste,
            tom.saturacao,
        ]
    }
}

struct Imagem {
    tamanho: (u32, u32),
    vista: wgpu::TextureView,
    grupo: wgpu::BindGroup,
    _textura: Dono<wgpu::Texture>,
}

pub(crate) struct PassadaFinal {
    pipeline: wgpu::RenderPipeline,
    valores: wgpu::Buffer,
    amostrador: wgpu::Sampler,
    /// A imagem do mundo, resolvida, e o grupo que a lê.
    imagem: Option<Imagem>,
}

impl PassadaFinal {
    pub(crate) fn nova(placa: &Placa) -> Self {
        let device = &placa.device;
        let modulo = device.create_shader_module(wgpu::include_wgsl!("pos.wgsl"));
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("passada final"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &modulo,
                entry_point: Some("vs"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &modulo,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[Some(placa.formato().into())],
            }),
            multiview_mask: None,
            cache: None,
        });
        let valores = placa.buffer_com(
            "passada final",
            bytemuck::bytes_of(&Pos::default().uniforme(Tom::default())),
            wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        );
        let amostrador = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("passada final"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        Self {
            pipeline,
            valores,
            amostrador,
            imagem: None,
        }
    }

    /// Onde a passagem principal grava (no lugar da tela).
    pub(crate) fn alvo(&mut self, placa: &Placa, tamanho: (u32, u32)) -> wgpu::TextureView {
        if let Some(i) = &self.imagem
            && i.tamanho == tamanho
        {
            return i.vista.clone();
        }
        let textura = placa.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("imagem do mundo"),
            size: wgpu::Extent3d {
                width: tamanho.0,
                height: tamanho.1,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: placa.formato(),
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let vista = textura.create_view(&Default::default());
        let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("passada final"),
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&vista),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.amostrador),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.valores.as_entire_binding(),
                },
            ],
        });
        self.imagem = Some(Imagem {
            tamanho,
            vista: vista.clone(),
            grupo,
            _textura: textura.into(),
        });
        vista
    }

    pub(crate) fn desenhar(
        &self,
        placa: &Placa,
        encoder: &mut wgpu::CommandEncoder,
        destino: &wgpu::TextureView,
        (pos, tom): (Pos, Tom),
    ) {
        let Some(Imagem { grupo, .. }) = &self.imagem else {
            return;
        };
        placa
            .queue
            .write_buffer(&self.valores, 0, bytemuck::bytes_of(&pos.uniforme(tom)));
        let mut passe = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("passada final"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: destino,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        passe.set_pipeline(&self.pipeline);
        passe.set_bind_group(0, grupo, &[]);
        passe.draw(0..3, 0..1);
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::{Camera, Fase, Opcoes, Parte, Quadro, Receita};
    use glam::Vec3;

    /// Cobre a tela com cinza a 50% na camada de cima.
    struct Veu(wgpu::RenderPipeline);

    impl Parte for Veu {
        fn desenhar(&self, _: Fase, _: &mut wgpu::RenderPass<'_>) {}

        fn sobre(&self, passe: &mut wgpu::RenderPass<'_>) {
            passe.set_pipeline(&self.0);
            passe.draw(0..3, 0..1);
        }
    }

    const VEU: &str = "
        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
          return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 1.0, 1.0);
        }
        @fragment fn fs() -> @location(0) vec4f {
          return vec4f(na_saida(vec3f(0.214041)), 0.5);
        }";

    #[test]
    #[ignore = "usa a placa de vídeo"]
    fn sobre_mistura_em_valores_de_tela_depois_da_passada() {
        for escrevendo_srgb in [false, true] {
            let mut placa =
                pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })).unwrap();
            if escrevendo_srgb {
                placa = placa.escrevendo_srgb();
            }
            let receita = Receita {
                rotulo: "véu",
                codigo: VEU,
                vertices: &[],
                fase: Fase::Transparente,
                mistura: Some(wgpu::BlendState::ALPHA_BLENDING),
                dois_lados: true,
            };
            let mut veu = Veu(placa.pipeline_sobre(&receita, &[]));
            let mut quadro = Quadro::novo(&placa);
            quadro.fundo = [0.6; 3];
            quadro.pos = (!escrevendo_srgb).then(|| Pos {
                pontilhado: false,
                ..Pos::default()
            });
            let camera = Camera::olhando(Vec3::ZERO, Vec3::NEG_Z, 1.0, 1.0, 0.1, 0.0);
            let saiu = quadro
                .fotografar(&placa, 16, 16, &camera, &mut [&mut veu])
                .unwrap()[0];
            // Meio caminho entre o fundo na tela (230 com brilho, 203 sem) e o cinza 128.
            let fundo = if escrevendo_srgb { 203 } else { 230 };
            let esperado = u8::try_from((fundo + 128) / 2).unwrap();
            assert!(saiu.abs_diff(esperado) <= 1, "{saiu} != {esperado}");
            assert!(placa.erro().is_none());
        }
    }

    /// `cargo test -p placa -- --ignored` (precisa de placa de vídeo).
    #[test]
    #[ignore = "usa a placa de vídeo"]
    fn brilho_soma_como_no_referencia() {
        let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })).unwrap();
        let mut quadro = Quadro::novo(&placa);
        quadro.fundo = [0.6; 3];
        let camera = Camera::olhando(Vec3::ZERO, Vec3::NEG_Z, 1.0, 1.0, 0.1, 0.0);
        let mut foto = |pos| {
            quadro.pos = pos;
            quadro.fotografar(&placa, 16, 16, &camera, &mut []).unwrap()[0]
        };
        // sRGB(0,6) = 203; com o brilho vira (com o 0,6 guardado em 8 bits) 0,794 linear = 230.
        assert_eq!(foto(None), 203);
        let com = foto(Some(Pos {
            pontilhado: false,
            ..Pos::default()
        }));
        assert!(com.abs_diff(230) <= 1, "{com}");
    }
}
