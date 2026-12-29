//! As telas no navegador: um `OffscreenCanvas` por tela, com o mesmo aparelho.
//!
//! `placa` não expõe a instância; no WebGPU do navegador a superfície é só o contexto do canvas,
//! então uma instância nova serve. O lugar certo disto é `placa` (ver o relatório).
use crate::Saguao;
use placa::{Placa, wgpu};
use std::collections::HashMap;

#[derive(Debug, thiserror::Error)]
pub enum ErroDeTela {
    #[error("não foi possível usar o canvas: {0}")]
    Canvas(String),
}

struct Superficie {
    superficie: wgpu::Surface<'static>,
    tamanho: (u32, u32),
    canvas: web_sys::OffscreenCanvas,
}

#[derive(Default)]
pub struct Superficies(HashMap<u32, Superficie>);

fn configurar(placa: &Placa, s: &wgpu::Surface<'static>, tamanho: (u32, u32)) {
    s.configure(
        &placa.device,
        &wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format: placa.formato().remove_srgb_suffix(),
            color_space: Default::default(),
            width: tamanho.0,
            height: tamanho.1,
            present_mode: wgpu::PresentMode::Fifo,
            desired_maximum_frame_latency: 2,
            alpha_mode: wgpu::CompositeAlphaMode::PreMultiplied,
            view_formats: vec![placa.formato()],
        },
    );
}

impl Superficies {
    pub fn ligar(&mut self, tela: u32, canvas: web_sys::OffscreenCanvas) -> Result<(), ErroDeTela> {
        let instancia = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let superficie = instancia
            .create_surface(wgpu::SurfaceTarget::OffscreenCanvas(canvas.clone()))
            .map_err(|e| ErroDeTela::Canvas(e.to_string()))?;
        self.0.insert(
            tela,
            Superficie {
                superficie,
                tamanho: (0, 0),
                canvas,
            },
        );
        Ok(())
    }

    /// A placa mudou: cada canvas é configurado de novo, com o aparelho e o formato dela.
    pub fn reconfigurar(&mut self) {
        for s in self.0.values_mut() {
            s.tamanho = (0, 0);
        }
    }

    pub fn desligar(&mut self, tela: u32) {
        self.0.remove(&tela);
    }

    /// Desenha as telas que mudaram.
    pub fn desenhar(&mut self, placa: &Placa, saguao: &mut Saguao) {
        for (&id, s) in &mut self.0 {
            if !saguao.sujas().any(|t| t == id) {
                continue;
            }
            let Some(tamanho) = saguao.tamanho(id) else {
                continue;
            };
            if s.tamanho != tamanho {
                s.canvas.set_width(tamanho.0);
                s.canvas.set_height(tamanho.1);
                configurar(placa, &s.superficie, tamanho);
                s.tamanho = tamanho;
            }
            use wgpu::CurrentSurfaceTexture as C;
            let imagem = match s.superficie.get_current_texture() {
                C::Success(i) | C::Suboptimal(i) => i,
                _ => {
                    configurar(placa, &s.superficie, tamanho);
                    continue;
                }
            };
            let vista = imagem.texture.create_view(&wgpu::TextureViewDescriptor {
                format: Some(placa.formato()),
                ..Default::default()
            });
            saguao.pintar(placa, id, &vista);
            placa.queue.present(imagem);
        }
    }
}
