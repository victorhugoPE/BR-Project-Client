//! Cena de demonstração: chão quadriculado, cubos repetidos e um painel com textura comprimida.
mod geometria;

use glam::Vec3;
use placa::ktx2::{Familia, Formato};
use placa::wgpu;
use placa::{Camera, ErroPlaca, Fase, Malha, Parte, Placa, Receita, Textura, sintetica};

/// Céu da demonstração, linear.
pub const FUNDO: [f64; 3] = [0.09, 0.13, 0.22];
const SEGUNDOS_POR_VOLTA: f32 = 60.0;
const LADO_DA_TEXTURA: u32 = 256;

/// Câmera em órbita lenta.
#[must_use]
pub fn camera(tempo: f32, aspecto: f32) -> Camera {
    let giro = tempo / SEGUNDOS_POR_VOLTA * std::f32::consts::TAU + 0.5;
    let olho = Vec3::new(22.0 * giro.sin(), 11.0, 22.0 * giro.cos());
    Camera::olhando(
        olho,
        Vec3::new(0.0, 1.5, 0.0),
        50f32.to_radians(),
        aspecto,
        0.1,
        tempo,
    )
}

struct Painel {
    pipeline: wgpu::RenderPipeline,
    grupo: wgpu::BindGroup,
    malha: Malha,
}

pub struct Demo {
    chao: (wgpu::RenderPipeline, Malha),
    cubos: (wgpu::RenderPipeline, Malha, wgpu::Buffer, u32),
    painel: Option<Painel>,
}

impl Demo {
    pub fn nova(placa: &Placa) -> Result<Self, ErroPlaca> {
        let receita = |rotulo, codigo, vertices, fase| Receita {
            rotulo,
            codigo,
            vertices,
            fase,
            mistura: None,
            dois_lados: fase == Fase::Recortado,
        };
        let chao = placa.pipeline(
            &receita(
                "chao",
                include_str!("chao.wgsl"),
                geometria::CHAO,
                Fase::Opaco,
            ),
            &[],
        );
        let cubos = placa.pipeline(
            &receita(
                "cubos",
                include_str!("cubos.wgsl"),
                geometria::CUBOS,
                Fase::Opaco,
            ),
            &[],
        );
        let instancias = geometria::instancias();
        let (v, i) = geometria::cubo();
        let buffer = placa.buffer_com(
            "cubos",
            bytemuck::cast_slice(&instancias),
            wgpu::BufferUsages::VERTEX,
        );
        let (cv, ci) = geometria::chao();
        Ok(Self {
            chao: (chao, Malha::nova(placa, "chao", &cv, &ci)),
            cubos: (
                cubos,
                Malha::nova(placa, "cubo", &v, &i),
                buffer,
                instancias.len() as u32,
            ),
            painel: painel(placa)?,
        })
    }

    /// Qual formato o painel usa nesta placa, se algum.
    #[must_use]
    pub fn formato_do_painel(placa: &Placa) -> Option<Familia> {
        [Familia::Astc4x4, Familia::Bc7]
            .into_iter()
            .find(|&f| placa.capacidades().le(f))
    }
}

fn painel(placa: &Placa) -> Result<Option<Painel>, ErroPlaca> {
    let Some(familia) = Demo::formato_do_painel(placa) else {
        log::warn!("sem ASTC nem BC7: a demonstração fica sem o painel");
        return Ok(None);
    };
    let formato = Formato {
        familia,
        srgb: true,
    };
    let textura = Textura::de_ktx2(placa, &sintetica::ktx2_xadrez(formato, LADO_DA_TEXTURA))?;
    let layout = placa
        .device
        .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("painel"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
    let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("painel"),
        layout: &layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&textura.vista),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::Sampler(placa.amostrador()),
            },
        ],
    });
    let pipeline = placa.pipeline(
        &Receita {
            rotulo: "painel",
            codigo: include_str!("painel.wgsl"),
            vertices: geometria::PAINEL,
            fase: Fase::Recortado,
            mistura: None,
            dois_lados: true,
        },
        &[&layout],
    );
    let (v, i) = geometria::painel();
    Ok(Some(Painel {
        pipeline,
        grupo,
        malha: Malha::nova(placa, "painel", &v, &i),
    }))
}

impl Parte for Demo {
    fn desenhar(&self, fase: Fase, passe: &mut wgpu::RenderPass<'_>) {
        match fase {
            Fase::Opaco => {
                let (pipeline, malha, instancias, quantos) = &self.cubos;
                passe.set_pipeline(pipeline);
                passe.set_vertex_buffer(1, instancias.slice(..));
                malha.desenhar(passe, 0..*quantos);
                // O chão por último: os cubos já esconderam parte dele.
                passe.set_pipeline(&self.chao.0);
                self.chao.1.desenhar(passe, 0..1);
            }
            Fase::Recortado => {
                if let Some(p) = &self.painel {
                    passe.set_pipeline(&p.pipeline);
                    passe.set_bind_group(1, &p.grupo, &[]);
                    p.malha.desenhar(passe, 0..1);
                }
            }
            Fase::Transparente => {}
        }
    }
}
