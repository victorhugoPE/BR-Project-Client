//! Abre a placa de vídeo, cuida da tela e avisa quando o aparelho se perde.
use crate::ErroPlaca;
use crate::ktx2::Familia;
use crate::pipeline::{Destino, Pipelines, Receita};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Copy)]
pub struct Opcoes {
    /// 1 ou 4 amostras por pixel (o cliente anterior desenha com 4).
    pub amostras: u32,
}

impl Default for Opcoes {
    fn default() -> Self {
        Self { amostras: 4 }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Capacidades {
    pub nome: String,
    pub astc: bool,
    pub bc: bool,
    pub tempo_gpu: bool,
}

impl Capacidades {
    #[must_use]
    pub fn le(&self, familia: Familia) -> bool {
        match familia {
            Familia::Astc4x4 => self.astc,
            Familia::Bc7 => self.bc,
        }
    }

    /// Nomes curtos para o recado `Pronto`.
    #[must_use]
    pub fn comprimidas(&self) -> Vec<String> {
        [(self.astc, "astc"), (self.bc, "bc7")]
            .into_iter()
            .filter(|(tem, _)| *tem)
            .map(|(_, n)| n.to_owned())
            .collect()
    }
}

/// Só o que o jogo usa e a placa oferece; o resto dos limites é o padrão do WebGPU.
fn recursos_pedidos(oferecidos: wgpu::Features) -> wgpu::Features {
    oferecidos
        & (wgpu::Features::TEXTURE_COMPRESSION_ASTC
            | wgpu::Features::TEXTURE_COMPRESSION_BC
            | wgpu::Features::TIMESTAMP_QUERY)
}

fn nome_da_placa(info: &wgpu::AdapterInfo) -> String {
    [&info.name, &info.driver_info, &info.driver]
        .into_iter()
        .find(|t| !t.is_empty())
        .cloned()
        .unwrap_or_else(|| "placa sem nome".into())
}

struct Tela {
    superficie: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
}

/// Imagem da tela deste quadro; devolva a `Placa::apresentar`.
pub(crate) struct ImagemDaTela {
    pub imagem: wgpu::SurfaceTexture,
    pub vista: wgpu::TextureView,
}

pub struct Placa {
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
    instancia: wgpu::Instance,
    adaptador: wgpu::Adapter,
    tela: Option<Tela>,
    alvo: Option<Box<dyn Fn() -> wgpu::SurfaceTarget<'static>>>,
    capacidades: Capacidades,
    formato: wgpu::TextureFormat,
    amostras: u32,
    saida_srgb: bool,
    passagem_da_sombra: bool,
    perdida: Arc<AtomicBool>,
    erro: Arc<Mutex<Option<String>>>,
    pipelines: Pipelines,
    pipelines_sobre: Pipelines,
    camera_layout: wgpu::BindGroupLayout,
    amostrador: wgpu::Sampler,
}

impl Placa {
    /// Sem tela: para fotografar sem navegador.
    pub async fn abrir_sem_tela(opcoes: Opcoes) -> Result<Self, ErroPlaca> {
        Self::abrir(None, 1, 1, opcoes).await
    }

    /// Numa tela. `alvo` é chamado de novo se a superfície se perder.
    pub async fn abrir_em_tela(
        alvo: impl Fn() -> wgpu::SurfaceTarget<'static> + 'static,
        largura: u32,
        altura: u32,
        opcoes: Opcoes,
    ) -> Result<Self, ErroPlaca> {
        Self::abrir(Some(Box::new(alvo)), largura, altura, opcoes).await
    }

    async fn abrir(
        alvo: Option<Box<dyn Fn() -> wgpu::SurfaceTarget<'static>>>,
        largura: u32,
        altura: u32,
        opcoes: Opcoes,
    ) -> Result<Self, ErroPlaca> {
        #[cfg(target_arch = "wasm32")]
        if !wgpu::util::is_browser_webgpu_supported().await {
            return Err(ErroPlaca::SemWebGpu);
        }
        if wgpu::Instance::enabled_backend_features().is_empty() {
            return Err(ErroPlaca::SemWebGpu);
        }
        let instancia = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let superficie = alvo
            .as_ref()
            .map(|a| instancia.create_surface(a()))
            .transpose()
            .map_err(|e| ErroPlaca::Tela(e.to_string()))?;
        let adaptador = instancia
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: superficie.as_ref(),
                ..Default::default()
            })
            .await
            .map_err(|e| ErroPlaca::SemAdaptador(e.to_string()))?;
        let recursos = recursos_pedidos(adaptador.features());
        let (device, queue) = adaptador
            .request_device(&wgpu::DeviceDescriptor {
                label: Some("placa"),
                required_features: recursos,
                required_limits: wgpu::Limits::default(),
                ..Default::default()
            })
            .await
            .map_err(|e| ErroPlaca::Aparelho(e.to_string()))?;

        let perdida = Arc::new(AtomicBool::new(false));
        let aviso = perdida.clone();
        device.set_device_lost_callback(move |motivo, texto| {
            log::warn!("aparelho perdido ({motivo:?}): {texto}");
            aviso.store(true, Ordering::Relaxed);
        });
        // Sem isto o wgpu entra em pânico no primeiro erro de validação.
        let erro = Arc::new(Mutex::new(None));
        let guarda = erro.clone();
        device.on_uncaptured_error(Arc::new(move |e: wgpu::Error| {
            let texto = e.to_string();
            log::error!("{texto}");
            if let Ok(mut vaga) = guarda.lock() {
                vaga.get_or_insert(texto);
            }
        }));

        let info = adaptador.get_info();
        let capacidades = Capacidades {
            nome: nome_da_placa(&info),
            astc: recursos.contains(wgpu::Features::TEXTURE_COMPRESSION_ASTC),
            bc: recursos.contains(wgpu::Features::TEXTURE_COMPRESSION_BC),
            tempo_gpu: recursos.contains(wgpu::Features::TIMESTAMP_QUERY),
        };

        let mut formato = wgpu::TextureFormat::Rgba8UnormSrgb;
        let tela = match superficie {
            None => None,
            Some(superficie) => {
                let mut config = superficie
                    .get_default_config(&adaptador, largura.max(1), altura.max(1))
                    .ok_or_else(|| ErroPlaca::Tela("a placa não desenha nela".into()))?;
                // O canvas é `unorm`; a vista sRGB faz a placa codificar na gravação.
                formato = config.format.add_srgb_suffix();
                if formato != config.format {
                    config.view_formats = vec![formato];
                }
                config.present_mode = wgpu::PresentMode::Fifo;
                superficie.configure(&device, &config);
                Some(Tela { superficie, config })
            }
        };

        let camera_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("camera"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let amostrador = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("trilinear"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });

        Ok(Self {
            device,
            queue,
            instancia,
            adaptador,
            tela,
            alvo,
            capacidades,
            formato,
            amostras: if opcoes.amostras > 1 { 4 } else { 1 },
            saida_srgb: false,
            passagem_da_sombra: false,
            perdida,
            erro,
            pipelines: Pipelines::default(),
            pipelines_sobre: Pipelines::default(),
            camera_layout,
            amostrador,
        })
    }

    #[must_use]
    pub fn capacidades(&self) -> &Capacidades {
        &self.capacidades
    }

    /// O caminho do celular (o cliente anterior sem passada final): alvo sem sRGB, cada shader grava a cor já
    /// codificada e a mistura acontece nesses valores. Chamar ao abrir, antes de criar qualquer
    /// coisa com a placa. Não combina com passada final, que espera o alvo sRGB.
    #[must_use]
    pub fn escrevendo_srgb(mut self) -> Self {
        self.saida_srgb = true;
        self.formato = self.formato.remove_srgb_suffix();
        self.pipelines = Pipelines::default();
        self.pipelines_sobre = Pipelines::default();
        self
    }

    /// Os shaders sabem passar de um mapa de sombra ao outro (o computador sempre; no celular custa
    /// uma leitura a mais por ponto). Chamar ao abrir, como `escrevendo_srgb`.
    #[must_use]
    pub fn com_passagem_da_sombra(mut self) -> Self {
        self.passagem_da_sombra = true;
        self.pipelines = Pipelines::default();
        self.pipelines_sobre = Pipelines::default();
        self
    }

    #[must_use]
    pub fn passagem_da_sombra(&self) -> bool {
        self.passagem_da_sombra
    }

    /// Os shaders gravam a cor já em sRGB (`escrevendo_srgb`).
    #[must_use]
    pub fn saida_srgb(&self) -> bool {
        self.saida_srgb
    }

    /// Formato de cor em que os pipelines desenham: sRGB, ou sem ele em `escrevendo_srgb`.
    #[must_use]
    pub fn formato(&self) -> wgpu::TextureFormat {
        self.formato
    }

    #[must_use]
    pub fn amostras(&self) -> u32 {
        self.amostras
    }

    /// Repetir, trilinear.
    #[must_use]
    pub fn amostrador(&self) -> &wgpu::Sampler {
        &self.amostrador
    }

    /// O aparelho sumiu: descarte esta placa e tudo feito com ela e abra outra.
    #[must_use]
    pub fn perdida(&self) -> bool {
        self.perdida.load(Ordering::Relaxed)
    }

    /// Buffer já com conteúdo, por `write_buffer` e nunca por `create_buffer_init`: criado mapeado, o navegador lança erro
    /// quando a placa cai naquele instante, o wgpu entra em pânico e o jogo não volta mais.
    pub fn buffer_com(
        &self,
        rotulo: &str,
        conteudo: &[u8],
        uso: wgpu::BufferUsages,
    ) -> wgpu::Buffer {
        const ALINHAMENTO: usize = wgpu::COPY_BUFFER_ALIGNMENT as usize;
        let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(rotulo),
            size: conteudo.len().next_multiple_of(ALINHAMENTO) as u64,
            usage: uso | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let (inteiro, resto) = conteudo.split_at(conteudo.len() / ALINHAMENTO * ALINHAMENTO);
        if !inteiro.is_empty() {
            self.queue.write_buffer(&buffer, 0, inteiro);
        }
        if !resto.is_empty() {
            let mut fim = [0; ALINHAMENTO];
            fim[..resto.len()].copy_from_slice(resto);
            self.queue.write_buffer(&buffer, inteiro.len() as u64, &fim);
        }
        buffer
    }

    /// Solta a memória de vídeo agora: no navegador soltar o objeto não a libera. Para refazer a
    /// placa com o jogo aberto (troca de `escrevendo_srgb`).
    pub fn destruir(&self) {
        self.device.destroy();
    }

    /// Primeiro erro da placa desde a última chamada.
    #[must_use]
    pub fn erro(&self) -> Option<String> {
        self.erro.lock().ok().and_then(|mut e| e.take())
    }

    /// Pipeline para a passagem principal; `grupos` são os grupos 1 em diante.
    #[must_use]
    pub fn pipeline(
        &self,
        receita: &Receita,
        grupos: &[&wgpu::BindGroupLayout],
    ) -> wgpu::RenderPipeline {
        let destino = Destino {
            device: &self.device,
            formato: self.formato,
            amostras: self.amostras,
            camera: &self.camera_layout,
            srgb: self.saida_srgb,
            passagem_da_sombra: self.passagem_da_sombra,
            profundidade: true,
        };
        self.pipelines.obter(&destino, receita, grupos)
    }

    /// Pipeline para `Parte::sobre`. O shader recebe `SAIDA_SRGB` ligado e a mistura acontece em
    /// valores de tela. Em `escrevendo_srgb` o passe principal já é assim e é nele que se desenha
    /// (outra passagem custaria reler e regravar a tela no celular).
    #[must_use]
    pub fn pipeline_sobre(
        &self,
        receita: &Receita,
        grupos: &[&wgpu::BindGroupLayout],
    ) -> wgpu::RenderPipeline {
        if self.saida_srgb {
            return self.pipeline(receita, grupos);
        }
        let destino = Destino {
            device: &self.device,
            formato: self.formato.remove_srgb_suffix(),
            amostras: 1,
            camera: &self.camera_layout,
            srgb: true,
            passagem_da_sombra: self.passagem_da_sombra,
            profundidade: false,
        };
        self.pipelines_sobre.obter(&destino, receita, grupos)
    }

    /// Quantos pipelines já foram criados (para testar que o jogo não recompila).
    #[must_use]
    pub fn pipelines_criados(&self) -> usize {
        self.pipelines.quantos() + self.pipelines_sobre.quantos()
    }

    pub(crate) fn camera_layout(&self) -> &wgpu::BindGroupLayout {
        &self.camera_layout
    }

    /// Tamanho da tela em pontos reais; (1, 1) sem tela.
    #[must_use]
    pub fn tamanho(&self) -> (u32, u32) {
        self.tela
            .as_ref()
            .map_or((1, 1), |t| (t.config.width, t.config.height))
    }

    pub fn redimensionar(&mut self, largura: u32, altura: u32) {
        let limite = self.device.limits().max_texture_dimension_2d;
        if let Some(t) = &mut self.tela {
            t.config.width = largura.clamp(1, limite);
            t.config.height = altura.clamp(1, limite);
            t.superficie.configure(&self.device, &t.config);
        }
    }

    /// `Ok(None)`: pule este quadro.
    pub(crate) fn imagem_da_tela(&mut self) -> Result<Option<ImagemDaTela>, ErroPlaca> {
        use wgpu::CurrentSurfaceTexture as C;
        let Some(tela) = &mut self.tela else {
            return Err(ErroPlaca::Tela("aberta sem tela".into()));
        };
        let imagem = match tela.superficie.get_current_texture() {
            C::Success(imagem) => imagem,
            C::Suboptimal(imagem) => {
                drop(imagem);
                tela.superficie.configure(&self.device, &tela.config);
                return Ok(None);
            }
            C::Outdated => {
                tela.superficie.configure(&self.device, &tela.config);
                return Ok(None);
            }
            C::Lost => {
                if let Some(alvo) = &self.alvo {
                    tela.superficie = self
                        .instancia
                        .create_surface(alvo())
                        .map_err(|e| ErroPlaca::Tela(e.to_string()))?;
                    if tela
                        .superficie
                        .get_capabilities(&self.adaptador)
                        .formats
                        .is_empty()
                    {
                        return Err(ErroPlaca::Tela("a superfície nova não serve".into()));
                    }
                    tela.superficie.configure(&self.device, &tela.config);
                }
                return Ok(None);
            }
            C::Timeout | C::Occluded | C::Validation => return Ok(None),
        };
        let vista = imagem.texture.create_view(&wgpu::TextureViewDescriptor {
            format: Some(self.formato),
            ..Default::default()
        });
        Ok(Some(ImagemDaTela { imagem, vista }))
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn pede_so_o_que_existe() {
        use wgpu::Features as F;
        let oferta = F::TEXTURE_COMPRESSION_BC | F::SHADER_F16;
        assert_eq!(recursos_pedidos(oferta), F::TEXTURE_COMPRESSION_BC);
        assert_eq!(recursos_pedidos(F::empty()), F::empty());
    }
}
