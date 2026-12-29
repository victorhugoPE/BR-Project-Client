//! Cache de pipelines: a mesma receita devolve o mesmo pipeline.
use crate::{FORMATO_PROFUNDIDADE, Fase};
use std::cell::RefCell;
use std::collections::HashMap;

/// O que muda de um pipeline para outro. O WGSL recebe antes dele o trecho comum (`Camera` e
/// `acabamento`) e usa as entradas `vs` e `fs`.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Receita {
    pub rotulo: &'static str,
    pub codigo: &'static str,
    pub vertices: &'static [wgpu::VertexBufferLayout<'static>],
    pub fase: Fase,
    /// `None` escreve por cima; transparentes usam `ALPHA_BLENDING` ou soma.
    pub mistura: Option<wgpu::BlendState>,
    pub dois_lados: bool,
}

type Chave = (Receita, Vec<wgpu::BindGroupLayout>);

#[derive(Default)]
pub(crate) struct Pipelines(RefCell<HashMap<Chave, wgpu::RenderPipeline>>);

pub(crate) struct Destino<'a> {
    pub device: &'a wgpu::Device,
    pub formato: wgpu::TextureFormat,
    pub amostras: u32,
    pub camera: &'a wgpu::BindGroupLayout,
    pub srgb: bool,
    pub passagem_da_sombra: bool,
    /// A passagem `sobre`: sem profundidade, uma amostra.
    pub profundidade: bool,
}

impl Pipelines {
    pub(crate) fn obter(
        &self,
        destino: &Destino<'_>,
        receita: &Receita,
        grupos: &[&wgpu::BindGroupLayout],
    ) -> wgpu::RenderPipeline {
        let chave = (receita.clone(), grupos.iter().map(|&g| g.clone()).collect());
        self.0
            .borrow_mut()
            .entry(chave)
            .or_insert_with(|| criar(destino, receita, grupos))
            .clone()
    }

    pub(crate) fn quantos(&self) -> usize {
        self.0.borrow().len()
    }
}

fn criar(
    destino: &Destino<'_>,
    receita: &Receita,
    grupos: &[&wgpu::BindGroupLayout],
) -> wgpu::RenderPipeline {
    let device = destino.device;
    let codigo = [include_str!("comum.wgsl"), receita.codigo].concat();
    let modulo = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(receita.rotulo),
        source: wgpu::ShaderSource::Wgsl(codigo.into()),
    });
    let todos: Vec<_> = std::iter::once(destino.camera)
        .chain(grupos.iter().copied())
        .map(Some)
        .collect();
    let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(receita.rotulo),
        bind_group_layouts: &todos,
        immediate_size: 0,
    });
    let constantes = [
        ("SAIDA_SRGB", f64::from(u8::from(destino.srgb))),
        (
            "SOMBRA_PASSA",
            f64::from(u8::from(destino.passagem_da_sombra)),
        ),
    ];
    let opcoes = wgpu::PipelineCompilationOptions {
        constants: &constantes,
        ..Default::default()
    };
    let vertices: Vec<_> = receita.vertices.iter().cloned().map(Some).collect();
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(receita.rotulo),
        layout: Some(&layout),
        vertex: wgpu::VertexState {
            module: &modulo,
            entry_point: Some("vs"),
            compilation_options: opcoes.clone(),
            buffers: &vertices,
        },
        primitive: wgpu::PrimitiveState {
            // A câmera espelha a imagem (camera.rs).
            front_face: wgpu::FrontFace::Cw,
            cull_mode: (!receita.dois_lados).then_some(wgpu::Face::Back),
            ..Default::default()
        },
        depth_stencil: destino.profundidade.then(|| wgpu::DepthStencilState {
            format: FORMATO_PROFUNDIDADE,
            depth_write_enabled: Some(receita.fase != Fase::Transparente),
            depth_compare: Some(wgpu::CompareFunction::GreaterEqual),
            stencil: Default::default(),
            bias: Default::default(),
        }),
        multisample: wgpu::MultisampleState {
            count: destino.amostras,
            alpha_to_coverage_enabled: receita.fase == Fase::Recortado && destino.amostras > 1,
            ..Default::default()
        },
        fragment: Some(wgpu::FragmentState {
            module: &modulo,
            entry_point: Some("fs"),
            compilation_options: opcoes.clone(),
            targets: &[Some(wgpu::ColorTargetState {
                format: destino.formato,
                blend: receita.mistura,
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
        multiview_mask: None,
        cache: None,
    })
}
