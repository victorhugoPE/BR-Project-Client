//! Sombras de contato de todos os seres num desenho.
use super::seres::{garantir, novo_buffer};
use crate::elenco::Sombra;
use placa::{Fase, Placa, Receita, wgpu};

const CODIGO: &str = concat!(
    placa::sombra_wgsl!(),
    include_str!("wgsl/comum.wgsl"),
    include_str!("wgsl/sombra.wgsl")
);
const VERTICES: &[wgpu::VertexBufferLayout<'static>] = &[wgpu::VertexBufferLayout {
    array_stride: size_of::<Sombra>() as u64,
    step_mode: wgpu::VertexStepMode::Instance,
    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32, 2 => Float32x2],
}];

pub struct Sombras {
    pipeline: wgpu::RenderPipeline,
    buffer: wgpu::Buffer,
    quantas: u32,
}

impl Sombras {
    #[must_use]
    pub fn novo(
        placa: &Placa,
        globais: &wgpu::BindGroupLayout,
        sombra: &wgpu::BindGroupLayout,
    ) -> Self {
        let pipeline = placa.pipeline(
            &Receita {
                rotulo: "sombras",
                codigo: CODIGO,
                vertices: VERTICES,
                fase: Fase::Transparente,
                mistura: Some(wgpu::BlendState::ALPHA_BLENDING),
                dois_lados: true,
            },
            &[globais, sombra],
        );
        Self {
            pipeline,
            buffer: novo_buffer(
                placa,
                256 * size_of::<Sombra>() as u64,
                wgpu::BufferUsages::VERTEX,
            ),
            quantas: 0,
        }
    }

    pub fn preparar(&mut self, placa: &Placa, lista: &[Sombra]) {
        self.quantas = lista.len() as u32;
        if lista.is_empty() {
            return;
        }
        let bytes: &[u8] = bytemuck::cast_slice(lista);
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
        u32::from(self.quantas > 0)
    }

    pub fn desenhar(
        &self,
        passe: &mut wgpu::RenderPass<'_>,
        globais: &wgpu::BindGroup,
        sombra: &wgpu::BindGroup,
    ) {
        if self.quantas == 0 {
            return;
        }
        passe.set_pipeline(&self.pipeline);
        passe.set_bind_group(1, globais, &[]);
        passe.set_bind_group(2, sombra, &[]);
        passe.set_vertex_buffer(0, self.buffer.slice(..));
        passe.draw(0..12, 0..self.quantas);
    }
}
