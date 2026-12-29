//! O quadro: uma passagem de cor e profundidade, pensada para placa de celular (em blocos):
//! limpa na entrada e não grava de volta o que ninguém lê (profundidade e as amostras do MSAA).
use crate::camera::CameraUniforme;
use crate::pos::{PassadaFinal, Pos};
use crate::sombra::{Mapas, Sombra, Tique};
use crate::tempo::Tempo;
use crate::{Camera, Dono, ErroPlaca, Fase, Parte, Placa, Tom};

pub const FORMATO_PROFUNDIDADE: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;

struct Alvos {
    tamanho: (u32, u32),
    profundidade: wgpu::TextureView,
    multiamostra: Option<wgpu::TextureView>,
    /// As texturas das vistas acima: destruídas ao trocar de tamanho.
    _texturas: Vec<Dono<wgpu::Texture>>,
}

fn alvos(placa: &Placa, tamanho: (u32, u32)) -> Alvos {
    let mut texturas = Vec::new();
    let mut textura = |format: wgpu::TextureFormat, rotulo| {
        let t = placa.device.create_texture(&wgpu::TextureDescriptor {
            label: Some(rotulo),
            size: wgpu::Extent3d {
                width: tamanho.0,
                height: tamanho.1,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: placa.amostras(),
            dimension: wgpu::TextureDimension::D2,
            // No Adreno 619 (Chrome 159) resolver uma textura criada em sRGB para a tela perde a gama;
            // criada sem sRGB e vista como sRGB sai certo. Em `escrevendo_srgb` o formato já é sem
            // sRGB: textura, vista, resolução e tela são iguais e não há conversão a perder.
            format: format.remove_srgb_suffix(),
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[format],
            texture_binding_view_dimension: None,
        });
        let vista = t.create_view(&wgpu::TextureViewDescriptor {
            format: Some(format),
            ..Default::default()
        });
        texturas.push(Dono::from(t));
        vista
    };
    let profundidade = textura(FORMATO_PROFUNDIDADE, "profundidade");
    let multiamostra = (placa.amostras() > 1).then(|| textura(placa.formato(), "multiamostra"));
    Alvos {
        tamanho,
        profundidade,
        multiamostra,
        _texturas: texturas,
    }
}

/// A mesma conta de `codificar` (`comum.wgsl`), para a cor de limpeza.
fn codificar(c: f64) -> f64 {
    let c = c.max(0.0);
    if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

/// Vale para a placa que o criou.
pub struct Quadro {
    /// Cor do fundo, linear.
    pub fundo: [f64; 3],
    /// Opção de curva de cor do jogador; vale a partir do próximo quadro.
    pub tom: Tom,
    /// Passada final (computador); `None` desenha direto na tela.
    pub pos: Option<Pos>,
    /// Sombras do sol e da lua; a qualidade `Desligada` não custa nenhuma passagem.
    pub sombra: Sombra,
    /// Teste do celular: como a sombra do cenário acompanha o sol.
    pub tique: Tique,
    sombras: Mapas,
    passada: Option<PassadaFinal>,
    camera: wgpu::Buffer,
    grupo: wgpu::BindGroup,
    alvos: Option<Alvos>,
    tempo: Option<Tempo>,
}

impl Quadro {
    #[must_use]
    pub fn novo(placa: &Placa) -> Self {
        let camera = placa.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("camera"),
            size: size_of::<CameraUniforme>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("camera"),
            layout: placa.camera_layout(),
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: camera.as_entire_binding(),
            }],
        });
        Self {
            fundo: [0.0; 3],
            tom: Tom::default(),
            pos: None,
            sombra: Sombra::default(),
            tique: Tique::default(),
            sombras: Mapas::novo(placa),
            passada: None,
            camera,
            grupo,
            alvos: None,
            tempo: placa
                .capacidades()
                .tempo_gpu
                .then(|| Tempo::novo(&placa.device, &placa.queue)),
        }
    }

    /// Tempo da placa no último quadro medido, se ela souber medir.
    #[must_use]
    pub fn ms_gpu(&self) -> Option<f32> {
        self.tempo.as_ref().and_then(|t| t.ultimo_ms)
    }

    /// Memória de vídeo dos mapas de sombra.
    #[must_use]
    pub fn bytes_das_sombras(&self) -> usize {
        self.sombras.bytes()
    }

    /// Chamadas de desenho das sombras no último quadro: (parado, seres).
    #[must_use]
    pub fn desenhos_das_sombras(&self) -> (u32, u32) {
        self.sombras.desenhos
    }

    /// Computador: nomes e números direto na imagem pronta, vista sem sRGB (a tela e a foto
    /// declaram essa vista), depois do brilho, do FXAA e do pontilhado.
    fn passe_sobre(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        tela: &wgpu::TextureView,
        partes: &[&mut dyn Parte],
    ) {
        let textura = tela.texture();
        let vista = textura.create_view(&wgpu::TextureViewDescriptor {
            format: Some(textura.format().remove_srgb_suffix()),
            ..Default::default()
        });
        let mut passe = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("sobre"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &vista,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Load,
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        passe.set_bind_group(0, &self.grupo, &[]);
        sobre(partes, &mut passe);
    }

    /// Desenha na tela e mostra. `Ok(false)`: a tela não estava pronta, nada foi desenhado.
    pub fn na_tela(
        &mut self,
        placa: &mut Placa,
        camera: &Camera,
        partes: &mut [&mut dyn Parte],
    ) -> Result<bool, ErroPlaca> {
        let Some(tela) = placa.imagem_da_tela()? else {
            return Ok(false);
        };
        self.desenhar(placa, &tela.vista, placa.tamanho(), camera, partes);
        placa.queue.present(tela.imagem);
        Ok(true)
    }

    /// Desenha numa imagem de `tamanho` no formato `placa.formato()`, com uma amostra.
    pub fn desenhar(
        &mut self,
        placa: &Placa,
        destino: &wgpu::TextureView,
        tamanho: (u32, u32),
        camera: &Camera,
        partes: &mut [&mut dyn Parte],
    ) {
        for parte in partes.iter_mut() {
            parte.preparar(placa, camera);
        }
        let revisao = partes.iter().fold(0u64, |soma, p| {
            soma.wrapping_mul(1_000_003)
                .wrapping_add(p.revisao_parada())
        });
        self.sombras
            .preparar(placa, (&self.sombra, self.tique), revisao);
        for parte in partes.iter_mut() {
            parte.receber_sombra(placa, &self.sombras.recepcao);
        }
        // Com a passada final a tonalidade é dela, depois do brilho.
        let tom_na_cena = if self.pos.is_some() && !placa.saida_srgb() {
            Tom::default()
        } else {
            self.tom
        };
        placa.queue.write_buffer(
            &self.camera,
            0,
            bytemuck::bytes_of(&camera.uniforme(tom_na_cena)),
        );
        if self.alvos.as_ref().is_none_or(|a| a.tamanho != tamanho) {
            self.alvos = None;
        }
        let alvos = self.alvos.get_or_insert_with(|| alvos(placa, tamanho));
        let vaga = self.tempo.as_mut().and_then(Tempo::vaga);
        let medida = self.tempo.as_ref().zip(vaga);

        // A passada espera o alvo sRGB: em `escrevendo_srgb` o cliente anterior equivalente nem a tem.
        let final_ = self.pos.filter(|_| !placa.saida_srgb()).map(|pos| {
            let passada = self
                .passada
                .get_or_insert_with(|| PassadaFinal::nova(placa));
            (passada.alvo(placa, tamanho), pos)
        });
        let tela = destino;
        let destino = final_.as_ref().map_or(tela, |(vista, _)| vista);

        let mut encoder = placa.device.create_command_encoder(&Default::default());
        // Sem passagem de sombra neste quadro a marca do começo não seria escrita.
        let com_sombra = self.sombras.vai_gravar();
        let inicio = medida
            .filter(|_| com_sombra)
            .map(|(t, _)| t.marca_do_inicio());
        self.sombras.gravar(placa, &mut encoder, partes, inicio);
        {
            let [r, g, b] = if placa.saida_srgb() {
                self.fundo.map(codificar)
            } else {
                self.fundo
            };
            let (view, resolve_target, store) = match &alvos.multiamostra {
                Some(m) => (m, Some(destino), wgpu::StoreOp::Discard),
                None => (destino, None, wgpu::StoreOp::Store),
            };
            let mut passe = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("principal"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color { r, g, b, a: 1.0 }),
                        store,
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &alvos.profundidade,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(0.0),
                        store: wgpu::StoreOp::Discard,
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: medida.map(|(t, _)| {
                    if com_sombra {
                        t.marca_do_fim()
                    } else {
                        t.marcas()
                    }
                }),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            for fase in Fase::ORDEM {
                passe.set_bind_group(0, &self.grupo, &[]);
                for parte in partes.iter() {
                    parte.desenhar(fase, &mut passe);
                }
            }
            if placa.saida_srgb() {
                passe.set_bind_group(0, &self.grupo, &[]);
                sobre(partes, &mut passe);
            }
        }
        if let Some(((_, pos), passada)) = final_.as_ref().zip(self.passada.as_ref()) {
            passada.desenhar(placa, &mut encoder, tela, (*pos, self.tom));
        }
        if !placa.saida_srgb() {
            self.passe_sobre(&mut encoder, tela, partes);
        }
        if let Some((t, vaga)) = medida {
            t.resolver(&mut encoder, vaga);
        }
        placa.queue.submit([encoder.finish()]);
        if let Some((t, vaga)) = medida {
            t.pedir(vaga);
        }
    }
}

fn sobre(partes: &[&mut dyn Parte], passe: &mut wgpu::RenderPass<'_>) {
    for parte in partes.iter().rev() {
        parte.sobre(passe);
    }
}

#[cfg(test)]
mod testes {
    use super::codificar;

    #[test]
    fn fundo_em_srgb() {
        assert_eq!(codificar(0.0), 0.0);
        assert!((codificar(0.214_041) - 0.5).abs() < 1e-5);
        assert!((codificar(1.0) - 1.0).abs() < 1e-9);
    }
}
