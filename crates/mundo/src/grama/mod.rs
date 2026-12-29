//! Grama e enfeites do chão.
pub mod gera;

use crate::chao::superficie::Superficie;
use crate::corte::{Caixa, Visao};
use crate::entrada::{Grama, Terreno};
use crate::globais::{entrada_textura, entrada_uniforme, grupo, layout};
use crate::objetos::preparo::achatar;
use crate::textura::{Pilha, lisa};
use bytemuck::{Pod, Zeroable};
use contratos::medidas::L2_PARA_M;
use gera::{CELULA_L2, Perfil, Tufo};
use glam::Vec3;
use placa::{Dono, Fase, Placa, Receita};
use std::ops::Range;

const CORTE: f32 = 11.0 / 255.0;
/// Folga do corte por célula, unidades L2.
const FOLGA_L2: f32 = 2500.0;

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct Vertice {
    posicao: [f32; 3],
    uv: [f32; 2],
}

const VERTICES: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Vertice>() as u64,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x2],
};
const TUFOS: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Tufo>() as u64,
    step_mode: wgpu::VertexStepMode::Instance,
    attributes: &wgpu::vertex_attr_array![2 => Float32x3, 3 => Float32, 4 => Float32x3, 5 => Float32x3],
};

const CODIGO: &str = concat!(
    placa::sombra_wgsl!(),
    include_str!("../comum.wgsl"),
    include_str!("grama.wgsl")
);

struct Parte {
    vertices: Dono<wgpu::Buffer>,
    indices: Dono<wgpu::Buffer>,
    _uniforme: Dono<wgpu::Buffer>,
    quantos: u32,
    grupo: wgpu::BindGroup,
}

struct Camada {
    partes: Vec<Parte>,
    /// Alcance de corte das células, metros.
    alcance: f32,
}

struct Celula {
    caixa: Caixa,
    centro: Vec3,
    camada: usize,
    tufos: Range<u32>,
    visivel: bool,
}

/// Layout e pipeline, um só para todos os mapas (no navegador um layout novo recompila).
#[derive(Default)]
pub struct DesenhoDaGrama(Option<(wgpu::BindGroupLayout, wgpu::RenderPipeline)>);

impl DesenhoDaGrama {
    fn garantir(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
    ) -> (wgpu::BindGroupLayout, wgpu::RenderPipeline) {
        self.0
            .get_or_insert_with(|| {
                let l = layout(
                    &placa.device,
                    &[
                        entrada_textura(0, wgpu::TextureViewDimension::D2Array),
                        entrada_uniforme(1),
                    ],
                );
                let pipeline = placa.pipeline(
                    &Receita {
                        rotulo: "grama",
                        codigo: CODIGO,
                        vertices: &[VERTICES, TUFOS],
                        fase: Fase::Transparente,
                        mistura: Some(wgpu::BlendState::ALPHA_BLENDING),
                        dois_lados: true,
                    },
                    &[comum, &l],
                );
                (l, pipeline)
            })
            .clone()
    }
}

pub struct GramaNaPlaca {
    camadas: Vec<Camada>,
    celulas: Vec<Celula>,
    tufos: Dono<wgpu::Buffer>,
    _pilhas: Vec<Pilha>,
    pipeline: wgpu::RenderPipeline,
    pub total: usize,
    pub bytes_textura: usize,
    pub bytes_geometria: usize,
}

impl GramaNaPlaca {
    pub fn nova(
        placa: &Placa,
        desenho: &mut DesenhoDaGrama,
        comum: &wgpu::BindGroupLayout,
        grama: &Grama,
        terreno: &Terreno,
        superficie: &Superficie,
        perfil: Perfil,
    ) -> Option<Self> {
        let (l, pipeline) = desenho.garantir(placa, comum);
        let buffer = |dados: &[u8], uso| Dono::from(placa.buffer_com("grama", dados, uso));
        let mut pilhas = Vec::new();
        let fracao = gera::fracao(grama, perfil);
        let branco = std::sync::Arc::new(lisa([255; 4]));
        let mut bytes_textura = 0;
        let mut bytes_geometria = 0;
        let mut camadas = Vec::new();
        let mut celulas = Vec::new();
        let mut tufos: Vec<Tufo> = Vec::new();
        for (i, c) in grama.camadas.iter().enumerate() {
            let some = c.some.map(|v| v * perfil.distancia);
            let partes: Vec<Parte> = achatar(&c.modelo)
                .iter()
                .map(|p| {
                    let v: Vec<Vertice> = p
                        .posicoes
                        .iter()
                        .zip(&p.uvs)
                        .map(|(p, &uv)| Vertice {
                            posicao: p.to_array(),
                            uv,
                        })
                        .collect();
                    let imagem = p
                        .textura
                        .as_ref()
                        .and_then(|n| grama.texturas.get(n))
                        .unwrap_or(&branco);
                    let pilha = Pilha::unica(&placa.device, &placa.queue, imagem);
                    bytes_textura += pilha.bytes;
                    let fim = some[1].max(some[0] + 1.0) * L2_PARA_M;
                    let corte = if p.corte > 0.0 {
                        p.corte.min(0.5)
                    } else {
                        CORTE
                    };
                    let dados = [some[0] * L2_PARA_M, fim, corte, 0.0];
                    let u = buffer(bytemuck::bytes_of(&dados), wgpu::BufferUsages::UNIFORM);
                    bytes_geometria += v.len() * size_of::<Vertice>() + p.indices.len() * 4;
                    let grupo = grupo(
                        &placa.device,
                        &l,
                        &[
                            wgpu::BindingResource::TextureView(&pilha.vista),
                            u.as_entire_binding(),
                        ],
                    );
                    pilhas.push(pilha);
                    Parte {
                        vertices: buffer(bytemuck::cast_slice(&v), wgpu::BufferUsages::VERTEX),
                        indices: buffer(
                            bytemuck::cast_slice(&p.indices),
                            wgpu::BufferUsages::INDEX,
                        ),
                        quantos: p.indices.len() as u32,
                        grupo,
                        _uniforme: u,
                    }
                })
                .collect();
            let alcance =
                (some[1] + CELULA_L2 * std::f32::consts::FRAC_1_SQRT_2 + FOLGA_L2) * L2_PARA_M;
            for lista in gera::camada(grama, terreno, superficie, i, fracao).into_values() {
                let mut caixa = Caixa::VAZIA;
                for t in &lista {
                    let p = Vec3::from(t.posicao);
                    caixa.crescer(p - Vec3::new(2.0, 0.5, 2.0));
                    caixa.crescer(p + Vec3::new(2.0, 3.0, 2.0));
                }
                let inicio = tufos.len() as u32;
                tufos.extend(&lista);
                celulas.push(Celula {
                    caixa,
                    centro: caixa.centro(),
                    camada: camadas.len(),
                    tufos: inicio..tufos.len() as u32,
                    visivel: false,
                });
            }
            camadas.push(Camada { partes, alcance });
        }
        if tufos.is_empty() {
            return None;
        }
        bytes_geometria += tufos.len() * size_of::<Tufo>();
        Some(Self {
            camadas,
            celulas,
            total: tufos.len(),
            _pilhas: pilhas,
            tufos: buffer(bytemuck::cast_slice(&tufos), wgpu::BufferUsages::VERTEX),
            pipeline,
            bytes_textura,
            bytes_geometria,
        })
    }

    pub fn preparar(&mut self, visao: &Visao, foco: Vec3) {
        for c in &mut self.celulas {
            let alcance = self.camadas[c.camada].alcance;
            c.visivel = c.centro.distance(foco) < alcance && visao.ve(&c.caixa);
        }
    }

    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>) {
        passe.set_pipeline(&self.pipeline);
        passe.set_vertex_buffer(1, self.tufos.slice(..));
        for (i, camada) in self.camadas.iter().enumerate() {
            for p in &camada.partes {
                let mut ligada = false;
                for c in self.celulas.iter().filter(|c| c.visivel && c.camada == i) {
                    if !ligada {
                        passe.set_bind_group(2, &p.grupo, &[]);
                        passe.set_vertex_buffer(0, p.vertices.slice(..));
                        passe.set_index_buffer(p.indices.slice(..), wgpu::IndexFormat::Uint32);
                        ligada = true;
                    }
                    passe.draw_indexed(0..p.quantos, 0, c.tufos.clone());
                }
            }
        }
    }

    #[must_use]
    pub fn contagem(&self) -> (u32, u64) {
        self.celulas
            .iter()
            .filter(|c| c.visivel)
            .fold((0, 0), |(d, t), c| {
                let partes = &self.camadas[c.camada].partes;
                let tri: u32 = partes.iter().map(|p| p.quantos / 3).sum();
                (
                    d + partes.len() as u32,
                    t + u64::from(tri) * c.tufos.len() as u64,
                )
            })
    }
}
