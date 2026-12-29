//! Malha na memória de vídeo.
use crate::{Dono, Placa};
use std::ops::Range;

/// Dona dos dois buffers: soltar a `Malha` os destrói (depois do `submit` do quadro que a usa).
pub struct Malha {
    vertices: Dono<wgpu::Buffer>,
    indices: Dono<wgpu::Buffer>,
    formato: wgpu::IndexFormat,
    quantos: u32,
}

/// Índices de 16 bits quando cabem: metade da leitura de memória no celular.
fn indices_curtos(indices: &[u32]) -> Option<Vec<u16>> {
    indices.iter().map(|&i| u16::try_from(i).ok()).collect()
}

impl Malha {
    #[must_use]
    pub fn nova<V: bytemuck::Pod>(
        placa: &Placa,
        rotulo: &str,
        vertices: &[V],
        indices: &[u32],
    ) -> Self {
        let buffer = |conteudo: &[u8], usage| placa.buffer_com(rotulo, conteudo, usage);
        let curtos = indices_curtos(indices);
        let (bytes, formato) = match &curtos {
            Some(c) => (bytemuck::cast_slice(c), wgpu::IndexFormat::Uint16),
            None => (bytemuck::cast_slice(indices), wgpu::IndexFormat::Uint32),
        };
        Self {
            vertices: buffer(bytemuck::cast_slice(vertices), wgpu::BufferUsages::VERTEX).into(),
            indices: buffer(bytes, wgpu::BufferUsages::INDEX).into(),
            formato,
            quantos: indices.len() as u32,
        }
    }

    /// Liga os vértices na vaga 0 e desenha; vagas de instância ficam por conta de quem chama.
    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>, instancias: Range<u32>) {
        passe.set_vertex_buffer(0, self.vertices.slice(..));
        passe.set_index_buffer(self.indices.slice(..), self.formato);
        passe.draw_indexed(0..self.quantos, 0, instancias);
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn escolhe_o_tamanho_do_indice() {
        assert_eq!(indices_curtos(&[0, 65535]).unwrap(), [0, 65535]);
        assert!(indices_curtos(&[0, 65536]).is_none());
    }
}
