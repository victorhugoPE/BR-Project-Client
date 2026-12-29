//! Foto do quadro sem navegador (só no nativo: espera a placa).
#![cfg(not(target_arch = "wasm32"))]
use crate::{Camera, ErroPlaca, Parte, Placa, Quadro};

impl Quadro {
    /// Desenha fora da tela e devolve os pixels RGBA (sRGB), linha a linha.
    pub fn fotografar(
        &mut self,
        placa: &Placa,
        largura: u32,
        altura: u32,
        camera: &Camera,
        partes: &mut [&mut dyn Parte],
    ) -> Result<Vec<u8>, ErroPlaca> {
        let tamanho = wgpu::Extent3d {
            width: largura,
            height: altura,
            depth_or_array_layers: 1,
        };
        let imagem = placa.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("foto"),
            size: tamanho,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: placa.formato(),
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[placa.formato().remove_srgb_suffix()],
            texture_binding_view_dimension: None,
        });
        let vista = imagem.create_view(&Default::default());
        self.desenhar(placa, &vista, (largura, altura), camera, partes);

        let linha = largura * 4;
        let linha_alinhada = linha.next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let buffer = placa.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("foto"),
            size: u64::from(linha_alinhada) * u64::from(altura),
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let mut encoder = placa.device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            imagem.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(linha_alinhada),
                    rows_per_image: None,
                },
            },
            tamanho,
        );
        placa.queue.submit([encoder.finish()]);
        let falha = |e: &dyn std::fmt::Display| ErroPlaca::Leitura(e.to_string());
        let (envia, recebe) = std::sync::mpsc::channel();
        buffer.slice(..).map_async(wgpu::MapMode::Read, move |r| {
            // Quem espera só some se a leitura já falhou.
            let _ = envia.send(r);
        });
        placa
            .device
            .poll(wgpu::PollType::wait_indefinitely())
            .map_err(|e| falha(&e))?;
        recebe
            .recv()
            .map_err(|e| falha(&e))?
            .map_err(|e| falha(&e))?;
        let dados = buffer.slice(..).get_mapped_range().map_err(|e| falha(&e))?;
        Ok(dados
            .chunks_exact(linha_alinhada as usize)
            .flat_map(|l| &l[..linha as usize])
            .copied()
            .collect())
    }
}
