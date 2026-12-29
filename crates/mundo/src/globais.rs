//! Os valores que todos os shaders do mundo leem (grupo 1) e os amostradores.
use bytemuck::{Pod, Zeroable};

/// Lâmpadas, chamas e magias; numa masmorra, a tocha, os braseiros e as magias.
pub(crate) const LUZES: usize = placa::MAXIMO_DE_LUZES;

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, Pod, Zeroable)]
pub(crate) struct Globais {
    pub inv_vp: [[f32; 4]; 4],
    pub sol_dir: [f32; 4],
    pub sol_cor: [f32; 4],
    pub ambiente: [f32; 4],
    pub hemi_ceu: [f32; 4],
    pub hemi_chao: [f32; 4],
    pub tinta: [f32; 4],
    pub nev: [f32; 4],
    pub nev_sol: [f32; 4],
    pub nev_cor_sol: [f32; 4],
    pub nev_borda: [f32; 4],
    pub nev_cor: [f32; 4],
    pub folha: [f32; 4],
    pub foco: [f32; 4],
    pub luz: [f32; 4],
    /// Zênite do céu; w: a água tem os quadros do original.
    pub agua: [f32; 4],
    /// Aldeia dos elfos: centro e raio da luz própria (0 apagada).
    pub encanto: [f32; 4],
    /// O mesmo centro; w: força dos vaga-lumes.
    pub encanto_centro: [f32; 4],
    /// Molhado, poças, anéis; w: 1 com a sombra vinda de cima.
    pub chuva: [f32; 4],
    /// Quanto o céu está fechado.
    pub tempo_ruim: [f32; 4],
    pub lampada_pos: [[f32; 4]; LUZES],
    /// w: queda com a distância.
    pub lampada_cor: [[f32; 4]; LUZES],
}

pub(crate) struct Comum {
    pub buffer: wgpu::Buffer,
    pub layout: wgpu::BindGroupLayout,
    pub grupo: wgpu::BindGroup,
    repetir: [wgpu::Sampler; 3],
    ruido: wgpu::TextureView,
    geracao_da_sombra: u64,
}

pub(crate) fn entrada_textura(
    binding: u32,
    dimensao: wgpu::TextureViewDimension,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: dimensao,
            multisampled: false,
        },
        count: None,
    }
}

pub(crate) fn entrada_uniforme(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

pub(crate) fn layout(
    device: &wgpu::Device,
    entradas: &[wgpu::BindGroupLayoutEntry],
) -> wgpu::BindGroupLayout {
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("mundo"),
        entries: entradas,
    })
}

pub(crate) fn grupo(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    recursos: &[wgpu::BindingResource<'_>],
) -> wgpu::BindGroup {
    let entradas: Vec<_> = (0..)
        .zip(recursos)
        .map(|(binding, r)| wgpu::BindGroupEntry {
            binding,
            resource: r.clone(),
        })
        .collect();
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("mundo"),
        layout,
        entries: &entradas,
    })
}

fn grupo_comum(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    buffer: &wgpu::Buffer,
    [repetir, aniso, prender]: &[wgpu::Sampler; 3],
    sombra: &placa::Recepcao,
    ruido: &wgpu::TextureView,
) -> wgpu::BindGroup {
    let mut recursos = vec![
        buffer.as_entire_binding(),
        wgpu::BindingResource::Sampler(repetir),
        wgpu::BindingResource::Sampler(aniso),
        wgpu::BindingResource::Sampler(prender),
    ];
    recursos.extend(sombra.recursos());
    recursos.push(wgpu::BindingResource::TextureView(ruido));
    grupo(device, layout, &recursos)
}

impl Comum {
    pub(crate) fn novo(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("globais"),
            size: size_of::<Globais>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let amostrador = |modo, mip, aniso| {
            device.create_sampler(&wgpu::SamplerDescriptor {
                label: Some("mundo"),
                address_mode_u: modo,
                address_mode_v: modo,
                mag_filter: wgpu::FilterMode::Linear,
                min_filter: wgpu::FilterMode::Linear,
                mipmap_filter: mip,
                anisotropy_clamp: aniso,
                ..Default::default()
            })
        };
        use wgpu::{AddressMode as M, MipmapFilterMode as F};
        let repetir = amostrador(M::Repeat, F::Linear, 1);
        let aniso = amostrador(M::Repeat, F::Linear, 4);
        let prender = amostrador(M::ClampToEdge, F::Linear, 1);
        let amostra = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
            count: None,
        };
        let mut entradas = vec![entrada_uniforme(0), amostra(1), amostra(2), amostra(3)];
        entradas.extend(placa::Recepcao::entradas(4));
        entradas.push(entrada_textura(8, wgpu::TextureViewDimension::D2));
        let ruido = crate::ruido::criar(device, queue);
        let layout = layout(device, &entradas);
        let repetir = [repetir, aniso, prender];
        let grupo = grupo_comum(
            device,
            &layout,
            &buffer,
            &repetir,
            &placa::Recepcao::vazia(device),
            &ruido,
        );
        Self {
            buffer,
            layout,
            grupo,
            repetir,
            ruido,
            geracao_da_sombra: 0,
        }
    }

    pub(crate) fn receber_sombra(&mut self, device: &wgpu::Device, r: &placa::Recepcao) {
        if r.geracao != self.geracao_da_sombra {
            self.geracao_da_sombra = r.geracao;
            self.grupo = grupo_comum(
                device,
                &self.layout,
                &self.buffer,
                &self.repetir,
                r,
                &self.ruido,
            );
        }
    }
}
