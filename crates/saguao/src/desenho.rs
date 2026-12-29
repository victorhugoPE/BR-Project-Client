//! O que vai para a placa: pipelines, texturas, malhas do personagem e o estado de cada tela.
use crate::figura::{Preparada, Vertice};
use crate::luz::{Estudio, PEITO_ALCANCE, PEITO_POSICAO, PEITO_QUEDA, peito_cor};
use crate::memoria::{Buffer, Memoria, Textura};
use criaturas::{FormatoDeImagem, Imagem};
use glam::{Mat4, Vec3};
use placa::{Fase, Placa, Receita, wgpu};
use std::collections::{HashMap, HashSet};

const VERTICES: &[wgpu::VertexBufferLayout<'static>] = &[wgpu::VertexBufferLayout {
    array_stride: size_of::<Vertice>() as u64,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &wgpu::vertex_attr_array![
        0 => Float32x3, 1 => Snorm8x4, 2 => Float32x2, 3 => Uint16x4, 4 => Unorm8x4
    ],
}];
/// Bytes de textura por passo: perto de 1 ms no Mac. Uma textura maior sobe inteira.
const PASSO_DE_TEXTURA: usize = 512 * 1024;
/// Acima do maior personagem (8 peles com as mesmas juntas, mais as peças presas).
const OSSOS: u64 = 512;

#[repr(C)]
#[derive(Debug, Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Cena {
    modelo: [[f32; 4]; 4],
    ambiente: [f32; 4],
    ceu: [f32; 4],
    solo: [f32; 4],
    direcao: [[f32; 4]; 3],
    cor: [[f32; 4]; 3],
    peito: [f32; 4],
    peito_cor: [f32; 4],
    placa: [f32; 4],
}

fn com(v: Vec3, w: f32) -> [f32; 4] {
    [v.x, v.y, v.z, w]
}

impl Cena {
    /// `peito`: o giro do grupo do personagem, quando ele tem a luz do peito.
    #[must_use]
    pub fn nova(
        estudio: &Estudio,
        modelo: Mat4,
        peito: Option<Mat4>,
        escala_da_placa: f32,
        alvo: (u32, u32),
    ) -> Self {
        let p = peito.map(|g| g.transform_point3(PEITO_POSICAO));
        Self {
            modelo: modelo.to_cols_array_2d(),
            ambiente: com(estudio.ambiente, estudio.exposicao),
            ceu: com(estudio.ceu, estudio.sombra),
            solo: com(estudio.solo, estudio.sombra_fria),
            direcao: estudio.direcionais.map(|(d, _)| com(d, 0.0)),
            cor: estudio.direcionais.map(|(_, c)| com(c, 0.0)),
            peito: p.map_or([0.0; 4], |p| com(p, PEITO_ALCANCE)),
            peito_cor: com(peito_cor(), PEITO_QUEDA),
            placa: [escala_da_placa, alvo.0 as f32, alvo.1 as f32, 0.0],
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct MaterialUniforme {
    cor: [f32; 4],
    corte: f32,
    transparente: f32,
    sobra: [f32; 2],
}

/// Como `placa::Malha`, mas com os buffers destruídos ao sair.
struct Malha {
    vertices: Buffer,
    indices: Buffer,
    formato: wgpu::IndexFormat,
    quantos: u32,
}

impl Malha {
    fn nova(placa: &Placa, memoria: &Memoria, vertices: &[Vertice], indices: &[u32]) -> Self {
        // Índices de 16 bits quando cabem: metade da leitura de memória no celular.
        let curtos: Option<Vec<u16>> = indices.iter().map(|&i| u16::try_from(i).ok()).collect();
        let (bytes, formato): (&[u8], _) = match &curtos {
            Some(c) => (bytemuck::cast_slice(c), wgpu::IndexFormat::Uint16),
            None => (bytemuck::cast_slice(indices), wgpu::IndexFormat::Uint32),
        };
        // O WebGPU exige tamanho múltiplo de 4; o `create_buffer_init` completa.
        Self {
            vertices: memoria.buffer_com(
                placa,
                "malha do saguao",
                bytemuck::cast_slice(vertices),
                wgpu::BufferUsages::VERTEX,
            ),
            indices: memoria.buffer_com(
                placa,
                "indices do saguao",
                bytes,
                wgpu::BufferUsages::INDEX,
            ),
            formato,
            quantos: indices.len() as u32,
        }
    }

    fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>, copias: u32) {
        passe.set_vertex_buffer(0, self.vertices.slice(..));
        passe.set_index_buffer(self.indices.slice(..), self.formato);
        passe.draw_indexed(0..self.quantos, 0, 0..copias);
    }
}

struct Material {
    grupo: wgpu::BindGroup,
    transparente: bool,
    _uniforme: Buffer,
}

pub struct FiguraNaPlaca {
    malhas: Vec<(Malha, usize)>,
    /// `None`: textura que não veio; a peça não aparece (nunca um corpo branco).
    materiais: Vec<Option<Material>>,
    /// Nomes em `Pintor::texturas` que esta figura usa.
    texturas: Vec<String>,
}

impl FiguraNaPlaca {
    #[must_use]
    pub fn texturas(&self) -> &[String] {
        &self.texturas
    }

    #[must_use]
    pub fn desenhos(&self) -> usize {
        self.malhas.len()
    }
}

pub struct TelaNaPlaca {
    cena: Buffer,
    ossos: Buffer,
    grupo: wgpu::BindGroup,
}

/// O que vai no chão, debaixo do personagem.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Chao {
    Nada,
    /// A placa do palco do cliente anterior.
    Losango,
    /// A sombra do sol e a do contato, sobre o piso da paisagem.
    Sombra,
}

pub struct Pintor {
    opaco: wgpu::RenderPipeline,
    transparente: wgpu::RenderPipeline,
    palco: wgpu::RenderPipeline,
    sombra: wgpu::RenderPipeline,
    contato: wgpu::RenderPipeline,
    /// Cópias da sombra: menos no celular.
    copias_da_sombra: u32,
    layout_cena: wgpu::BindGroupLayout,
    layout_material: wgpu::BindGroupLayout,
    texturas: HashMap<String, (wgpu::TextureView, Textura)>,
    branca: (wgpu::TextureView, Textura),
    memoria: Memoria,
}

fn entrada(
    binding: u32,
    visibility: wgpu::ShaderStages,
    ty: wgpu::BindingType,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty,
        count: None,
    }
}

fn buffer(tipo: wgpu::BufferBindingType) -> wgpu::BindingType {
    wgpu::BindingType::Buffer {
        ty: tipo,
        has_dynamic_offset: false,
        min_binding_size: None,
    }
}

fn formato(i: &Imagem) -> (wgpu::TextureFormat, u32, u32) {
    use wgpu::{AstcBlock, AstcChannel, TextureFormat as T};
    match (i.formato, i.srgb) {
        (FormatoDeImagem::Rgba8, false) => (T::Rgba8Unorm, 1, 4),
        (FormatoDeImagem::Rgba8, true) => (T::Rgba8UnormSrgb, 1, 4),
        (FormatoDeImagem::Bc7, false) => (T::Bc7RgbaUnorm, 4, 16),
        (FormatoDeImagem::Bc7, true) => (T::Bc7RgbaUnormSrgb, 4, 16),
        (FormatoDeImagem::Astc4x4, srgb) => (
            T::Astc {
                block: AstcBlock::B4x4,
                channel: if srgb {
                    AstcChannel::UnormSrgb
                } else {
                    AstcChannel::Unorm
                },
            },
            4,
            16,
        ),
    }
}

fn textura(placa: &Placa, memoria: &Memoria, i: &Imagem) -> Option<(wgpu::TextureView, Textura)> {
    let lida = match i.formato {
        FormatoDeImagem::Astc4x4 => placa.capacidades().astc,
        FormatoDeImagem::Bc7 => placa.capacidades().bc,
        FormatoDeImagem::Rgba8 => true,
    };
    if !lida || i.niveis.is_empty() || i.largura == 0 || i.altura == 0 {
        return None;
    }
    let (format, bloco, bytes) = formato(i);
    let tamanho = wgpu::Extent3d {
        width: i.largura,
        height: i.altura,
        depth_or_array_layers: 1,
    };
    let t = memoria.textura(
        placa,
        &wgpu::TextureDescriptor {
            label: Some("saguao"),
            size: tamanho,
            mip_level_count: i.niveis.len() as u32,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: None,
        },
        i.niveis.iter().map(Vec::len).sum(),
    );
    for (n, nivel) in (0u32..).zip(&i.niveis) {
        let blocos = |lado: u32| (lado >> n).max(1).div_ceil(bloco);
        let (x, y) = (blocos(i.largura), blocos(i.altura));
        if nivel.len() < (x * y * bytes) as usize {
            return None;
        }
        placa.queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &t,
                mip_level: n,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            nivel,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(x * bytes),
                rows_per_image: Some(y),
            },
            wgpu::Extent3d {
                width: x * bloco,
                height: y * bloco,
                depth_or_array_layers: 1,
            },
        );
    }
    Some((t.create_view(&Default::default()), t))
}

impl Pintor {
    #[must_use]
    pub fn novo(placa: &Placa, memoria: Memoria, celular: bool) -> Self {
        use wgpu::ShaderStages as E;
        let layout = |label, entries: &[wgpu::BindGroupLayoutEntry]| {
            placa
                .device
                .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                    label: Some(label),
                    entries,
                })
        };
        let layout_cena = layout(
            "cena do saguao",
            &[
                entrada(
                    0,
                    E::VERTEX_FRAGMENT,
                    buffer(wgpu::BufferBindingType::Uniform),
                ),
                entrada(
                    1,
                    E::VERTEX,
                    buffer(wgpu::BufferBindingType::Storage { read_only: true }),
                ),
            ],
        );
        let layout_material = layout(
            "material do saguao",
            &[
                entrada(
                    0,
                    E::FRAGMENT,
                    wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                ),
                entrada(1, E::FRAGMENT, buffer(wgpu::BufferBindingType::Uniform)),
                entrada(
                    2,
                    E::FRAGMENT,
                    wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                ),
            ],
        );
        let corpo = |fase, mistura| {
            placa.pipeline(
                &Receita {
                    rotulo: "saguao-corpo",
                    codigo: include_str!("wgsl/corpo.wgsl"),
                    vertices: VERTICES,
                    fase,
                    mistura,
                    dois_lados: true,
                },
                &[&layout_cena, &layout_material],
            )
        };
        let premultiplicada = Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING);
        let opaco = corpo(Fase::Opaco, None);
        let transparente = corpo(Fase::Transparente, premultiplicada);
        let palco = placa.pipeline(
            &Receita {
                rotulo: "saguao-palco",
                codigo: include_str!("wgsl/palco.wgsl"),
                vertices: &[],
                fase: Fase::Transparente,
                mistura: premultiplicada,
                dois_lados: true,
            },
            &[&layout_cena],
        );
        let maximo = wgpu::BlendComponent {
            src_factor: wgpu::BlendFactor::One,
            dst_factor: wgpu::BlendFactor::One,
            operation: wgpu::BlendOperation::Max,
        };
        let no_piso = |rotulo, codigo, vertices| {
            placa.pipeline(
                &Receita {
                    rotulo,
                    codigo,
                    vertices,
                    fase: Fase::Transparente,
                    mistura: Some(wgpu::BlendState {
                        color: maximo,
                        alpha: maximo,
                    }),
                    dois_lados: true,
                },
                &[&layout_cena],
            )
        };
        let sombra = no_piso(
            "saguao-sombra",
            concat!(
                include_str!("wgsl/chao.wgsl"),
                include_str!("wgsl/sombra.wgsl")
            ),
            VERTICES,
        );
        let contato = no_piso(
            "saguao-contato",
            concat!(
                include_str!("wgsl/chao.wgsl"),
                include_str!("wgsl/contato.wgsl")
            ),
            &[],
        );
        let branca = memoria.textura(
            placa,
            &wgpu::TextureDescriptor {
                label: Some("branca"),
                size: wgpu::Extent3d::default(),
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
                texture_binding_view_dimension: None,
            },
            4,
        );
        placa.queue.write_texture(
            branca.as_image_copy(),
            &[255; 4],
            wgpu::TexelCopyBufferLayout::default(),
            wgpu::Extent3d::default(),
        );
        let branca = (branca.create_view(&Default::default()), branca);
        Self {
            opaco,
            transparente,
            palco,
            sombra,
            contato,
            copias_da_sombra: if celular { 17 } else { 33 },
            layout_cena,
            layout_material,
            texturas: HashMap::new(),
            branca,
            memoria,
        }
    }

    /// Sobe um passo de texturas; as já conhecidas pelo nome não sobem de novo. `true`: não
    /// falta nenhuma e `subir` pode montar o personagem.
    pub fn subir_texturas(&mut self, placa: &Placa, imagens: &mut HashMap<String, Imagem>) -> bool {
        let mut gastos = 0;
        let faltam: Vec<String> = imagens
            .keys()
            .filter(|nome| !self.texturas.contains_key(*nome))
            .cloned()
            .collect();
        for nome in faltam {
            if gastos >= PASSO_DE_TEXTURA {
                return false;
            }
            match imagens
                .get(&nome)
                .and_then(|i| textura(placa, &self.memoria, i))
            {
                Some(t) => {
                    gastos += t.1.bytes();
                    self.texturas.insert(nome, t);
                }
                // Formato que a placa não lê: a peça não aparece, e não se tenta de novo.
                None => {
                    imagens.remove(&nome);
                }
            }
        }
        true
    }

    pub fn subir(&self, placa: &Placa, p: &Preparada) -> FiguraNaPlaca {
        let materiais = p
            .materiais
            .iter()
            .map(|m| {
                let vista = match &m.textura {
                    None => &self.branca.0,
                    Some(nome) => &self.texturas.get(nome)?.0,
                };
                let uniforme = self.memoria.buffer_com(
                    placa,
                    "material do saguao",
                    bytemuck::bytes_of(&MaterialUniforme {
                        cor: m.cor,
                        corte: m.corte,
                        transparente: f32::from(u8::from(m.transparente)),
                        sobra: [0.0; 2],
                    }),
                    wgpu::BufferUsages::UNIFORM,
                );
                let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("material"),
                    layout: &self.layout_material,
                    entries: &[
                        wgpu::BindGroupEntry {
                            binding: 0,
                            resource: wgpu::BindingResource::TextureView(vista),
                        },
                        wgpu::BindGroupEntry {
                            binding: 1,
                            resource: uniforme.as_entire_binding(),
                        },
                        wgpu::BindGroupEntry {
                            binding: 2,
                            resource: wgpu::BindingResource::Sampler(placa.amostrador()),
                        },
                    ],
                });
                Some(Material {
                    grupo,
                    transparente: m.transparente,
                    _uniforme: uniforme,
                })
            })
            .collect();
        let malhas = p
            .malhas
            .iter()
            .filter(|m| !m.indices.is_empty())
            .map(|m| {
                (
                    Malha::nova(placa, &self.memoria, &m.vertices, &m.indices),
                    m.material,
                )
            })
            .collect();
        let texturas = p
            .materiais
            .iter()
            .filter_map(|m| m.textura.clone())
            .collect();
        FiguraNaPlaca {
            malhas,
            materiais,
            texturas,
        }
    }

    #[must_use]
    pub fn bytes_de_textura(&self) -> usize {
        self.texturas.values().map(|t| t.1.bytes()).sum()
    }

    /// Destrói as texturas que nenhuma figura na placa usa mais.
    pub fn manter(&mut self, usadas: &HashSet<String>) {
        self.texturas.retain(|nome, _| usadas.contains(nome));
    }

    #[must_use]
    pub fn tela(&self, placa: &Placa) -> TelaNaPlaca {
        let novo = |label, size, usage| {
            self.memoria.buffer(
                placa,
                &wgpu::BufferDescriptor {
                    label: Some(label),
                    size,
                    usage: usage | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                },
            )
        };
        let cena = novo(
            "cena",
            size_of::<Cena>() as u64,
            wgpu::BufferUsages::UNIFORM,
        );
        let ossos = novo("ossos", OSSOS * 48, wgpu::BufferUsages::STORAGE);
        let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("cena"),
            layout: &self.layout_cena,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: cena.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: ossos.as_entire_binding(),
                },
            ],
        });
        TelaNaPlaca { cena, ossos, grupo }
    }

    pub fn escrever(
        &self,
        placa: &Placa,
        tela: &TelaNaPlaca,
        cena: &Cena,
        ossos: &[[[f32; 4]; 3]],
    ) {
        placa
            .queue
            .write_buffer(&tela.cena, 0, bytemuck::bytes_of(cena));
        let cabem = ossos.len().min(OSSOS as usize);
        placa
            .queue
            .write_buffer(&tela.ossos, 0, bytemuck::cast_slice(&ossos[..cabem]));
    }

    /// Uma fase do personagem, com o chão dele.
    pub fn desenhar(
        &self,
        fase: Fase,
        passe: &mut wgpu::RenderPass<'_>,
        tela: &TelaNaPlaca,
        figura: &FiguraNaPlaca,
        chao: Chao,
    ) {
        if fase == Fase::Recortado {
            return;
        }
        let transparente = fase == Fase::Transparente;
        passe.set_bind_group(1, &tela.grupo, &[]);
        match chao {
            Chao::Losango if transparente => {
                passe.set_pipeline(&self.palco);
                passe.draw(0..54, 0..1);
            }
            Chao::Sombra if transparente => {
                passe.set_pipeline(&self.contato);
                passe.draw(0..6, 0..1);
                passe.set_pipeline(&self.sombra);
                for (malha, material) in &figura.malhas {
                    // Peça sem textura não aparece, e não faz sombra.
                    if figura.materiais.get(*material).is_some_and(Option::is_some) {
                        malha.desenhar(passe, self.copias_da_sombra);
                    }
                }
            }
            _ => {}
        }
        passe.set_pipeline(if transparente {
            &self.transparente
        } else {
            &self.opaco
        });
        for (malha, material) in &figura.malhas {
            let Some(Some(m)) = figura.materiais.get(*material) else {
                continue;
            };
            if m.transparente == transparente {
                passe.set_bind_group(2, &m.grupo, &[]);
                malha.desenhar(passe, 1);
            }
        }
    }
}
