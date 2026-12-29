//! O grupo das sombras de quem as recebe: corpos e manchas.
use placa::{Placa, Recepcao, wgpu};

pub struct GrupoDaSombra {
    pub layout: wgpu::BindGroupLayout,
    pub grupo: wgpu::BindGroup,
    geracao: u64,
}

fn grupo(placa: &Placa, layout: &wgpu::BindGroupLayout, r: &Recepcao) -> wgpu::BindGroup {
    let entradas: Vec<_> = (0..)
        .zip(r.recursos())
        .map(|(binding, resource)| wgpu::BindGroupEntry { binding, resource })
        .collect();
    placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("sombra dos seres"),
        layout,
        entries: &entradas,
    })
}

impl GrupoDaSombra {
    #[must_use]
    pub fn novo(placa: &Placa) -> Self {
        let layout = super::seres::layout(placa, "sombra dos seres", &Recepcao::entradas(0));
        let grupo = grupo(placa, &layout, &Recepcao::vazia(&placa.device));
        Self {
            layout,
            grupo,
            geracao: 0,
        }
    }

    pub fn receber(&mut self, placa: &Placa, r: &Recepcao) {
        if r.geracao != self.geracao {
            self.geracao = r.geracao;
            self.grupo = grupo(placa, &self.layout, r);
        }
    }
}
