//! Tempo da placa por `timestamp-query`, lido sem esperar por ela.
use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};

const BYTES: u64 = 16;
const LIVRE: u8 = 0;
const ESPERANDO: u8 = 1;
const PRONTO: u8 = 2;

struct Leitura {
    buffer: wgpu::Buffer,
    estado: Arc<AtomicU8>,
}

pub(crate) struct Tempo {
    consultas: wgpu::QuerySet,
    resolvido: wgpu::Buffer,
    leituras: [Leitura; 3],
    ms_por_tique: f64,
    pub ultimo_ms: Option<f32>,
}

impl Tempo {
    pub(crate) fn novo(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let buffer = |usage| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("tempo"),
                size: BYTES,
                usage,
                mapped_at_creation: false,
            })
        };
        Self {
            consultas: device.create_query_set(&wgpu::QuerySetDescriptor {
                label: Some("tempo"),
                ty: wgpu::QueryType::Timestamp,
                count: 2,
            }),
            resolvido: buffer(wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC),
            leituras: std::array::from_fn(|_| Leitura {
                buffer: buffer(wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST),
                estado: Arc::default(),
            }),
            ms_por_tique: f64::from(queue.get_timestamp_period()) / 1e6,
            ultimo_ms: None,
        }
    }

    /// Recolhe o que já voltou e devolve a vaga livre, se houver.
    pub(crate) fn vaga(&mut self) -> Option<usize> {
        for l in &self.leituras {
            if l.estado.load(Ordering::Acquire) != PRONTO {
                continue;
            }
            if let Ok(dados) = l.buffer.slice(..).get_mapped_range() {
                let tique = |i: usize| {
                    let mut b = [0u8; 8];
                    b.copy_from_slice(&dados[i..i + 8]);
                    u64::from_le_bytes(b)
                };
                let ms = tique(8).saturating_sub(tique(0)) as f64 * self.ms_por_tique;
                self.ultimo_ms = Some(ms as f32);
            }
            l.buffer.unmap();
            l.estado.store(LIVRE, Ordering::Release);
        }
        self.leituras
            .iter()
            .position(|l| l.estado.load(Ordering::Acquire) == LIVRE)
    }

    pub(crate) fn marcas(&self) -> wgpu::RenderPassTimestampWrites<'_> {
        wgpu::RenderPassTimestampWrites {
            query_set: &self.consultas,
            beginning_of_pass_write_index: Some(0),
            end_of_pass_write_index: Some(1),
        }
    }

    /// Com sombra, a medida começa na primeira passagem dela...
    pub(crate) fn marca_do_inicio(&self) -> wgpu::RenderPassTimestampWrites<'_> {
        wgpu::RenderPassTimestampWrites {
            end_of_pass_write_index: None,
            ..self.marcas()
        }
    }

    /// ...e termina na principal.
    pub(crate) fn marca_do_fim(&self) -> wgpu::RenderPassTimestampWrites<'_> {
        wgpu::RenderPassTimestampWrites {
            beginning_of_pass_write_index: None,
            ..self.marcas()
        }
    }

    pub(crate) fn resolver(&self, encoder: &mut wgpu::CommandEncoder, vaga: usize) {
        encoder.resolve_query_set(&self.consultas, 0..2, &self.resolvido, 0);
        encoder.copy_buffer_to_buffer(&self.resolvido, 0, &self.leituras[vaga].buffer, 0, BYTES);
    }

    /// Chamar depois de enviar os comandos.
    pub(crate) fn pedir(&self, vaga: usize) {
        let l = &self.leituras[vaga];
        l.estado.store(ESPERANDO, Ordering::Release);
        let estado = l.estado.clone();
        l.buffer.slice(..).map_async(wgpu::MapMode::Read, move |r| {
            estado.store(if r.is_ok() { PRONTO } else { LIVRE }, Ordering::Release);
        });
    }
}
