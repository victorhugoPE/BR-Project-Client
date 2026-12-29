//! O chão na placa e o que desenhar dele a cada quadro.
use super::malha::{Geometria, NIVEIS, Vertice};
use super::mistura::Conjunto;
use super::preparo::Azulejo;
use super::superficie::Superficie;
use crate::corte::Visao;
use crate::globais::{entrada_textura, entrada_uniforme, grupo, layout};
use crate::textura::Pilha;
use glam::Vec3;
use placa::{Dono, Fase, Placa, Receita};
use std::collections::HashMap;
use std::ops::Range;
use std::sync::Arc;

/// Distâncias (m) em que o chão muda de tratamento.
#[derive(Debug, Clone, Copy)]
pub struct Limites {
    /// Além disto, o chão já misturado (uma leitura).
    pub assado: f32,
    /// Além disto, só a cor da neblina.
    pub neblina: f32,
    pub detalhe: [f32; 2],
}

/// Como o chão esconde a repetição do ladrilho.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Piso {
    /// Igual ao cliente anterior.
    #[default]
    Atual,
    /// As leituras do cliente anterior, com a textura ondulando (celular).
    Leve,
    /// Até 3 leituras por camada visível.
    Completo,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub(crate) enum Modo {
    Misturas { n: u8, p: u8, piso: Piso },
    Assado { piso: Piso },
    Neblina,
}

/// Shader e pipelines, um por combinação de camadas usada.
#[derive(Default)]
pub struct DesenhoDoChao {
    pub piso: Piso,
    camada2: Option<(wgpu::BindGroupLayout, wgpu::BindGroupLayout)>,
    pub(crate) molhado: bool,
    /// Pelo modo e pelo tempo (`true`: molhado).
    pipelines: HashMap<(Modo, bool), wgpu::RenderPipeline>,
}

const VERTICES: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Vertice>() as u64,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &wgpu::vertex_attr_array![0 => Uint16x2, 1 => Float32, 2 => Snorm8x4],
};

impl DesenhoDoChao {
    fn layouts(
        &mut self,
        device: &wgpu::Device,
    ) -> &(wgpu::BindGroupLayout, wgpu::BindGroupLayout) {
        self.camada2.get_or_insert_with(|| {
            use wgpu::TextureViewDimension::D2Array;
            (
                layout(
                    device,
                    &[
                        entrada_textura(0, D2Array),
                        entrada_textura(1, D2Array),
                        entrada_textura(2, D2Array),
                    ],
                ),
                layout(device, &[entrada_uniforme(0)]),
            )
        })
    }

    /// Cria, num dos tempos, um dos modos que só existem no outro; `false` se não falta nenhum.
    pub(crate) fn adiantar(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
        molhado: bool,
    ) -> bool {
        let falta = self
            .pipelines
            .keys()
            .map(|&(modo, _)| modo)
            .find(|&modo| !self.pipelines.contains_key(&(modo, molhado)));
        let Some(modo) = falta else {
            return false;
        };
        self.garantir(placa, comum, modo, molhado);
        true
    }

    pub(crate) fn garantir(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
        modo: Modo,
        molhado: bool,
    ) {
        if self.pipelines.contains_key(&(modo, molhado)) {
            return;
        }
        let (m, n, p, piso) = match modo {
            Modo::Misturas { n, p, piso } => (0, n, p, piso),
            Modo::Assado { piso } => (1, 0, 0, piso),
            Modo::Neblina => (2, 0, 0, Piso::Atual),
        };
        let piso = piso as u8;
        // Uma vez por combinação (algumas dezenas no máximo), pela vida do programa.
        let codigo: &'static str = Box::leak(
            format!(
                "const MODO: u32 = {m}u;\nconst N: u32 = {n}u;\nconst P: u32 = {p}u;\nconst PISO: u32 = {piso}u;\n{}{}{}{}{}{}",
                placa::SOMBRA_WGSL,
                include_str!("../comum.wgsl"),
                if molhado {
                    include_str!("../molhado.wgsl")
                } else {
                    include_str!("../seco.wgsl")
                },
                include_str!("../hexagonos.wgsl"),
                include_str!("piso.wgsl"),
                include_str!("chao.wgsl")
            )
            .into_boxed_str(),
        );
        let receita = Receita {
            rotulo: "chao",
            codigo,
            vertices: &[VERTICES],
            fase: Fase::Opaco,
            mistura: None,
            dois_lados: false,
        };
        let (a, b) = self.layouts(&placa.device).clone();
        self.pipelines
            .insert((modo, molhado), placa.pipeline(&receita, &[comum, &a, &b]));
    }
}

/// Um mapa na placa (inteiro, ou só o chão já misturado de um vizinho).
pub struct ChaoNaPlaca {
    pub superficie: Arc<Superficie>,
    vertices: Dono<wgpu::Buffer>,
    indices: Dono<wgpu::Buffer>,
    geometria: Geometria,
    ordem: Vec<usize>,
    /// Conjunto de cada pedaço; `None` sem quadrado nenhum.
    conjunto_de: Vec<Option<u16>>,
    /// Camadas e páginas de cada conjunto.
    modos: Vec<(u8, u8)>,
    tem_assado: bool,
    tem_misturas: bool,
    /// Difusas, pesos e chão pronto.
    pilhas: [Pilha; 3],
    grupo_texturas: wgpu::BindGroup,
    grupo_azulejo: wgpu::BindGroup,
    _azulejo: Dono<wgpu::Buffer>,
    plano: Vec<(Modo, u32, Range<u32>)>,
    pub bytes_textura: usize,
    pub bytes_geometria: usize,
}

impl ChaoNaPlaca {
    /// Buffers e pilhas vazios; [`super::envio::ChaoEmEnvio`] os enche.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn novo(
        placa: &Placa,
        desenho: &mut DesenhoDoChao,
        superficie: Arc<Superficie>,
        geometria: Geometria,
        (ordem, conjunto_de, conjuntos): (Vec<usize>, Vec<Option<u16>>, &[Conjunto]),
        azulejo: &Azulejo,
        (tem_assado, tem_misturas): (bool, bool),
        pilhas: [Pilha; 3],
    ) -> Self {
        let vazio = |bytes: usize, uso| {
            Dono::from(placa.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("chao"),
                size: (bytes as u64).max(4),
                usage: uso | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }))
        };
        let (nv, ni) = (
            geometria.vertices.len() * size_of::<Vertice>(),
            geometria.indices.len() * 4,
        );
        let uniforme = Dono::from(placa.buffer_com(
            "azulejo",
            bytemuck::bytes_of(azulejo),
            wgpu::BufferUsages::UNIFORM,
        ));
        let (texturas_l, azulejo_l) = desenho.layouts(&placa.device).clone();
        let grupo_texturas = grupo(
            &placa.device,
            &texturas_l,
            &pilhas
                .each_ref()
                .map(|p| wgpu::BindingResource::TextureView(&p.vista)),
        );
        let grupo_azulejo = grupo(&placa.device, &azulejo_l, &[uniforme.as_entire_binding()]);
        Self {
            superficie,
            vertices: vazio(nv, wgpu::BufferUsages::VERTEX),
            indices: vazio(ni, wgpu::BufferUsages::INDEX),
            geometria,
            ordem,
            conjunto_de,
            modos: conjuntos
                .iter()
                .map(|c| (c.0.len() as u8, c.paginas().len() as u8))
                .collect(),
            tem_assado,
            tem_misturas,
            bytes_textura: pilhas.iter().map(|p| p.bytes).sum(),
            bytes_geometria: nv + ni,
            pilhas,
            grupo_texturas,
            grupo_azulejo,
            _azulejo: uniforme,
            plano: Vec::new(),
        }
    }

    pub(crate) fn modos_usados(&self, piso: Piso) -> Vec<Modo> {
        let mut m = Vec::new();
        if self.tem_misturas {
            m.extend(
                self.modos
                    .iter()
                    .map(|&(n, p)| Modo::Misturas { n, p, piso }),
            );
        }
        if self.tem_assado || !self.tem_misturas {
            m.push(Modo::Assado { piso });
        }
        m.push(Modo::Neblina);
        m.sort();
        m.dedup();
        m
    }

    pub(crate) fn pilhas(&self) -> &[Pilha; 3] {
        &self.pilhas
    }

    pub(crate) fn gravar_vertices(&self, queue: &wgpu::Queue, em: usize, dados: &[u8]) {
        queue.write_buffer(&self.vertices, em as u64, dados);
    }

    pub(crate) fn gravar_indices(&self, queue: &wgpu::Queue, em: usize, dados: &[u8]) {
        queue.write_buffer(&self.indices, em as u64, dados);
    }

    /// Escolhe o que desenhar: fora da tela não entra; vizinhos do mesmo tipo viram um desenho só.
    pub fn preparar(
        &mut self,
        placa: &Placa,
        desenho: &mut DesenhoDoChao,
        comum: &wgpu::BindGroupLayout,
        visao: &Visao,
        olho: Vec3,
        limites: Limites,
    ) {
        self.plano.clear();
        let piso = desenho.piso;
        for &p in &self.ordem {
            let pedaco = &self.geometria.pedacos[p];
            let Some(conjunto) = self.conjunto_de[p] else {
                continue;
            };
            if !visao.ve(&pedaco.caixa) {
                continue;
            }
            let d = pedaco.caixa.distancia(olho);
            let (modo, conjunto) = if d > limites.neblina {
                (Modo::Neblina, 0)
            } else if self.tem_assado && (d > limites.assado || !self.tem_misturas) {
                (Modo::Assado { piso }, 0)
            } else {
                let (n, p) = self.modos[usize::from(conjunto)];
                (Modo::Misturas { n, p, piso }, u32::from(conjunto))
            };
            let nivel = limites.detalhe.iter().filter(|l| d > **l).count();
            let faixa = pedaco.indices[nivel.min(NIVEIS - 1)].clone();
            self.plano.push((modo, conjunto, faixa));
        }
        self.plano.sort_by_key(|(m, c, f)| (*m, *c, f.start));
        let mut n = 0;
        for i in 0..self.plano.len() {
            let (m, c, f) = self.plano[i].clone();
            if n > 0 {
                let ultimo = &mut self.plano[n - 1];
                if ultimo.0 == m && ultimo.1 == c && ultimo.2.end == f.start {
                    ultimo.2.end = f.end;
                    continue;
                }
            }
            self.plano[n] = (m, c, f);
            n += 1;
        }
        self.plano.truncate(n);
        for (modo, _, _) in &self.plano {
            desenho.garantir(placa, comum, *modo, desenho.molhado);
        }
    }

    pub fn desenhar(&self, desenho: &DesenhoDoChao, passe: &mut wgpu::RenderPass<'_>) {
        if self.plano.is_empty() {
            return;
        }
        passe.set_vertex_buffer(0, self.vertices.slice(..));
        passe.set_index_buffer(self.indices.slice(..), wgpu::IndexFormat::Uint32);
        passe.set_bind_group(2, &self.grupo_texturas, &[]);
        passe.set_bind_group(3, &self.grupo_azulejo, &[]);
        for (modo, conjunto, faixa) in &self.plano {
            if let Some(p) = desenho.pipelines.get(&(*modo, desenho.molhado)) {
                passe.set_pipeline(p);
                passe.draw_indexed(faixa.clone(), 0, *conjunto..*conjunto + 1);
            }
        }
    }

    /// (desenhos, triângulos) do quadro.
    #[must_use]
    pub fn contagem(&self) -> (u32, u64) {
        (
            self.plano.len() as u32,
            self.plano
                .iter()
                .map(|p| u64::from(p.2.len() as u32 / 3))
                .sum(),
        )
    }
}
