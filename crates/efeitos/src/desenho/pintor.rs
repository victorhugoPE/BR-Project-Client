//! Pipelines, buffers fixos e a gravação dos desenhos na passagem principal.
use super::coleta::{Animado, Filas, Objeto, Quadrado, Tipo, Vertice};
use super::filas::Modo;
use super::texto::Glifo;
use super::texturas::{Banco, Ligacao};
use crate::animadas::{MalhasAnimadas, VerticeAnimado};
use crate::fonte::{Atlas, LADO_DO_ATLAS};
use crate::malhas::{Malhas, VerticeDeMalha};
use placa::wgpu::{self, util::DeviceExt};
use placa::{Dono, Fase, Placa, Receita};

use wgpu::VertexStepMode::{Instance, Vertex};

const QUADRADO: &[wgpu::VertexBufferLayout<'static>] = &[wgpu::VertexBufferLayout {
    array_stride: size_of::<Quadrado>() as u64,
    step_mode: Instance,
    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Uint32, 2 => Float32x3, 3 => Float32,
        4 => Float32x3, 5 => Uint32, 6 => Float32x4, 7 => Float32x2, 8 => Float32x4],
}];
const TIRA: &[wgpu::VertexBufferLayout<'static>] = &[wgpu::VertexBufferLayout {
    array_stride: size_of::<Vertice>() as u64,
    step_mode: Vertex,
    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Uint32, 2 => Float32x2, 3 => Uint32, 4 => Float32x4],
}];
const MALHA: &[wgpu::VertexBufferLayout<'static>] = &[
    wgpu::VertexBufferLayout {
        array_stride: size_of::<VerticeDeMalha>() as u64,
        step_mode: Vertex,
        attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x2],
    },
    wgpu::VertexBufferLayout {
        array_stride: size_of::<Objeto>() as u64,
        step_mode: Instance,
        attributes: &wgpu::vertex_attr_array![2 => Float32x3, 3 => Uint32, 4 => Float32x4, 5 => Float32x3,
            6 => Uint32, 7 => Float32x4],
    },
];
const ANIMADA: &[wgpu::VertexBufferLayout<'static>] = &[
    wgpu::VertexBufferLayout {
        array_stride: size_of::<VerticeAnimado>() as u64,
        step_mode: Vertex,
        attributes: &wgpu::vertex_attr_array![0 => Uint32, 1 => Float32x2],
    },
    wgpu::VertexBufferLayout {
        array_stride: size_of::<Animado>() as u64,
        step_mode: Instance,
        attributes: &wgpu::vertex_attr_array![2 => Float32x3, 3 => Uint32, 4 => Float32x4, 5 => Float32x3,
            6 => Uint32, 7 => Float32x4, 8 => Uint32x2, 9 => Float32],
    },
];
const LETRA: &[wgpu::VertexBufferLayout<'static>] = &[wgpu::VertexBufferLayout {
    array_stride: size_of::<Glifo>() as u64,
    step_mode: Instance,
    attributes: &wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4],
}];

const MODOS: [Modo; 6] = [
    Modo::Opaco,
    Modo::Modulado,
    Modo::Alfa,
    Modo::Soma,
    Modo::Clareia,
    Modo::Escurece,
];

fn mistura(m: Modo) -> Option<wgpu::BlendState> {
    use wgpu::BlendFactor as F;
    let (src_factor, dst_factor) = match m {
        Modo::Opaco => return None,
        Modo::Escurece => (F::Zero, F::OneMinusSrc),
        Modo::Modulado => (F::Dst, F::Src),
        Modo::Alfa => (F::One, F::OneMinusSrcAlpha),
        Modo::Soma => (F::One, F::One),
        Modo::Clareia => (F::One, F::OneMinusSrc),
    };
    Some(wgpu::BlendState {
        color: wgpu::BlendComponent {
            src_factor,
            dst_factor,
            operation: wgpu::BlendOperation::Add,
        },
        alpha: wgpu::BlendComponent {
            src_factor: F::Zero,
            dst_factor: F::One,
            operation: wgpu::BlendOperation::Add,
        },
    })
}

struct PorModo {
    quadrado: wgpu::RenderPipeline,
    tira: wgpu::RenderPipeline,
    malha: [wgpu::RenderPipeline; 2],
    animada: wgpu::RenderPipeline,
}

fn textura_entrada(binding: u32, dim: wgpu::TextureViewDimension) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: dim,
            multisampled: false,
        },
        count: None,
    }
}

fn amostrador_entrada(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
        count: None,
    }
}

/// Código de um pipeline com o trecho comum dos efeitos.
macro_rules! tinta {
    ($arq:literal) => {
        concat!(include_str!("tintas.wgsl"), include_str!($arq))
    };
}

pub struct Pintor {
    modos: Vec<PorModo>,
    letra: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    layout_letra: wgpu::BindGroupLayout,
    ambiente: wgpu::Buffer,
    amostrador: wgpu::Sampler,
    atlas: Option<(Dono<wgpu::Texture>, wgpu::BindGroup)>,
    vertices: Option<wgpu::Buffer>,
    indices: Option<wgpu::Buffer>,
    layout_quadros: wgpu::BindGroupLayout,
    cantos: Option<(wgpu::Buffer, wgpu::BindGroup)>,
}

impl Pintor {
    #[must_use]
    pub fn novo(placa: &Placa) -> Self {
        let d = &placa.device;
        let layout = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("efeitos"),
            entries: &[
                textura_entrada(0, wgpu::TextureViewDimension::D2Array),
                amostrador_entrada(1),
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let layout_letra = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("letras"),
            entries: &[
                textura_entrada(0, wgpu::TextureViewDimension::D2),
                amostrador_entrada(1),
            ],
        });
        let layout_quadros = d.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("quadros de malha animada"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Storage { read_only: true },
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let modos = MODOS
            .iter()
            .map(|&m| {
                let fase = if m == Modo::Opaco {
                    Fase::Recortado
                } else {
                    Fase::Transparente
                };
                let receita = |rotulo, codigo, vertices, dois_lados| Receita {
                    rotulo,
                    codigo,
                    vertices,
                    fase,
                    mistura: mistura(m),
                    dois_lados,
                };
                let p = |r: Receita| placa.pipeline(&r, &[&layout]);
                PorModo {
                    quadrado: p(receita(
                        "efeito quadrado",
                        tinta!("quadrado.wgsl"),
                        QUADRADO,
                        true,
                    )),
                    tira: placa.pipeline(
                        &receita("efeito tira", tinta!("tira.wgsl"), TIRA, true),
                        &[&layout, &layout],
                    ),
                    malha: [false, true]
                        .map(|duas| p(receita("efeito malha", tinta!("malha.wgsl"), MALHA, duas))),
                    animada: placa.pipeline(
                        &receita("efeito animada", tinta!("animada.wgsl"), ANIMADA, true),
                        &[&layout, &layout_quadros],
                    ),
                }
            })
            .collect();
        let letra = placa.pipeline_sobre(
            &Receita {
                rotulo: "efeito texto",
                codigo: include_str!("letra.wgsl"),
                vertices: LETRA,
                fase: Fase::Transparente,
                mistura: mistura(Modo::Alfa),
                dois_lados: true,
            },
            &[&layout_letra],
        );
        let ambiente = d.create_buffer(&wgpu::BufferDescriptor {
            label: Some("ambiente dos efeitos"),
            size: 32,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let amostrador = d.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("efeitos"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });
        Self {
            modos,
            letra,
            layout,
            layout_letra,
            ambiente,
            amostrador,
            atlas: None,
            vertices: None,
            indices: None,
            layout_quadros,
            cantos: None,
        }
    }

    #[must_use]
    pub fn ligacao(&self) -> Ligacao<'_> {
        Ligacao {
            layout: &self.layout,
            amostrador: &self.amostrador,
            ambiente: &self.ambiente,
        }
    }

    /// Luz do mundo sobre o que é misturado por alfa e a fumaça, e a cor da neblina (lineares).
    pub fn luz(&self, placa: &Placa, luz: [f32; 3], neblina: [f32; 3]) {
        let dados: [f32; 8] = [
            luz[0], luz[1], luz[2], 1.0, neblina[0], neblina[1], neblina[2], 0.0,
        ];
        placa
            .queue
            .write_buffer(&self.ambiente, 0, bytemuck::cast_slice(&dados));
    }

    pub fn malhas(&mut self, placa: &Placa, m: &Malhas) {
        let buffer = |conteudo: &[u8], usage| {
            (!conteudo.is_empty()).then(|| placa.buffer_com("malhas de efeito", conteudo, usage))
        };
        self.vertices = buffer(
            bytemuck::cast_slice(&m.vertices),
            wgpu::BufferUsages::VERTEX,
        );
        self.indices = buffer(bytemuck::cast_slice(&m.indices), wgpu::BufferUsages::INDEX);
    }

    pub fn malhas_animadas(&mut self, placa: &Placa, m: &MalhasAnimadas) {
        if m.cantos.is_empty() {
            self.cantos = None;
            return;
        }
        let buffer = |conteudo: &[u8], usage| placa.buffer_com("malhas animadas", conteudo, usage);
        let quadros = buffer(
            bytemuck::cast_slice(&m.quadros),
            wgpu::BufferUsages::STORAGE,
        );
        let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("quadros de malha animada"),
            layout: &self.layout_quadros,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: quadros.as_entire_binding(),
            }],
        });
        let cantos = buffer(bytemuck::cast_slice(&m.cantos), wgpu::BufferUsages::VERTEX);
        self.cantos = Some((cantos, grupo));
    }

    pub fn atlas(&mut self, placa: &Placa, atlas: &Atlas) {
        let tamanho = wgpu::Extent3d {
            width: LADO_DO_ATLAS,
            height: LADO_DO_ATLAS,
            depth_or_array_layers: 1,
        };
        let textura = placa.device.create_texture_with_data(
            &placa.queue,
            &wgpu::TextureDescriptor {
                label: Some("fonte"),
                size: tamanho,
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rg8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
                texture_binding_view_dimension: None,
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            &atlas.pixels,
        );
        let vista = textura.create_view(&Default::default());
        let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("fonte"),
            layout: &self.layout_letra,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&vista),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.amostrador),
                },
            ],
        });
        self.atlas = Some((textura.into(), grupo));
    }

    fn por_modo(&self, m: Modo) -> Option<&PorModo> {
        MODOS
            .iter()
            .position(|&x| x == m)
            .and_then(|i| self.modos.get(i))
    }

    /// Desenha a parte da fase; devolve quantos desenhos fez.
    pub fn desenhar(
        &self,
        fase: Fase,
        passe: &mut wgpu::RenderPass<'_>,
        banco: &Banco,
        (malhas, animadas): (&Malhas, &MalhasAnimadas),
        filas: &Filas,
    ) -> u32 {
        if fase == Fase::Opaco {
            return 0;
        }
        let opacos = fase == Fase::Recortado;
        let mut n = 0;
        for (c, tipo, trecho) in &filas.desenhos {
            if (c.modo == Modo::Opaco) != opacos {
                continue;
            }
            let (Some(p), Some(g)) = (self.por_modo(c.modo), banco.grupo(c.vetor)) else {
                continue;
            };
            match tipo {
                Tipo::Objeto => {
                    let (Some(v), Some(i), Some(inst), Some(s)) = (
                        &self.vertices,
                        &self.indices,
                        &filas.objetos.buffer,
                        malhas.secoes.get(c.malha as usize - 1),
                    ) else {
                        continue;
                    };
                    passe.set_pipeline(&p.malha[usize::from(c.duas_faces)]);
                    passe.set_bind_group(1, g, &[]);
                    passe.set_vertex_buffer(0, v.slice(..));
                    passe.set_vertex_buffer(1, inst.slice(..));
                    passe.set_index_buffer(i.slice(..), wgpu::IndexFormat::Uint32);
                    passe.draw_indexed(s.indices.clone(), s.base, trecho.clone());
                }
                Tipo::Animado => {
                    let (Some((cantos, quadros)), Some(inst), Some(s)) = (
                        &self.cantos,
                        &filas.animados.buffer,
                        animadas.secoes.get(c.malha as usize - 1),
                    ) else {
                        continue;
                    };
                    passe.set_pipeline(&p.animada);
                    passe.set_bind_group(1, g, &[]);
                    passe.set_bind_group(2, quadros, &[]);
                    passe.set_vertex_buffer(0, cantos.slice(..));
                    passe.set_vertex_buffer(1, inst.slice(..));
                    passe.draw(s.vertices.clone(), trecho.clone());
                }
                Tipo::Tira => {
                    // Só o anel tem segunda textura (`malha` = vetor dela mais 1).
                    let segundo = c.malha.checked_sub(1).map_or(c.vetor, |v| v as u16);
                    let (Some(b), Some(g2)) = (&filas.tiras.buffer, banco.grupo(segundo)) else {
                        continue;
                    };
                    passe.set_pipeline(&p.tira);
                    passe.set_bind_group(1, g, &[]);
                    passe.set_bind_group(2, g2, &[]);
                    passe.set_vertex_buffer(0, b.slice(..));
                    passe.draw(trecho.clone(), 0..1);
                }
                Tipo::Quadrado => {
                    let Some(b) = &filas.quadrados.buffer else {
                        continue;
                    };
                    passe.set_pipeline(&p.quadrado);
                    passe.set_bind_group(1, g, &[]);
                    passe.set_vertex_buffer(0, b.slice(..));
                    passe.draw(0..6, trecho.clone());
                }
            }
            n += 1;
        }
        n
    }

    /// Os números de dano, na camada de cima; devolve quantos desenhos fez.
    pub fn letras(
        &self,
        passe: &mut wgpu::RenderPass<'_>,
        letras: &super::filas::Fila<Glifo>,
    ) -> u32 {
        let (Some((_, g)), Some(b)) = (&self.atlas, &letras.buffer) else {
            return 0;
        };
        let mut n = 0;
        for (_, trecho) in &letras.trechos {
            passe.set_pipeline(&self.letra);
            passe.set_bind_group(1, g, &[]);
            passe.set_vertex_buffer(0, b.slice(..));
            passe.draw(0..6, trecho.clone());
            n += 1;
        }
        n
    }
}
