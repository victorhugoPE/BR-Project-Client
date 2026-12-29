//! Planos de água, em grade para a neblina por vértice.
use crate::entrada::{Agua, Imagem, Texturas};
use crate::globais::{entrada_textura, grupo, layout};
use crate::textura::{Pilha, lisa};
use bytemuck::{Pod, Zeroable};
use placa::{Dono, Fase, Placa, Receita};

/// Lado máximo de cada quadrado da grade, metros.
const PASSO: f32 = 10.24;

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct Vertice {
    pub posicao: [f32; 3],
    pub uv: [f32; 2],
}

const VERTICES: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Vertice>() as u64,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x2],
};

const CODIGO: &str = concat!(
    placa::sombra_wgsl!(),
    include_str!("comum.wgsl"),
    include_str!("molhado.wgsl"),
    include_str!("hexagonos.wgsl"),
    include_str!("agua.wgsl")
);

#[must_use]
pub fn grade(a: &Agua) -> (Vec<Vertice>, Vec<u32>) {
    let (largura, fundo) = (a.max[0] - a.min[0], a.max[1] - a.min[1]);
    let nx = (largura / PASSO).ceil().max(1.0) as u32;
    let ny = (fundo / PASSO).ceil().max(1.0) as u32;
    let mut v = Vec::new();
    for j in 0..=ny {
        for i in 0..=nx {
            let (fx, fy) = (i as f32 / nx as f32, j as f32 / ny as f32);
            v.push(Vertice {
                // A linha 0 é a de Y mínimo no L2, que na cena é o Z máximo.
                posicao: [a.min[0] + largura * fx, a.altura, a.max[1] - fundo * fy],
                uv: [a.repeticoes[0] * fx, a.repeticoes[1] * fy],
            });
        }
    }
    let mut ind = Vec::new();
    for j in 0..ny {
        for i in 0..nx {
            let p = j * (nx + 1) + i;
            let q = p + nx + 1;
            ind.extend([p, p + 1, q, p + 1, q + 1, q]);
        }
    }
    (v, ind)
}

struct Plano {
    vertices: Dono<wgpu::Buffer>,
    indices: Dono<wgpu::Buffer>,
    quantos: u32,
    textura: usize,
}

/// Layout e pipeline, um só para todos os mapas (no navegador um layout novo recompila).
#[derive(Default)]
pub struct DesenhoDaAgua {
    pipeline: Option<(wgpu::BindGroupLayout, wgpu::RenderPipeline)>,
    /// Os quadros do original; no lugar da textura do mapa quando chegam.
    quadros: Option<(Pilha, wgpu::BindGroup)>,
}

/// Quadros na folha (`ferramentas/quadros_da_agua.py`).
const QUADROS: u32 = 10;

fn layout_da_agua(device: &wgpu::Device) -> wgpu::BindGroupLayout {
    layout(
        device,
        &[entrada_textura(0, wgpu::TextureViewDimension::D2Array)],
    )
}

impl DesenhoDaAgua {
    pub(crate) fn animar(&mut self, placa: &Placa, comum: &wgpu::BindGroupLayout, folha: &Imagem) {
        let Some(pilha) = Pilha::de_quadros(placa, folha, QUADROS) else {
            log::warn!("imagem da água fora do formato");
            return;
        };
        let (l, _) = self.garantir(placa, comum);
        let g = grupo(
            &placa.device,
            &l,
            &[wgpu::BindingResource::TextureView(&pilha.vista)],
        );
        self.quadros = Some((pilha, g));
    }

    pub(crate) fn animada(&self) -> bool {
        self.quadros.is_some()
    }

    fn garantir(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
    ) -> (wgpu::BindGroupLayout, wgpu::RenderPipeline) {
        self.pipeline
            .get_or_insert_with(|| {
                let l = layout_da_agua(&placa.device);
                let pipeline = placa.pipeline(
                    &Receita {
                        rotulo: "agua",
                        codigo: CODIGO,
                        vertices: &[VERTICES],
                        fase: Fase::Transparente,
                        mistura: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                        dois_lados: true,
                    },
                    &[comum, &l],
                );
                (l, pipeline)
            })
            .clone()
    }
}

pub struct AguaNaPlaca {
    planos: Vec<Plano>,
    grupos: Vec<wgpu::BindGroup>,
    _pilhas: Vec<Pilha>,
    pipeline: wgpu::RenderPipeline,
    pub bytes_textura: usize,
}

impl AguaNaPlaca {
    pub fn nova(
        placa: &Placa,
        desenho: &mut DesenhoDaAgua,
        comum: &wgpu::BindGroupLayout,
        aguas: &[Agua],
        texturas: &Texturas,
    ) -> Self {
        let (l, pipeline) = desenho.garantir(placa, comum);
        let mut pilhas = Vec::new();
        let mut nomes: Vec<&str> = Vec::new();
        let mut grupos = Vec::new();
        let mut bytes_textura = 0;
        let planos = aguas
            .iter()
            .map(|a| {
                let textura = nomes
                    .iter()
                    .position(|n| *n == a.textura)
                    .unwrap_or_else(|| {
                        let pilha = texturas.get(&a.textura).map_or_else(
                            || {
                                Pilha::unica(
                                    &placa.device,
                                    &placa.queue,
                                    &lisa([60, 110, 140, 255]),
                                )
                            },
                            |i| Pilha::unica(&placa.device, &placa.queue, i),
                        );
                        bytes_textura += pilha.bytes;
                        grupos.push(grupo(
                            &placa.device,
                            &l,
                            &[wgpu::BindingResource::TextureView(&pilha.vista)],
                        ));
                        pilhas.push(pilha);
                        nomes.push(&a.textura);
                        nomes.len() - 1
                    });
                let (v, i) = grade(a);
                let buffer = |dados: &[u8], uso| Dono::from(placa.buffer_com("agua", dados, uso));
                Plano {
                    vertices: buffer(bytemuck::cast_slice(&v), wgpu::BufferUsages::VERTEX),
                    indices: buffer(bytemuck::cast_slice(&i), wgpu::BufferUsages::INDEX),
                    quantos: i.len() as u32,
                    textura,
                }
            })
            .collect();
        Self {
            planos,
            grupos,
            _pilhas: pilhas,
            pipeline,
            bytes_textura,
        }
    }

    pub fn desenhar(&self, desenho: &DesenhoDaAgua, passe: &mut wgpu::RenderPass<'_>) {
        passe.set_pipeline(&self.pipeline);
        for p in &self.planos {
            let animada = desenho.quadros.as_ref().map(|(_, g)| g);
            passe.set_bind_group(2, animada.unwrap_or(&self.grupos[p.textura]), &[]);
            passe.set_vertex_buffer(0, p.vertices.slice(..));
            passe.set_index_buffer(p.indices.slice(..), wgpu::IndexFormat::Uint32);
            passe.draw_indexed(0..p.quantos, 0, 0..1);
        }
    }

    #[must_use]
    pub fn contagem(&self) -> (u32, u64) {
        (
            self.planos.len() as u32,
            self.planos.iter().map(|p| u64::from(p.quantos / 3)).sum(),
        )
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn grade_cobre_o_retangulo() {
        let (v, i) = grade(&Agua {
            altura: -1.0,
            min: [0.0, -10.0],
            max: [20.48, 0.0],
            repeticoes: [16.0, 7.8125],
            textura: "w".into(),
        });
        assert_eq!((v.len(), i.len()), (6, 12));
        assert_eq!(v[0].posicao, [0.0, -1.0, 0.0]);
        assert_eq!(v[5].posicao, [20.48, -1.0, -10.0]);
        assert_eq!(v[5].uv, [16.0, 7.8125]);
    }
}
