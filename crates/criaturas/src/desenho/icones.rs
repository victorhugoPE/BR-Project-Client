//! Ícones ao lado do nome: cerco e guerra (`relation-icons.js`) e brasões (`clanplates.js`).
use super::seres::{
    entrada_amostrador, entrada_textura, entrada_uniforme, garantir, layout, novo_buffer,
};
use super::texturas::Texturas;
use placa::{Fase, Placa, Receita, wgpu};
use std::collections::HashMap;
use std::ops::Range;

const CODIGO: &str = include_str!("wgsl/icones.wgsl");
const VERTICES: &[wgpu::VertexBufferLayout<'static>] = &[wgpu::VertexBufferLayout {
    array_stride: size_of::<Quadro>() as u64,
    step_mode: wgpu::VertexStepMode::Instance,
    attributes: &wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4],
}];

/// Um ícone na tela: retângulo em pontos físicos e recorte em pontos da textura.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Quadro {
    pub retangulo: [f32; 4],
    pub recorte: [f32; 4],
}

pub struct Icones {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    /// `image-rendering: pixelated`.
    amostrador: wgpu::Sampler,
    buffer: wgpu::Buffer,
    /// Pedidos do quadro: `(textura, ícone)`.
    pub pedidos: Vec<(String, Quadro)>,
    grupos: HashMap<String, wgpu::BindGroup>,
    desenhos: Vec<(String, Range<u32>)>,
    rascunho: Vec<Quadro>,
}

impl Icones {
    #[must_use]
    pub fn novo(placa: &Placa) -> Self {
        let layout = layout(
            placa,
            "ícones",
            &[
                entrada_uniforme(0),
                entrada_textura(1),
                entrada_amostrador(2),
            ],
        );
        let pipeline = placa.pipeline_sobre(
            &Receita {
                rotulo: "ícones",
                codigo: CODIGO,
                vertices: VERTICES,
                fase: Fase::Transparente,
                mistura: Some(wgpu::BlendState::ALPHA_BLENDING),
                dois_lados: true,
            },
            &[&layout],
        );
        Self {
            pipeline,
            layout,
            amostrador: placa.device.create_sampler(&wgpu::SamplerDescriptor {
                label: Some("ícones"),
                ..Default::default()
            }),
            buffer: novo_buffer(placa, 1024, wgpu::BufferUsages::VERTEX),
            pedidos: Vec::new(),
            grupos: HashMap::new(),
            desenhos: Vec::new(),
            rascunho: Vec::new(),
        }
    }

    /// `tela` é o uniforme dos nomes (largura e altura em pontos físicos).
    pub fn preparar(&mut self, placa: &Placa, tela: &wgpu::Buffer, texturas: &Texturas) {
        self.desenhos.clear();
        self.rascunho.clear();
        // Textura solta não pode ficar presa num grupo guardado.
        self.grupos.retain(|nome, _| texturas.ver(nome).is_some());
        self.pedidos.sort_by(|a, b| a.0.cmp(&b.0));
        for (nome, quadro) in &self.pedidos {
            let Some(vista) = texturas.ver(nome) else {
                continue;
            };
            self.grupos.entry(nome.clone()).or_insert_with(|| {
                placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("ícones"),
                    layout: &self.layout,
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: tela.as_entire_binding(),
                        },
                        wgpu::BindGroupEntry {
                            binding: 1,
                            resource: wgpu::BindingResource::TextureView(vista),
                        },
                        wgpu::BindGroupEntry {
                            binding: 2,
                            resource: wgpu::BindingResource::Sampler(&self.amostrador),
                        },
                    ],
                })
            });
            let n = self.rascunho.len() as u32;
            self.rascunho.push(*quadro);
            match self.desenhos.last_mut() {
                Some((ultimo, faixa)) if ultimo == nome => faixa.end = n + 1,
                _ => self.desenhos.push((nome.clone(), n..n + 1)),
            }
        }
        if self.rascunho.is_empty() {
            return;
        }
        let bytes: &[u8] = bytemuck::cast_slice(&self.rascunho);
        garantir(
            placa,
            &mut self.buffer,
            bytes.len() as u64,
            wgpu::BufferUsages::VERTEX,
        );
        placa.queue.write_buffer(&self.buffer, 0, bytes);
    }

    #[must_use]
    pub fn desenhos(&self) -> u32 {
        self.desenhos.len() as u32
    }

    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>) {
        for (nome, faixa) in &self.desenhos {
            let Some(grupo) = self.grupos.get(nome) else {
                continue;
            };
            passe.set_pipeline(&self.pipeline);
            passe.set_bind_group(1, grupo, &[]);
            passe.set_vertex_buffer(0, self.buffer.slice(..));
            passe.draw(0..6, faixa.clone());
        }
    }
}
