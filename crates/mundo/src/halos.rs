//! Os halos dos lampiões: um quadrado somado sobre cada lâmpada acesa.
use crate::ambiente::lampadas::{Lampiao, brilho_do_halo};
use crate::postes::{self, Aceso};
use bytemuck::{Pod, Zeroable};
use glam::Vec3;
use placa::{Dono, Fase, Placa, Receita};

const GANHO: f32 = 0.6;
const LONGE_DOS_POSTES: f32 = 220.0;
/// Metade do lado do halo do cliente anterior, m.
const TAMANHO: f32 = 0.35;
const CODIGO: &str = concat!(
    placa::sombra_wgsl!(),
    include_str!("comum.wgsl"),
    include_str!("lampada.wgsl")
);

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct Halo {
    posicao: [f32; 3],
    cor: [f32; 3],
    tamanho: f32,
}

const HALOS: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Halo>() as u64,
    step_mode: wgpu::VertexStepMode::Instance,
    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32],
};

#[derive(Default)]
pub(crate) struct Halos {
    pipeline: Option<wgpu::RenderPipeline>,
    buffer: Option<Dono<wgpu::Buffer>>,
    lista: Vec<Halo>,
}

impl Halos {
    pub fn preparar<'a>(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
        lampioes: impl Iterator<Item = &'a Lampiao>,
        postes: impl Iterator<Item = &'a Aceso>,
        olho: Vec3,
        hora: f32,
    ) {
        self.lista.clear();
        for l in lampioes {
            let g = l.nivel(hora) * brilho_do_halo(l.posicao.distance(olho)) * GANHO;
            if g > 0.0 {
                self.lista.push(Halo {
                    posicao: l.posicao.to_array(),
                    cor: (l.cor * g).to_array(),
                    tamanho: TAMANHO,
                });
            }
        }
        let nivel = postes::nivel(hora);
        if nivel > 0.0 {
            self.lista.extend(postes.filter_map(|p| {
                let d = p.posicao.distance(olho);
                (d < LONGE_DOS_POSTES).then(|| Halo {
                    posicao: p.posicao.to_array(),
                    cor: (p.cor * nivel * (1.0 - d / LONGE_DOS_POSTES).sqrt()).to_array(),
                    tamanho: p.tamanho * 1.6,
                })
            }));
        }
        if self.lista.is_empty() {
            return;
        }
        self.pipeline.get_or_insert_with(|| {
            let soma = wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::SrcAlpha,
                dst_factor: wgpu::BlendFactor::One,
                operation: wgpu::BlendOperation::Add,
            };
            placa.pipeline(
                &Receita {
                    rotulo: "halo",
                    codigo: CODIGO,
                    vertices: &[HALOS],
                    fase: Fase::Transparente,
                    mistura: Some(wgpu::BlendState {
                        color: soma,
                        alpha: wgpu::BlendComponent::OVER,
                    }),
                    dois_lados: true,
                },
                &[comum],
            )
        });
        let bytes: &[u8] = bytemuck::cast_slice(&self.lista);
        if self
            .buffer
            .as_ref()
            .is_none_or(|b| b.size() < bytes.len() as u64)
        {
            self.buffer = Some(Dono::from(placa.device.create_buffer(
                &wgpu::BufferDescriptor {
                    label: Some("halos"),
                    size: (bytes.len() as u64).next_power_of_two(),
                    usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                },
            )));
        }
        if let Some(b) = &self.buffer {
            placa.queue.write_buffer(b, 0, bytes);
        }
    }

    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>) {
        if let (Some(p), Some(b), false) = (&self.pipeline, &self.buffer, self.lista.is_empty()) {
            passe.set_pipeline(p);
            passe.set_vertex_buffer(0, b.slice(..));
            passe.draw(0..6, 0..self.lista.len() as u32);
        }
    }

    #[must_use]
    pub fn contagem(&self) -> (u32, u64) {
        let n = self.lista.len() as u64;
        (u32::from(n > 0), n * 2)
    }
}
