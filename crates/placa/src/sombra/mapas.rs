//! As texturas das sombras na placa e as passagens que as enchem.
use super::passagem::{Obra, Par, VAGAS};
use super::{Cascata, Feito, Plano, Sombra, Tique, vista_da_luz};
use crate::{Dono, Parte, Placa};
use bytemuck::Zeroable;
use glam::{Mat4, Vec3};
use std::cell::Cell;

const FORMATO: wgpu::TextureFormat = wgpu::TextureFormat::Depth16Unorm;
const VIES: wgpu::DepthBiasState = wgpu::DepthBiasState {
    constant: 2,
    slope_scale: 2.0,
    clamp: 0.0,
};
const CASCATAS: usize = 3;
/// Nenhum ser na sombra de verdade: a mancha vale para todos.
const SEM_SERES_M: f32 = 0.0;

#[repr(C)]
#[derive(Debug, Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Uniforme {
    matrizes: [[[f32; 4]; 4]; CASCATAS],
    /// Pés do jogador; w: quantas cascatas.
    foco: [f32; 4],
    /// Começo e fim do sumiço, leituras por ponto, um texel em uv.
    alcance: [f32; 4],
    /// Afastamento pela normal em cada cascata (m); w: até onde os seres projetam.
    recuo: [f32; 4],
    /// Quanto tira por canal; w: ligada.
    forca: [f32; 4],
    /// Jogador em uv, alcance da cascata em uv e metros por uv.
    centros: [[f32; 4]; CASCATAS],
    /// Vista do mapa que está saindo, e quanto o novo vale, a camada dele e a do antigo.
    antigas: [[[f32; 4]; 4]; CASCATAS],
    passagem: [[f32; 4]; CASCATAS],
}

/// O que quem recebe sombra põe num grupo seu. Muda `geracao`, refaça o grupo.
pub struct Recepcao {
    pub geracao: u64,
    uniforme: wgpu::Buffer,
    /// Parado e seres deste quadro; camada: cascata + vaga * cascatas.
    mapa: wgpu::TextureView,
    /// Só o parado.
    parada: wgpu::TextureView,
    comparar: wgpu::Sampler,
}

impl Recepcao {
    /// As quatro entradas do grupo, a partir do binding `primeiro`.
    #[must_use]
    pub fn entradas(primeiro: u32) -> [wgpu::BindGroupLayoutEntry; 4] {
        let entrada = |binding, ty| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
            ty,
            count: None,
        };
        let mapa = wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Depth,
            view_dimension: wgpu::TextureViewDimension::D2Array,
            multisampled: false,
        };
        [
            entrada(
                primeiro,
                wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
            ),
            entrada(primeiro + 1, mapa),
            entrada(primeiro + 2, mapa),
            entrada(
                primeiro + 3,
                wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
            ),
        ]
    }

    /// Na mesma ordem de [`Self::entradas`].
    #[must_use]
    pub fn recursos(&self) -> [wgpu::BindingResource<'_>; 4] {
        [
            self.uniforme.as_entire_binding(),
            wgpu::BindingResource::TextureView(&self.mapa),
            wgpu::BindingResource::TextureView(&self.parada),
            wgpu::BindingResource::Sampler(&self.comparar),
        ]
    }

    /// Sem sombra: mapas de um ponto, para o grupo existir antes do primeiro quadro.
    #[must_use]
    pub fn vazia(device: &wgpu::Device) -> Self {
        let (mapa, parada) = (textura(device, 1, 1), textura(device, 1, 1));
        Self::de(device, 0, &mapa, &parada)
    }

    fn de(
        device: &wgpu::Device,
        geracao: u64,
        mapa: &wgpu::Texture,
        parada: &wgpu::Texture,
    ) -> Self {
        let lista = |t: &wgpu::Texture| {
            t.create_view(&wgpu::TextureViewDescriptor {
                dimension: Some(wgpu::TextureViewDimension::D2Array),
                ..Default::default()
            })
        };
        Self {
            geracao,
            uniforme: device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("sombra"),
                size: size_of::<Uniforme>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }),
            mapa: lista(mapa),
            parada: lista(parada),
            comparar: device.create_sampler(&wgpu::SamplerDescriptor {
                label: Some("sombra"),
                mag_filter: wgpu::FilterMode::Linear,
                min_filter: wgpu::FilterMode::Linear,
                compare: Some(wgpu::CompareFunction::LessEqual),
                ..Default::default()
            }),
        }
    }
}

fn textura(device: &wgpu::Device, lado: u32, camadas: u32) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("sombra"),
        size: wgpu::Extent3d {
            width: lado,
            height: lado,
            depth_or_array_layers: camadas,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: FORMATO,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_SRC
            | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
        texture_binding_view_dimension: None,
    })
}

fn camada(t: &wgpu::Texture, c: usize) -> wgpu::TexelCopyTextureInfo<'_> {
    wgpu::TexelCopyTextureInfo {
        texture: t,
        mip_level: 0,
        origin: wgpu::Origin3d {
            x: 0,
            y: 0,
            z: c as u32,
        },
        aspect: wgpu::TextureAspect::All,
    }
}

/// A vista de uma cascata, dada a quem projeta. Os pipelines dele usam `layout` no grupo 0
/// (um `mat4x4f`: cena para o mapa), profundidade comum (limpa em 1, menor ganha).
pub struct VistaDaLuz<'a> {
    pub matriz: Mat4,
    pub grupo: &'a wgpu::BindGroup,
    pub layout: &'a wgpu::BindGroupLayout,
    pub formato: wgpu::TextureFormat,
    pub vies: wgpu::DepthBiasState,
    /// Verdadeiro: só o que não se mexe. Falso: só os seres e o que se mexe.
    pub parada: bool,
    /// (qual, de quantas): na parte parada, desenhe os pedaços de índice `i % n == qual`.
    pub fatia: (u32, u32),
    /// Quem projeta soma aqui as chamadas de desenho que fez (medida).
    pub desenhos: Cell<u32>,
}

struct Vista {
    buffer: wgpu::Buffer,
    grupo: wgpu::BindGroup,
    matriz: Mat4,
}

struct Andamento {
    cascata: usize,
    fatia: u32,
    obra: Obra,
}

/// Uma passagem que enche o mapa em construção.
#[derive(Clone, Copy)]
struct Fatia {
    qual: u32,
    de: u32,
    /// A última: o mapa vai para esta camada.
    camada: Option<usize>,
}

struct Alvos {
    plano: Plano,
    /// Parado e seres (lido), parado (lido), em construção.
    mapa: Dono<wgpu::Texture>,
    parada: Dono<wgpu::Texture>,
    obra: Dono<wgpu::Texture>,
    camadas: Vec<wgpu::TextureView>,
    vista_da_obra: wgpu::TextureView,
    /// Vista em uso de cada camada e a do mapa em construção.
    em_uso: Vec<Vista>,
    nova: Vista,
    pares: Vec<Par>,
    andamento: Option<Andamento>,
    /// Cascata por onde a busca do próximo mapa a refazer começa.
    vez: usize,
    /// Camadas cujo parado mudou neste quadro, e as que a imagem lê.
    trocadas: [bool; CASCATAS * VAGAS],
    lidas: [bool; CASCATAS * VAGAS],
}

pub(crate) struct Mapas {
    layout: wgpu::BindGroupLayout,
    pub recepcao: Recepcao,
    alvos: Option<Alvos>,
    /// Passagens a gravar neste quadro.
    fazer: Vec<Fatia>,
    ligada: bool,
    /// Chamadas de desenho do último quadro: (parado, seres).
    pub desenhos: (u32, u32),
}

impl Mapas {
    pub(crate) fn novo(placa: &Placa) -> Self {
        let layout = placa
            .device
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("vista da luz"),
                entries: &[Recepcao::entradas(0)[0]],
            });
        Self {
            layout,
            recepcao: Recepcao::vazia(&placa.device),
            alvos: None,
            fazer: Vec::new(),
            ligada: false,
            desenhos: (0, 0),
        }
    }

    fn vista(&self, device: &wgpu::Device) -> Vista {
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("vista da luz"),
            size: 64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let grupo = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("vista da luz"),
            layout: &self.layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: buffer.as_entire_binding(),
            }],
        });
        Vista {
            buffer,
            grupo,
            matriz: Mat4::IDENTITY,
        }
    }

    fn criar(&mut self, device: &wgpu::Device, plano: Plano) {
        let n = plano.cascatas.len() * if plano.passagem { VAGAS } else { 1 };
        let lado = plano.lado_do_mapa;
        let mapa = textura(device, lado, n as u32);
        let parada = textura(device, lado, n as u32);
        let obra = textura(device, lado, 1);
        let camadas = (0..n as u32)
            .map(|c| {
                mapa.create_view(&wgpu::TextureViewDescriptor {
                    dimension: Some(wgpu::TextureViewDimension::D2),
                    base_array_layer: c,
                    array_layer_count: Some(1),
                    ..Default::default()
                })
            })
            .collect();
        self.recepcao = Recepcao::de(device, self.recepcao.geracao + 1, &mapa, &parada);
        self.alvos = Some(Alvos {
            plano,
            vista_da_obra: obra.create_view(&Default::default()),
            camadas,
            mapa: mapa.into(),
            parada: parada.into(),
            obra: obra.into(),
            em_uso: (0..n).map(|_| self.vista(device)).collect(),
            nova: self.vista(device),
            pares: vec![Par::default(); plano.cascatas.len()],
            andamento: None,
            vez: 0,
            trocadas: [false; CASCATAS * VAGAS],
            lidas: [false; CASCATAS * VAGAS],
        });
    }

    /// Bytes de textura em uso.
    pub(crate) fn bytes(&self) -> usize {
        self.alvos.as_ref().map_or(0, |a| {
            let lado = a.plano.lado_do_mapa as usize;
            lado * lado * 2 * (2 * a.camadas.len() + 1)
        })
    }

    /// Decide o que refazer e escreve as matrizes. Antes de [`Self::gravar`], no mesmo quadro.
    pub(crate) fn preparar(&mut self, placa: &Placa, (s, tique): (&Sombra, Tique), revisao: u64) {
        self.fazer.clear();
        self.desenhos = (0, 0);
        let plano = s.qualidade.plano_com(tique, placa.passagem_da_sombra());
        if plano != self.alvos.as_ref().map(|a| a.plano) {
            match plano {
                Some(p) => self.criar(&placa.device, p),
                None => {
                    self.alvos = None;
                    let g = self.recepcao.geracao + 1;
                    self.recepcao = Recepcao::vazia(&placa.device);
                    self.recepcao.geracao = g;
                }
            }
        }
        self.ligada = s.ligada() && self.alvos.is_some();
        let mut u = Uniforme::zeroed();
        if let (true, Some(a)) = (self.ligada, self.alvos.as_mut()) {
            let agora = Feito {
                foco: s.foco,
                direcao: s.direcao,
                revisao,
                ancora: s.foco,
            };
            a.agendar(placa, &agora, &mut self.fazer);
            let p = a.plano;
            a.lidas = [false; CASCATAS * VAGAS];
            for (c, par) in a.pares.iter().enumerate() {
                let cascata = p.cascata(c);
                let Cascata {
                    lado_m, folga_m, ..
                } = cascata;
                let novo = a.camada(c, par.novo);
                let quanto = par.mistura(agora.direcao, &cascata);
                let antigo = if quanto < 1.0 {
                    a.camada(c, par.outra())
                } else {
                    novo
                };
                a.lidas[antigo] = true;
                a.lidas[novo] |= quanto > 0.0;
                let v = &a.em_uso[novo];
                u.matrizes[c] = v.matriz.to_cols_array_2d();
                u.antigas[c] = a.em_uso[antigo].matriz.to_cols_array_2d();
                u.passagem[c] = [quanto, novo as f32, antigo as f32, 0.0];
                u.recuo[c] = 1.5 * lado_m / p.lado_do_mapa as f32;
                let q = v.matriz.project_point3(s.foco);
                // Além daqui o mapa guardado pode não cobrir; a sobra é a do filtro.
                let alcance = 0.48 - folga_m / lado_m;
                u.centros[c] = [q.x * 0.5 + 0.5, 0.5 - q.y * 0.5, alcance, lado_m];
            }
            // Até onde a sombra de verdade desenha os seres; além, a mancha.
            let ultima = p.com_seres.min(p.cascatas.len()).checked_sub(1);
            u.recuo[3] = ultima.map_or(SEM_SERES_M, |c| {
                p.cascatas[c].lado_m * 0.5 - p.cascatas[c].folga_m
            });
            u.foco = s.foco.extend(p.cascatas.len() as f32).to_array();
            u.alcance = [
                p.sumico_m[0],
                p.sumico_m[1],
                p.amostras as f32,
                1.0 / p.lado_do_mapa as f32,
            ];
            u.forca = s.forca.clamp(Vec3::ZERO, Vec3::ONE).extend(1.0).to_array();
        }
        placa
            .queue
            .write_buffer(&self.recepcao.uniforme, 0, bytemuck::bytes_of(&u));
    }

    /// Há passagens a gravar neste quadro? Sem seres na sombra, só quando algum mapa é refeito.
    pub(crate) fn vai_gravar(&self) -> bool {
        let com_seres = self.alvos.as_ref().is_some_and(|a| a.plano.com_seres > 0);
        self.ligada && (com_seres || !self.fazer.is_empty())
    }

    /// Enche os mapas: fatias do parado, a cópia e os seres. `marcas` vai na primeira passagem.
    pub(crate) fn gravar(
        &mut self,
        placa: &Placa,
        encoder: &mut wgpu::CommandEncoder,
        partes: &mut [&mut dyn Parte],
        mut marcas: Option<wgpu::RenderPassTimestampWrites<'_>>,
    ) {
        let Some(a) = self.alvos.as_mut().filter(|_| self.ligada) else {
            return;
        };
        let lado = a.plano.lado_do_mapa;
        let tamanho = wgpu::Extent3d {
            width: lado,
            height: lado,
            depth_or_array_layers: 1,
        };
        let soma = &mut self.desenhos;
        let mut projetar = |encoder: &mut wgpu::CommandEncoder,
                            alvo: &wgpu::TextureView,
                            vista: &Vista,
                            fatia: (u32, u32),
                            parada: bool,
                            limpar: bool| {
            let mut passe = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("sombra"),
                color_attachments: &[],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: alvo,
                    depth_ops: Some(wgpu::Operations {
                        load: if limpar {
                            wgpu::LoadOp::Clear(1.0)
                        } else {
                            wgpu::LoadOp::Load
                        },
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: marcas.take(),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            let v = VistaDaLuz {
                matriz: vista.matriz,
                grupo: &vista.grupo,
                layout: &self.layout,
                formato: FORMATO,
                vies: VIES,
                parada,
                fatia,
                desenhos: Cell::new(0),
            };
            for p in partes.iter_mut() {
                p.projetar(placa, &v, &mut passe);
            }
            if parada {
                soma.0 += v.desenhos.get();
            } else {
                soma.1 += v.desenhos.get();
            }
        };
        for f in &self.fazer {
            // A vista em uso já é a nova quando a obra termina neste quadro.
            let vista = f.camada.map_or(&a.nova, |c| &a.em_uso[c]);
            projetar(
                encoder,
                &a.vista_da_obra,
                vista,
                (f.qual, f.de),
                true,
                f.qual == 0,
            );
            if let Some(c) = f.camada {
                encoder.copy_texture_to_texture(camada(&a.obra, 0), camada(&a.parada, c), tamanho);
            }
        }
        for (c, vista) in a.em_uso.iter().enumerate() {
            let com_seres = c % a.plano.cascatas.len() < a.plano.com_seres && a.lidas[c];
            if com_seres || a.trocadas[c] {
                encoder.copy_texture_to_texture(camada(&a.parada, c), camada(&a.mapa, c), tamanho);
            }
            if com_seres {
                projetar(encoder, &a.camadas[c], vista, (0, 1), false, false);
            }
        }
    }
}

fn escrever(placa: &Placa, v: &mut Vista, m: Mat4) {
    v.matriz = m;
    placa
        .queue
        .write_buffer(&v.buffer, 0, bytemuck::bytes_of(&m.to_cols_array()));
}

impl Alvos {
    fn camada(&self, cascata: usize, vaga: usize) -> usize {
        cascata + vaga * self.plano.cascatas.len()
    }

    /// O mapa pronto passa a valer; a matriz muda no mesmo quadro que a cópia.
    fn terminar(&mut self, placa: &Placa, cascata: usize, obra: &Obra, sol: Vec3) -> usize {
        let p = self.plano;
        let camada = self.camada(cascata, obra.vaga);
        let m = vista_da_luz(&obra.feito, p.cascatas[cascata].lado_m, p.lado_do_mapa);
        escrever(placa, &mut self.em_uso[camada], m);
        self.pares[cascata].terminar(obra, sol);
        self.trocadas[camada] = true;
        camada
    }

    /// O próximo mapa a refazer.
    fn escolher(&self, agora: &Feito) -> Option<(usize, Obra)> {
        let p = self.plano;
        let n = p.cascatas.len();
        let procurar = |qual: fn(&Par, &Feito, &Cascata, u32) -> Option<Obra>| {
            (0..n).map(|i| (self.vez + i) % n).find_map(|c| {
                Some((
                    c,
                    qual(&self.pares[c], agora, &p.cascata(c), p.lado_do_mapa)?,
                ))
            })
        };
        if p.passagem {
            procurar(Par::urgente).or_else(|| procurar(Par::passo))
        } else {
            procurar(Par::um_so)
        }
    }

    /// Escolhe as fatias deste quadro e atualiza as matrizes em uso das que terminam.
    fn agendar(&mut self, placa: &Placa, agora: &Feito, fazer: &mut Vec<Fatia>) {
        self.trocadas = [false; CASCATAS * VAGAS];
        let p = self.plano;
        // Sem mapa ainda: tudo de uma vez, para não aparecer sem sombra.
        for cascata in 0..p.cascatas.len() {
            if self.pares[cascata].feito[0].is_none() {
                let camada = self.terminar(placa, cascata, &Par::primeiro(agora), agora.direcao);
                fazer.push(Fatia {
                    qual: 0,
                    de: 1,
                    camada: Some(camada),
                });
            }
        }
        if !fazer.is_empty() {
            self.andamento = None;
            return;
        }
        if self.andamento.is_none()
            && let Some((cascata, obra)) = self.escolher(agora)
        {
            let m = vista_da_luz(&obra.feito, p.cascatas[cascata].lado_m, p.lado_do_mapa);
            escrever(placa, &mut self.nova, m);
            self.andamento = Some(Andamento {
                cascata,
                fatia: 0,
                obra,
            });
            // Em passos miúdos sempre há o que refazer: cada cascata na sua vez.
            if p.passos > 1.0 {
                self.vez = (cascata + 1) % p.cascatas.len();
            }
        }
        if let Some(mut o) = self.andamento.take() {
            let terminou = o.fatia + 1 >= p.fatias;
            let camada = terminou.then(|| self.terminar(placa, o.cascata, &o.obra, agora.direcao));
            fazer.push(Fatia {
                qual: o.fatia,
                de: p.fatias,
                camada,
            });
            if !terminou {
                o.fatia += 1;
                self.andamento = Some(o);
            }
        }
    }
}
