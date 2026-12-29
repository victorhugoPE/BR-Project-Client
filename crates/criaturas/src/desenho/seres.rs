//! Os corpos: ossos num buffer só, um desenho instanciado por lote.
use super::profundidade::Profundidade;
use super::texturas::Texturas;
use crate::anim::pose::IDENTIDADE;
use crate::corpo::Modo;
use crate::elenco::{Elenco, Instancia};
use crate::luz::LuzUniforme;
use crate::preparado::Vertice;
use placa::{Fase, Malha, Placa, Receita, wgpu};
use std::ops::Range;
use wgpu::util::DeviceExt;

pub const VERTICE: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Vertice>() as u64,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &wgpu::vertex_attr_array![
        0 => Float32x3, 1 => Snorm8x4, 2 => Float32x2, 3 => Uint16x4, 4 => Unorm8x4
    ],
};
pub const INSTANCIA: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Instancia>() as u64,
    step_mode: wgpu::VertexStepMode::Instance,
    attributes: &wgpu::vertex_attr_array![
        5 => Float32x4, 6 => Float32x4, 7 => Float32x4, 8 => Float32x3, 9 => Uint32,
        10 => Unorm8x4, 11 => Uint32
    ],
};
const VERTICES: &[wgpu::VertexBufferLayout<'static>] = &[VERTICE, INSTANCIA];

macro_rules! codigo {
    ($lampadas:literal) => {
        concat!(
            placa::sombra_wgsl!(),
            include_str!("wgsl/comum.wgsl"),
            include_str!($lampadas),
            include_str!("wgsl/ser.wgsl")
        )
    };
}

/// Sem lâmpada nenhuma, e com elas.
const CODIGOS: [&str; 2] = [
    codigo!("wgsl/sem_lampadas.wgsl"),
    codigo!("wgsl/lampadas.wgsl"),
];

fn mistura(modo: Modo) -> Option<wgpu::BlendState> {
    match modo {
        Modo::Opaco | Modo::Recorte => None,
        Modo::Mistura => Some(wgpu::BlendState::ALPHA_BLENDING),
        // Brighten: 1, 1 - cor da fonte.
        Modo::Soma => Some(wgpu::BlendState {
            color: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::One,
                dst_factor: wgpu::BlendFactor::OneMinusSrc,
                operation: wgpu::BlendOperation::Add,
            },
            alpha: wgpu::BlendComponent::OVER,
        }),
    }
}

fn fase(modo: Modo) -> Fase {
    match modo {
        Modo::Opaco => Fase::Opaco,
        Modo::Recorte => Fase::Recortado,
        Modo::Mistura | Modo::Soma => Fase::Transparente,
    }
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct MaterialUniforme {
    cor: [f32; 4],
    corte: f32,
    soma: f32,
    translucido: f32,
    fosco: f32,
    emissivo: [f32; 4],
}

pub fn entrada_uniforme(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

pub fn entrada_textura(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

pub fn entrada_amostrador(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
        count: None,
    }
}

pub fn layout(
    placa: &Placa,
    rotulo: &str,
    entradas: &[wgpu::BindGroupLayoutEntry],
) -> wgpu::BindGroupLayout {
    placa
        .device
        .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some(rotulo),
            entries: entradas,
        })
}

/// Buffer que cresce em potências de dois; devolve `true` quando é novo.
pub fn garantir(
    placa: &Placa,
    buffer: &mut wgpu::Buffer,
    bytes: u64,
    uso: wgpu::BufferUsages,
) -> bool {
    if bytes <= buffer.size() {
        return false;
    }
    *buffer = novo_buffer(placa, bytes.next_power_of_two(), uso);
    true
}

pub fn novo_buffer(placa: &Placa, bytes: u64, uso: wgpu::BufferUsages) -> wgpu::Buffer {
    placa.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("criaturas"),
        size: bytes,
        usage: uso | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

struct Desenho {
    modo: Modo,
    /// Portas e barcos não fazem sombra, como no cliente anterior.
    faz_sombra: bool,
    malha: usize,
    material: usize,
    instancias: Range<u32>,
}

pub struct Corpos {
    /// Por [`CODIGOS`] e modo. Todos criados na abertura: um que falte no meio do jogo trava o celular.
    pipelines: [[wgpu::RenderPipeline; 4]; 2],
    /// Alguma lâmpada, tocha ou magia alcança a cena neste quadro.
    pub com_lampadas: bool,
    layout_globais: wgpu::BindGroupLayout,
    layout_material: wgpu::BindGroupLayout,
    pub luz: wgpu::Buffer,
    ossos: wgpu::Buffer,
    globais: wgpu::BindGroup,
    instancias: wgpu::Buffer,
    malhas: Vec<Option<Malha>>,
    materiais: Vec<Option<wgpu::BindGroup>>,
    branca: wgpu::TextureView,
    desenhos: Vec<Desenho>,
    ordem: Vec<(Modo, usize, usize)>,
    rascunho: Vec<Instancia>,
    sem_sombra: Vec<usize>,
}

fn grupo_globais(
    placa: &Placa,
    layout: &wgpu::BindGroupLayout,
    luz: &wgpu::Buffer,
    ossos: &wgpu::Buffer,
) -> wgpu::BindGroup {
    placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("criaturas"),
        layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: luz.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: ossos.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::Sampler(placa.amostrador()),
            },
        ],
    })
}

impl Corpos {
    #[must_use]
    pub fn novo(placa: &Placa, sombra: &wgpu::BindGroupLayout) -> Self {
        let ossos_entrada = wgpu::BindGroupLayoutEntry {
            binding: 1,
            visibility: wgpu::ShaderStages::VERTEX,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only: true },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        };
        let layout_globais = layout(
            placa,
            "globais dos seres",
            &[entrada_uniforme(0), ossos_entrada, entrada_amostrador(2)],
        );
        let layout_material = layout(
            placa,
            "material dos seres",
            &[entrada_textura(0), entrada_uniforme(1)],
        );
        let modos = [Modo::Opaco, Modo::Recorte, Modo::Mistura, Modo::Soma];
        let pipeline = |codigo, modo| {
            placa.pipeline(
                &Receita {
                    rotulo: "seres",
                    codigo,
                    vertices: VERTICES,
                    fase: fase(modo),
                    mistura: mistura(modo),
                    dois_lados: true,
                },
                &[&layout_globais, &layout_material, sombra],
            )
        };
        let pipelines = CODIGOS.map(|codigo| modos.map(|modo| pipeline(codigo, modo)));
        let luz = novo_buffer(
            placa,
            size_of::<LuzUniforme>() as u64,
            wgpu::BufferUsages::UNIFORM,
        );
        // 4096 ossos: perto de 60 seres sem realocar.
        let ossos = novo_buffer(placa, 4096 * 48, wgpu::BufferUsages::STORAGE);
        // A vaga zero é a identidade dos modelos rígidos; os quadros só sobem os ossos mexidos.
        placa
            .queue
            .write_buffer(&ossos, 0, bytemuck::cast_slice(&IDENTIDADE));
        let globais = grupo_globais(placa, &layout_globais, &luz, &ossos);
        let branca = placa
            .device
            .create_texture_with_data(
                &placa.queue,
                &wgpu::TextureDescriptor {
                    label: Some("branca"),
                    size: wgpu::Extent3d {
                        width: 1,
                        height: 1,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    usage: wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                    texture_binding_view_dimension: None,
                },
                wgpu::util::TextureDataOrder::LayerMajor,
                &[255; 4],
            )
            .create_view(&Default::default());
        Self {
            pipelines,
            com_lampadas: true,
            layout_globais,
            layout_material,
            instancias: novo_buffer(
                placa,
                256 * size_of::<Instancia>() as u64,
                wgpu::BufferUsages::VERTEX,
            ),
            luz,
            ossos,
            globais,
            malhas: Vec::new(),
            materiais: Vec::new(),
            branca,
            desenhos: Vec::new(),
            ordem: Vec::new(),
            rascunho: Vec::new(),
            sem_sombra: Vec::new(),
        }
    }

    #[must_use]
    pub fn triangulos(&self, e: &Elenco) -> u32 {
        self.desenhos
            .iter()
            .map(|d| e.acervo.malhas[d.malha].indices.len() as u32 / 3 * d.instancias.len() as u32)
            .sum()
    }

    #[must_use]
    pub fn desenhos(&self) -> u32 {
        self.desenhos.len() as u32
    }

    fn enviar_ossos(&mut self, placa: &Placa, e: &mut Elenco) {
        let bytes = (e.ossos.len() * size_of_val(&e.ossos[0])) as u64;
        if garantir(placa, &mut self.ossos, bytes, wgpu::BufferUsages::STORAGE) {
            self.globais = grupo_globais(placa, &self.layout_globais, &self.luz, &self.ossos);
            placa
                .queue
                .write_buffer(&self.ossos, 0, bytemuck::cast_slice(&e.ossos));
            e.sujos.clear();
            return;
        }
        // Trechos vizinhos viram uma escrita só.
        let mut trecho: Option<(u32, u32)> = None;
        let escrever = |(de, ate): (u32, u32)| {
            if let Some(dados) = e.ossos.get(de as usize..ate as usize) {
                placa.queue.write_buffer(
                    &self.ossos,
                    u64::from(de) * 48,
                    bytemuck::cast_slice(dados),
                );
            }
        };
        for &(inicio, n) in &e.sujos {
            trecho = match trecho {
                Some((de, ate)) if inicio <= ate => Some((de, ate.max(inicio + n))),
                Some(t) => {
                    escrever(t);
                    Some((inicio, inicio + n))
                }
                None => Some((inicio, inicio + n)),
            };
        }
        if let Some(t) = trecho {
            escrever(t);
        }
        e.sujos.clear();
    }

    fn malha(&mut self, placa: &Placa, e: &Elenco, i: usize, orcamento: &mut usize) -> bool {
        if self.malhas.len() <= i {
            self.malhas.resize_with(e.acervo.malhas.len(), || None);
        }
        if self.malhas[i].is_some() {
            return true;
        }
        if *orcamento == 0 {
            return false;
        }
        let m = &e.acervo.malhas[i];
        if m.vertices.is_empty() || m.indices.is_empty() {
            return false;
        }
        self.malhas[i] = Some(Malha::nova(placa, &m.no, &m.vertices, &m.indices));
        let bytes = m.vertices.len() * size_of::<Vertice>() + m.indices.len() * 2;
        *orcamento = orcamento.saturating_sub(bytes);
        true
    }

    fn material(&mut self, placa: &Placa, e: &Elenco, texturas: &Texturas, i: usize) -> bool {
        if self.materiais.len() <= i {
            self.materiais
                .resize_with(e.acervo.materiais.len(), || None);
        }
        if self.materiais[i].is_some() {
            return true;
        }
        let m = &e.acervo.materiais[i];
        let vista = match &m.textura {
            None => &self.branca,
            // Sem a textura a peça não aparece: nunca um corpo branco.
            Some(nome) => match texturas.ver(nome) {
                Some(v) => v,
                None => return false,
            },
        };
        let uniforme = placa.buffer_com(
            "material",
            bytemuck::bytes_of(&MaterialUniforme {
                cor: m.cor,
                corte: m.corte,
                soma: f32::from(u8::from(m.modo == Modo::Soma)),
                translucido: f32::from(u8::from(matches!(m.modo, Modo::Mistura | Modo::Soma))),
                fosco: f32::from(u8::from(m.fosco)),
                emissivo: [
                    m.emissivo[0],
                    m.emissivo[1],
                    m.emissivo[2],
                    f32::from(u8::from(m.uma_face)),
                ],
            }),
            wgpu::BufferUsages::UNIFORM,
        );
        self.materiais[i] = Some(placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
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
            ],
        }));
        true
    }

    pub fn preparar(
        &mut self,
        placa: &Placa,
        e: &mut Elenco,
        texturas: &Texturas,
        mut orcamento: usize,
    ) {
        self.enviar_ossos(placa, e);
        for i in e.acervo.soltos.malhas.drain(..) {
            if let Some(m) = self.malhas.get_mut(i) {
                *m = None;
            }
        }
        for i in e.acervo.soltos.materiais.drain(..) {
            if let Some(m) = self.materiais.get_mut(i) {
                *m = None;
            }
        }
        let mut ordem = std::mem::take(&mut self.ordem);
        e.lotes_do_quadro(&mut ordem);
        self.desenhos.clear();
        self.rascunho.clear();
        self.sem_sombra.clear();
        self.sem_sombra.extend(
            e.objetos
                .values()
                .filter(|o| o.item.is_none())
                .flat_map(|o| o.partes.iter().map(|p| p.lote)),
        );
        for &(modo, lote, lista) in &ordem {
            let l = e.acervo.lotes[lote];
            if !self.malha(placa, e, l.malha, &mut orcamento)
                || !self.material(placa, e, texturas, l.material)
            {
                continue;
            }
            let de = self.rascunho.len() as u32;
            self.rascunho
                .extend(e.instancias[lista].iter().map(|&(_, i)| i));
            self.desenhos.push(Desenho {
                modo,
                faz_sombra: !self.sem_sombra.contains(&lote),
                malha: l.malha,
                material: l.material,
                instancias: de..self.rascunho.len() as u32,
            });
        }
        self.ordem = ordem;
        // Opaco e recorte saem em qualquer ordem (quem decide é a profundidade): juntar pelo
        // material e pela malha poupa trocas. Os translúcidos ficam de trás para a frente.
        self.desenhos.sort_by_key(|d| match d.modo {
            Modo::Opaco | Modo::Recorte => (d.modo as u8, d.material, d.malha),
            Modo::Mistura | Modo::Soma => (u8::MAX, 0, 0),
        });
        if self.rascunho.is_empty() {
            return;
        }
        let bytes: &[u8] = bytemuck::cast_slice(&self.rascunho);
        garantir(
            placa,
            &mut self.instancias,
            bytes.len() as u64,
            wgpu::BufferUsages::VERTEX,
        );
        placa.queue.write_buffer(&self.instancias, 0, bytes);
    }

    /// O grupo da luz, para as sombras usarem o mesmo.
    #[must_use]
    pub fn globais(&self) -> (&wgpu::BindGroupLayout, &wgpu::BindGroup) {
        (&self.layout_globais, &self.globais)
    }

    #[must_use]
    pub fn layouts(&self) -> (&wgpu::BindGroupLayout, &wgpu::BindGroupLayout) {
        (&self.layout_globais, &self.layout_material)
    }

    /// Todos os corpos do quadro, só com profundidade.
    pub fn gravar_profundidade(&self, p: &Profundidade, passe: &mut wgpu::RenderPass<'_>) {
        let Some(pipelines) = p.pipelines() else {
            return;
        };
        passe.set_bind_group(0, &p.grupo, &[]);
        passe.set_bind_group(1, &self.globais, &[]);
        passe.set_vertex_buffer(1, self.instancias.slice(..));
        for d in self.desenhos.iter().filter(|d| d.faz_sombra) {
            let (Some(Some(malha)), Some(Some(material))) =
                (self.malhas.get(d.malha), self.materiais.get(d.material))
            else {
                continue;
            };
            passe.set_pipeline(&pipelines[usize::from(d.modo != Modo::Opaco)]);
            passe.set_bind_group(2, material, &[]);
            malha.desenhar(passe, d.instancias.clone());
        }
    }

    /// Corpos, armas, itens, portas e barcos no mapa de sombra, da `vista` dada. O invisível
    /// e o translúcido não fazem sombra.
    pub fn projetar(
        &self,
        p: &Profundidade,
        vista: &wgpu::BindGroup,
        passe: &mut wgpu::RenderPass<'_>,
    ) -> u32 {
        let mut desenhos = 0;
        let Some(pipelines) = p.pipelines() else {
            return 0;
        };
        passe.set_bind_group(0, vista, &[]);
        passe.set_bind_group(1, &self.globais, &[]);
        passe.set_vertex_buffer(1, self.instancias.slice(..));
        let opacos = self
            .desenhos
            .iter()
            .filter(|d| matches!(d.modo, Modo::Opaco | Modo::Recorte));
        for d in opacos {
            let (Some(Some(malha)), Some(Some(material))) =
                (self.malhas.get(d.malha), self.materiais.get(d.material))
            else {
                continue;
            };
            passe.set_pipeline(&pipelines[usize::from(d.modo != Modo::Opaco)]);
            passe.set_bind_group(2, material, &[]);
            malha.desenhar(passe, d.instancias.clone());
            desenhos += 1;
        }
        desenhos
    }

    pub fn desenhar(&self, atual: Fase, passe: &mut wgpu::RenderPass<'_>) {
        // O que já está ligado no passe.
        let (mut modo, mut ligado) = (None, None);
        for d in self.desenhos.iter().filter(|d| fase(d.modo) == atual) {
            let (Some(Some(malha)), Some(Some(material))) =
                (self.malhas.get(d.malha), self.materiais.get(d.material))
            else {
                continue;
            };
            if modo.is_none() {
                passe.set_bind_group(1, &self.globais, &[]);
                passe.set_vertex_buffer(1, self.instancias.slice(..));
            }
            if modo.replace(d.modo) != Some(d.modo) {
                passe
                    .set_pipeline(&self.pipelines[usize::from(self.com_lampadas)][d.modo as usize]);
            }
            if ligado.replace(d.material) != Some(d.material) {
                passe.set_bind_group(2, material, &[]);
            }
            malha.desenhar(passe, d.instancias.clone());
        }
    }
}
