//! Formas lisas sem luz: linha e bóia de pesca, barra de vida de porta.
use super::seres::{garantir, novo_buffer};
use crate::entrada::linear_de;
use crate::pesca::{ponta_da_vara, ponto_da_linha};
use glam::Vec3;
use placa::{Fase, Placa, Receita, wgpu};
use std::f32::consts::{FRAC_PI_2, TAU};

const CODIGO: &str = include_str!("wgsl/formas.wgsl");
const VERTICES: &[wgpu::VertexBufferLayout<'static>] = &[wgpu::VertexBufferLayout {
    array_stride: size_of::<Ponto>() as u64,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x2, 2 => Float32x4, 3 => Uint32],
}];
const TRECHOS: u32 = 12;
const LADOS: u32 = 8;
const BOIA_M: f32 = 0.04;
const LINHA_M: f32 = 0.002;
const BARRA_M: (f32, f32) = (1.6, 0.14);

#[repr(C)]
#[derive(Debug, Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Ponto {
    pos: [f32; 3],
    /// Deslocamento no plano da tela, em metros.
    lado: [f32; 2],
    cor: [f32; 4],
    /// Desenha por cima de tudo.
    topo: u32,
}

/// Os triângulos do quadro, montados em CPU.
#[derive(Debug, Default)]
pub struct Lista(pub Vec<Ponto>);

impl Lista {
    fn tri(&mut self, p: [Vec3; 3], cor: [f32; 4]) {
        self.0.extend(p.map(|p| Ponto {
            pos: p.to_array(),
            lado: [0.0; 2],
            cor,
            topo: 0,
        }));
    }

    fn quad(&mut self, p: [Vec3; 4], cor: [f32; 4]) {
        self.tri([p[0], p[1], p[2]], cor);
        self.tri([p[0], p[2], p[3]], cor);
    }

    /// Linha de pesca, bóia e onda na água.
    pub fn pesca(&mut self, pes: Vec3, boia: Vec3, tempo: f32, olho: Vec3) {
        let ponta = ponta_da_vara(pes, boia);
        let boia = boia + Vec3::Y * (tempo * 2.0).sin() * 0.008;
        let linha = [0.888, 0.863, 0.791, 0.7];
        for i in 0..TRECHOS {
            let a = ponto_da_linha(ponta, boia, i as f32 / TRECHOS as f32);
            let b = ponto_da_linha(ponta, boia, (i + 1) as f32 / TRECHOS as f32);
            let lado = (b - a).cross(olho - a).normalize_or_zero() * LINHA_M;
            self.quad([a - lado, b - lado, b + lado, a + lado], linha);
        }
        let anel = |angulo: f32, raio: f32, altura: f32| {
            boia + Vec3::new(angulo.cos() * raio, altura, angulo.sin() * raio)
        };
        let (cima, baixo) = (linear_de([0xd0, 0x37, 0x2b]), linear_de([0xf2, 0xef, 0xe6]));
        for i in 0..LADOS {
            let (a, b) = (
                i as f32 / LADOS as f32 * TAU,
                (i + 1) as f32 / LADOS as f32 * TAU,
            );
            for (sinal, cor) in [(1.0, cima), (-1.0, baixo)] {
                let em = |angulo, nivel: f32| {
                    let v = nivel / 3.0 * FRAC_PI_2;
                    anel(angulo, BOIA_M * v.cos(), sinal * BOIA_M * v.sin())
                };
                for n in 0..3 {
                    let n = n as f32;
                    self.quad([em(a, n), em(b, n), em(b, n + 1.0), em(a, n + 1.0)], cor);
                }
            }
            let escala = 1.0 + (tempo * 0.5).fract();
            self.quad(
                [
                    anel(a, 0.07 * escala, 0.0),
                    anel(b, 0.07 * escala, 0.0),
                    anel(b, 0.085 * escala, 0.0),
                    anel(a, 0.085 * escala, 0.0),
                ],
                [1.0, 1.0, 1.0, 0.45],
            );
        }
    }

    /// Barra de vida de porta, virada para a câmera e sempre visível.
    pub fn barra(&mut self, centro: Vec3, fracao: f32) {
        // Os sprites do cliente anterior nascem meia barra para o lado -X do mundo e crescem para a direita
        // da câmera antes do espelho: na tela, para a esquerda.
        let ancora = centro - Vec3::X * (BARRA_M.0 / 2.0);
        let mut faixa = |largura: f32, altura: f32, cor: [f32; 4]| {
            let (x0, x1) = (-largura, 0.0);
            let y = altura / 2.0;
            let cantos = [[x0, -y], [x1, -y], [x1, y], [x0, -y], [x1, y], [x0, y]];
            self.0.extend(cantos.map(|lado| Ponto {
                pos: ancora.to_array(),
                lado,
                cor,
                topo: 1,
            }));
        };
        faixa(BARRA_M.0, BARRA_M.1, linear_de([0x1b, 0x0d, 0x0d]));
        faixa(
            BARRA_M.0 * fracao.clamp(0.0, 1.0),
            BARRA_M.1 * 0.7,
            linear_de([0xc4, 0x24, 0x24]),
        );
    }
}

pub struct Formas {
    pipeline: wgpu::RenderPipeline,
    buffer: wgpu::Buffer,
    pub lista: Lista,
}

impl Formas {
    #[must_use]
    pub fn novo(placa: &Placa) -> Self {
        let pipeline = placa.pipeline(
            &Receita {
                rotulo: "formas",
                codigo: CODIGO,
                vertices: VERTICES,
                fase: Fase::Transparente,
                mistura: Some(wgpu::BlendState::ALPHA_BLENDING),
                dois_lados: true,
            },
            &[],
        );
        Self {
            pipeline,
            buffer: novo_buffer(placa, 4096, wgpu::BufferUsages::VERTEX),
            lista: Lista::default(),
        }
    }

    pub fn preparar(&mut self, placa: &Placa) {
        if self.lista.0.is_empty() {
            return;
        }
        let bytes: &[u8] = bytemuck::cast_slice(&self.lista.0);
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
        u32::from(!self.lista.0.is_empty())
    }

    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>) {
        if self.lista.0.is_empty() {
            return;
        }
        passe.set_pipeline(&self.pipeline);
        passe.set_vertex_buffer(0, self.buffer.slice(..));
        passe.draw(0..self.lista.0.len() as u32, 0..1);
    }
}
