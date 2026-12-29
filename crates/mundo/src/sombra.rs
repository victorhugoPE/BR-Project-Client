//! O lado do mundo nas sombras: prédios e objetos (árvores, muros, pedras) no mapa guardado.
//! O chão e a grama só recebem.
use crate::ambiente::{rampas, suave};
use crate::corte::Visao;
use crate::globais::{entrada_textura, layout};
use crate::mundo::{Detalhe, Mundo};
use crate::objetos::Carga;
use crate::predios::PrediosNaPlaca;
use glam::Vec3;
use placa::{Placa, Qualidade, Sombra, VistaDaLuz};

const CODIGO: &str = include_str!("sombra.wgsl");

/// A luz da sombra fica entre 25 e 42 graus de altura, seja qual for a hora: a sombra vai de
/// 1,1 a 2,1 vezes a altura de quem a faz, sempre visível e nunca sem fim.
const ALTURA_MINIMA: f32 = 0.422_618_26;
const ALTURA_MAXIMA: f32 = 0.669_130_6;
/// Quanto da luz do céu (linear) a sombra tira: com o sol alto e com o sol baixo. No valor de
/// tela isso dá perto de 0,73 e 0,77 do ponto ao sol.
///
/// Não é a fração física do sol: nas rampas do jogo ela quase some de manhã e à tarde, e a
/// sombra sumiria junto.
const TIRA_ALTO: f32 = 0.50;
const TIRA_BAIXO: f32 = 0.45;
/// A lua tira menos, e mais do vermelho que do azul: a sombra dela é azulada.
const LUA: Vec3 = Vec3::new(0.40, 0.34, 0.24);

/// Com o céu fechado a luz vem de todo lado, mais de cima: escurece debaixo de telhado e de copa. O
/// mesmo mapa diz onde não chove (`molhado.wgsl`).
const DE_CIMA: Vec3 = Vec3::new(0.05, 1.0, 0.03);
const TIRA_DE_CIMA: f32 = 0.26;
/// No nível Lite as sombras são mais claras (dono, 28/12).
const FORCA_NO_LITE: f32 = 0.75;

/// Direção e força da sombra: o sol, ou a lua antes das 6. A força cai a zero no horizonte,
/// então o nascer e o pôr não dão salto. `coberta`: de 0 (sol) a 1 (céu fechado); no meio não há sombra.
#[must_use]
pub fn luz_das_sombras(hora: f32, coberta: f32) -> (Vec3, Vec3) {
    if coberta >= 0.5 {
        let forca = TIRA_DE_CIMA * (coberta * 2.0 - 1.0).clamp(0.01, 1.0);
        return (DE_CIMA.normalize(), Vec3::splat(forca));
    }
    let de_lua = rampas::hora_de_lua(hora);
    let astro = if de_lua {
        rampas::lua(hora)
    } else {
        rampas::sol(hora)
    };
    let plano = astro.x.hypot(astro.z).max(1e-6);
    let alto = astro.y.clamp(ALTURA_MINIMA, ALTURA_MAXIMA);
    let k = (1.0 - alto * alto).sqrt() / plano;
    let dir = Vec3::new(astro.x * k, alto, astro.z * k);
    let tira = if de_lua {
        LUA
    } else {
        Vec3::splat(TIRA_BAIXO + (TIRA_ALTO - TIRA_BAIXO) * suave(0.3, 0.7, astro.y))
    };
    let forca = suave(0.02, 0.2, astro.y) * (1.0 - 2.0 * coberta.max(0.0));
    (dir.normalize(), tira * forca)
}

#[derive(Clone, Copy)]
pub(crate) enum Caster {
    Predio,
    Solido,
    Recorte,
    Folha,
}

/// Criados no primeiro quadro com sombra.
#[derive(Default)]
pub(crate) struct DesenhoDaSombra {
    pipelines: Option<[wgpu::RenderPipeline; 4]>,
    layout_textura: Option<wgpu::BindGroupLayout>,
    amostrador: Option<wgpu::Sampler>,
}

impl DesenhoDaSombra {
    /// Grupo 1: a pilha de texturas de quem tem furo.
    pub(crate) fn grupo(
        &self,
        placa: &Placa,
        vista: &wgpu::TextureView,
    ) -> Option<wgpu::BindGroup> {
        let (l, a) = (self.layout_textura.as_ref()?, self.amostrador.as_ref()?);
        Some(placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("sombra do mundo"),
            layout: l,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(vista),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(a),
                },
            ],
        }))
    }

    pub(crate) fn pipeline(&self, c: Caster) -> Option<&wgpu::RenderPipeline> {
        self.pipelines.as_ref().map(|p| &p[c as usize])
    }

    fn garantir(
        &mut self,
        placa: &Placa,
        vista: &VistaDaLuz<'_>,
        (predio, objeto, instancia): (
            wgpu::VertexBufferLayout<'static>,
            wgpu::VertexBufferLayout<'static>,
            wgpu::VertexBufferLayout<'static>,
        ),
    ) {
        if self.pipelines.is_some() {
            return;
        }
        let device = &placa.device;
        let textura = layout(
            device,
            &[
                entrada_textura(0, wgpu::TextureViewDimension::D2Array),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        );
        self.amostrador = Some(device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("sombra do mundo"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        }));
        let modulo = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("sombra do mundo"),
            source: wgpu::ShaderSource::Wgsl(CODIGO.into()),
        });
        let grupos = [vista.layout, &textura].map(Some);
        let ligacao = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("sombra do mundo"),
            bind_group_layouts: &grupos,
            immediate_size: 0,
        });
        let criar =
            |vs: &str, fs: Option<&str>, buffers: &[Option<wgpu::VertexBufferLayout<'_>>]| {
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("sombra do mundo"),
                    layout: Some(&ligacao),
                    vertex: wgpu::VertexState {
                        module: &modulo,
                        entry_point: Some(vs),
                        compilation_options: Default::default(),
                        buffers,
                    },
                    primitive: wgpu::PrimitiveState::default(),
                    depth_stencil: Some(wgpu::DepthStencilState {
                        format: vista.formato,
                        depth_write_enabled: Some(true),
                        depth_compare: Some(wgpu::CompareFunction::LessEqual),
                        stencil: Default::default(),
                        bias: vista.vies,
                    }),
                    multisample: Default::default(),
                    fragment: fs.map(|f| wgpu::FragmentState {
                        module: &modulo,
                        entry_point: Some(f),
                        compilation_options: Default::default(),
                        targets: &[],
                    }),
                    multiview_mask: None,
                    cache: None,
                })
            };
        let instancias = [Some(objeto), Some(instancia)];
        self.pipelines = Some([
            criar("vs_predio", Some("fs_recorte"), &[Some(predio)]),
            criar("vs_objeto", None, &instancias),
            criar("vs_objeto", Some("fs_recorte"), &instancias),
            criar("vs_objeto", Some("fs_folha"), &instancias),
        ]);
        self.layout_textura = Some(textura);
    }
}

impl Mundo {
    /// O pedido do quadro para `placa::Quadro::sombra`: hora, chuva, masmorra e o jogador.
    #[must_use]
    pub fn sombra(&self, qualidade: Qualidade) -> Sombra {
        let (direcao, forca) = luz_das_sombras(self.hora, self.chuva.coberta);
        Sombra {
            qualidade,
            direcao,
            // Masmorra não tem sol: ficam as manchas sob os seres.
            forca: match (self.masmorra, self.detalhe) {
                (true, _) => Vec3::ZERO,
                (false, Detalhe::Lite) => forca * FORCA_NO_LITE,
                (false, _) => forca,
            },
            foco: self.foco.unwrap_or_default(),
        }
    }

    /// Muda quando chega ou sai algo que faz sombra.
    pub(crate) fn revisao_das_sombras(&self) -> u64 {
        self.mapas.values().fold(0, |soma, m| {
            let predios = u64::from(m.predios.is_some());
            let celulas: usize = m.objetos.iter().map(|o| o.carga.celulas()).sum();
            soma.wrapping_mul(31)
                .wrapping_add(predios * 7919 + celulas as u64 + 1)
        })
    }

    pub(crate) fn projetar_parado(
        &mut self,
        placa: &Placa,
        vista: &VistaDaLuz<'_>,
        passe: &mut wgpu::RenderPass<'_>,
    ) {
        if !vista.parada || self.masmorra {
            return;
        }
        let [objeto, instancia] = Carga::vertices_da_sombra();
        let predio = PrediosNaPlaca::vertices_da_sombra();
        self.desenho_da_sombra
            .garantir(placa, vista, (predio, objeto, instancia));
        let visao = Visao::de(vista.matriz);
        passe.set_bind_group(0, vista.grupo, &[]);
        let mut desenhos = 0;
        for m in self.mapas.values_mut() {
            if let Some(p) = &mut m.predios {
                desenhos += p.projetar(placa, &self.desenho_da_sombra, &visao, vista.fatia, passe);
            }
            for o in &mut m.objetos {
                desenhos +=
                    o.carga
                        .projetar(placa, &self.desenho_da_sombra, &visao, vista.fatia, passe);
            }
        }
        vista.desenhos.set(vista.desenhos.get() + desenhos);
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn dia_noite_e_horizonte() {
        let (dir, forca) = luz_das_sombras(12.0, 0.0);
        assert!(dir.y > 0.6 && forca == Vec3::splat(TIRA_ALTO));
        // De manhã e à tarde a sombra continua forte.
        for h in [8.0, 22.0] {
            assert!(luz_das_sombras(h, 0.0).1.x >= TIRA_BAIXO, "{h}");
        }
        let (_, lua) = luz_das_sombras(3.0, 0.0);
        // Tira mais vermelho que azul, e menos que o sol.
        assert!(lua.x > lua.z && lua.x < TIRA_BAIXO && lua.z > 0.15);
        // Nascer, pôr e nascer da lua: sem sombra, sem salto.
        for h in [5.999, 6.001, 23.999, 0.001] {
            assert!(luz_das_sombras(h, 0.0).1.max_element() < 0.01, "{h}");
        }
        // Chegando a chuva, a do sol some antes de a de cima entrar.
        assert!(luz_das_sombras(12.0, 0.49).1.x < 0.02 && luz_das_sombras(12.0, 0.51).1.x < 0.02);
        let (cima, forca) = luz_das_sombras(12.0, 1.0);
        assert!(cima.y > 0.99 && forca == Vec3::splat(TIRA_DE_CIMA));
    }

    #[test]
    fn sombra_nem_curta_nem_sem_fim() {
        for i in 0..240 {
            let (d, _) = luz_das_sombras(i as f32 * 0.1, 0.0);
            assert!((d.length() - 1.0).abs() < 1e-4);
            assert!(d.y >= ALTURA_MINIMA - 1e-4 && d.y <= ALTURA_MAXIMA + 1e-4);
        }
    }
}
