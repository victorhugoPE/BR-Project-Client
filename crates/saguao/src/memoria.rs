//! Buffers e texturas do saguão. No WebGPU do navegador o `Drop` do wgpu não devolve memória, só
//! `destroy()`: tudo que o saguão cria passa por aqui, é destruído ao sair de uso e é contado.
use placa::{Placa, wgpu};
use std::ops::Deref;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

#[derive(Debug, Default)]
struct Contas {
    recursos: AtomicUsize,
    bytes: AtomicUsize,
}

/// Uma unidade viva na conta; sai dela quando o dono é destruído.
struct Vale {
    contas: Arc<Contas>,
    bytes: usize,
}

impl Drop for Vale {
    fn drop(&mut self) {
        self.contas.recursos.fetch_sub(1, Ordering::Relaxed);
        self.contas.bytes.fetch_sub(self.bytes, Ordering::Relaxed);
    }
}

pub struct Buffer {
    buffer: wgpu::Buffer,
    _vale: Vale,
}

impl Deref for Buffer {
    type Target = wgpu::Buffer;
    fn deref(&self) -> &wgpu::Buffer {
        &self.buffer
    }
}

impl Drop for Buffer {
    fn drop(&mut self) {
        self.buffer.destroy();
    }
}

pub struct Textura {
    textura: wgpu::Texture,
    vale: Vale,
}

impl Textura {
    #[must_use]
    pub fn bytes(&self) -> usize {
        self.vale.bytes
    }
}

impl Deref for Textura {
    type Target = wgpu::Texture;
    fn deref(&self) -> &wgpu::Texture {
        &self.textura
    }
}

impl Drop for Textura {
    fn drop(&mut self) {
        self.textura.destroy();
    }
}

#[derive(Debug, Clone, Default)]
pub struct Memoria(Arc<Contas>);

impl Memoria {
    /// (buffers e texturas vivos, bytes).
    #[must_use]
    pub fn vivos(&self) -> (usize, usize) {
        (
            self.0.recursos.load(Ordering::Relaxed),
            self.0.bytes.load(Ordering::Relaxed),
        )
    }

    fn vale(&self, bytes: usize) -> Vale {
        self.0.recursos.fetch_add(1, Ordering::Relaxed);
        self.0.bytes.fetch_add(bytes, Ordering::Relaxed);
        Vale {
            contas: self.0.clone(),
            bytes,
        }
    }

    #[must_use]
    pub fn buffer(&self, placa: &Placa, descricao: &wgpu::BufferDescriptor<'_>) -> Buffer {
        Buffer {
            _vale: self.vale(descricao.size as usize),
            buffer: placa.device.create_buffer(descricao),
        }
    }

    #[must_use]
    pub fn buffer_com(
        &self,
        placa: &Placa,
        rotulo: &str,
        conteudo: &[u8],
        usage: wgpu::BufferUsages,
    ) -> Buffer {
        Buffer {
            _vale: self.vale(conteudo.len()),
            buffer: placa.buffer_com(rotulo, conteudo, usage),
        }
    }

    /// `bytes`: quanto a textura ocupa, contado por quem a descreve.
    #[must_use]
    pub fn textura(
        &self,
        placa: &Placa,
        descricao: &wgpu::TextureDescriptor<'_>,
        bytes: usize,
    ) -> Textura {
        Textura {
            vale: self.vale(bytes),
            textura: placa.device.create_texture(descricao),
        }
    }
}
