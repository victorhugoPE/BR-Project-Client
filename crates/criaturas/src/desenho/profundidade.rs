//! Os corpos gravados só com profundidade a partir de uma vista dada (a sombra do sol no PC),
//! com as malhas, os ossos e as instâncias do quadro já preparados.
use super::seres::{INSTANCIA, VERTICE, entrada_uniforme, layout, novo_buffer};
use glam::Mat4;
use placa::{Placa, wgpu};

const CODIGO: &str = include_str!("wgsl/profundidade.wgsl");

/// O passe de quem recebe os corpos: o que o pipeline precisa casar com ele.
#[derive(Debug, Clone, PartialEq)]
pub struct PasseDeProfundidade {
    pub formato: wgpu::TextureFormat,
    pub comparar: wgpu::CompareFunction,
    pub vies: wgpu::DepthBiasState,
    pub amostras: u32,
}

pub struct Profundidade {
    layout_vista: wgpu::BindGroupLayout,
    vista: wgpu::Buffer,
    pub grupo: wgpu::BindGroup,
    /// Criados no primeiro uso: celular não tem sombra do sol.
    pipelines: Option<(PasseDeProfundidade, [wgpu::RenderPipeline; 2])>,
}

impl Profundidade {
    #[must_use]
    pub fn novo(placa: &Placa) -> Self {
        let layout_vista = layout(placa, "vista da luz", &[entrada_uniforme(0)]);
        let vista = novo_buffer(placa, 64, wgpu::BufferUsages::UNIFORM);
        let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("vista da luz"),
            layout: &layout_vista,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: vista.as_entire_binding(),
            }],
        });
        Self {
            layout_vista,
            vista,
            grupo,
            pipelines: None,
        }
    }

    pub fn preparar(
        &mut self,
        placa: &Placa,
        matriz: Mat4,
        passe: &PasseDeProfundidade,
        (globais, material): (&wgpu::BindGroupLayout, &wgpu::BindGroupLayout),
    ) {
        placa
            .queue
            .write_buffer(&self.vista, 0, bytemuck::bytes_of(&matriz.to_cols_array()));
        if self.pipelines.as_ref().is_some_and(|(p, _)| p == passe) {
            return;
        }
        let device = &placa.device;
        let modulo = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("profundidade dos seres"),
            source: wgpu::ShaderSource::Wgsl(CODIGO.into()),
        });
        let grupos = [&self.layout_vista, globais, material].map(Some);
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("profundidade dos seres"),
            bind_group_layouts: &grupos,
            immediate_size: 0,
        });
        let vertices = [VERTICE, INSTANCIA].map(Some);
        // Sem fragmento quando não há furo: a placa só escreve a profundidade.
        let criar = |recorte: bool| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("profundidade dos seres"),
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &modulo,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &vertices,
                },
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: passe.formato,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(passe.comparar),
                    stencil: Default::default(),
                    bias: passe.vies,
                }),
                multisample: wgpu::MultisampleState {
                    count: passe.amostras,
                    ..Default::default()
                },
                fragment: recorte.then(|| wgpu::FragmentState {
                    module: &modulo,
                    entry_point: Some("fs"),
                    compilation_options: Default::default(),
                    targets: &[],
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        self.pipelines = Some((passe.clone(), [criar(false), criar(true)]));
    }

    /// `[sem furo, com furo]`; `None` antes do primeiro preparo.
    pub fn pipelines(&self) -> Option<&[wgpu::RenderPipeline; 2]> {
        self.pipelines.as_ref().map(|(_, p)| p)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::entrada::{Aparencia, Especie, Movimentos};
    use crate::preparado::testes::modelo_de_teste;
    use crate::{Criaturas, objetos::ItemNoChao};
    use contratos::cena::{Gesto, Ser, Tipo};
    use glam::Vec3;
    use placa::{Camera, Opcoes, Parte};
    use std::sync::Arc;

    /// Quantos pontos do mapa de 64x64 ficaram mais perto que o fundo.
    fn gravados(placa: &Placa, c: &Criaturas) -> usize {
        let tamanho = wgpu::Extent3d {
            width: 64,
            height: 64,
            depth_or_array_layers: 1,
        };
        let textura = placa.device.create_texture(&wgpu::TextureDescriptor {
            label: None,
            size: tamanho,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Depth32Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let buffer = placa.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: 64 * 256,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let vista = textura.create_view(&Default::default());
        let mut encoder = placa.device.create_command_encoder(&Default::default());
        {
            let mut passe = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None,
                color_attachments: &[],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &vista,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            c.gravar_profundidade(&mut passe);
        }
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &textura,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::DepthOnly,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(256),
                    rows_per_image: None,
                },
            },
            tamanho,
        );
        placa.queue.submit([encoder.finish()]);
        buffer.map_async(wgpu::MapMode::Read, .., |_| {});
        placa
            .device
            .poll(wgpu::PollType::wait_indefinitely())
            .unwrap();
        let bytes = buffer.get_mapped_range(..).unwrap();
        bytes
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|&&b| f32::from_le_bytes(b) < 0.999)
            .count()
    }

    #[test]
    fn grava_os_corpos_e_os_itens_mas_nao_as_portas() {
        // Máquina sem placa (só o caso de CI) não tem o que medir.
        let Ok(placa) = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })) else {
            return;
        };
        let modelo = Arc::new(modelo_de_teste());
        let mut c = Criaturas::novo(&placa);
        let camera = Camera::olhando(Vec3::new(0.0, 1.0, 5.0), Vec3::Y, 1.0, 1.0, 0.1, 0.0);
        let passe = PasseDeProfundidade {
            formato: wgpu::TextureFormat::Depth32Float,
            comparar: wgpu::CompareFunction::LessEqual,
            vies: wgpu::DepthBiasState::default(),
            amostras: 1,
        };
        let luz = glam::camera::rh::proj::directx::orthographic(-3.0, 3.0, -3.0, 3.0, 0.1, 20.0)
            * glam::camera::rh::view::look_at_mat4(Vec3::new(0.0, 1.0, 5.0), Vec3::Y, Vec3::Y);
        c.preparar_profundidade(&placa, luz, &passe);

        c.definir_objeto(1, std::slice::from_ref(&modelo));
        c.atualizar(&[], &camera, 0.0);
        c.preparar(&placa, &camera);
        assert_eq!(gravados(&placa, &c), 0, "porta não faz sombra");

        c.definir_aparencia(
            7,
            Aparencia {
                especie: Especie::Npc(Movimentos::default()),
                corpo: modelo.clone(),
                escala: Vec3::ONE,
                esconder: Vec::new(),
                pecas: Vec::new(),
                presos: Vec::new(),
                clipes: None,
            },
        );
        c.remover_objeto(1);
        let ser = Ser {
            id: 7,
            tipo: Tipo::Npc,
            pes: Vec3::ZERO,
            giro: 0.0,
            gesto: Gesto::Parado,
            tempo_gesto: 0.0,
            ritmo: 1.0,
            escondido: false,
        };
        c.atualizar(&[ser], &camera, 0.1);
        c.preparar(&placa, &camera);
        assert!(gravados(&placa, &c) > 20, "corpo sem profundidade");

        c.esquecer(7);
        let item = ItemNoChao {
            modelo: None,
            item_id: 57,
            repouso_uu: 0.0,
            animacao: 0,
            tipo: 0,
            nome: "Adena".into(),
        };
        c.definir_item(2, item, Vec3::Y);
        c.atualizar(&[], &camera, 0.0);
        c.preparar(&placa, &camera);
        assert!(gravados(&placa, &c) > 0, "item sem profundidade");
        assert_eq!(placa.erro(), None);
    }
}
