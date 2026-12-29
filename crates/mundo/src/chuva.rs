//! Os pingos: um desenho só, calculado no vértice a partir do número do pingo e do tempo.
use crate::ambiente::chuva::Chuva;
use crate::globais::{entrada_uniforme, grupo, layout};
use glam::Vec3;
use placa::{Dono, Fase, Placa, Receita};

/// Pingos no computador e no celular.
const PINGOS: [u32; 2] = [16_000, 4_000];

const CODIGO: &str = concat!(
    placa::sombra_wgsl!(),
    include_str!("comum.wgsl"),
    include_str!("molhado.wgsl"),
    include_str!("chuva.wgsl")
);

struct NaPlaca {
    pipeline: wgpu::RenderPipeline,
    valores: Dono<wgpu::Buffer>,
    grupo: wgpu::BindGroup,
}

/// Nada vai à placa enquanto não chove.
#[derive(Default)]
pub struct Pingos {
    na_placa: Option<NaPlaca>,
    quantos: u32,
}

impl Pingos {
    pub fn preparar(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
        chuva: &Chuva,
        nevoa: Vec3,
        tempo: f32,
        celular: bool,
    ) {
        self.quantos = (PINGOS[usize::from(celular)] as f32 * chuva.atual.pingos).round() as u32;
        if self.quantos == 0 {
            return;
        }
        let n = self.na_placa.get_or_insert_with(|| {
            let l = layout(&placa.device, &[entrada_uniforme(0)]);
            let pipeline = placa.pipeline(
                &Receita {
                    rotulo: "chuva",
                    codigo: CODIGO,
                    vertices: &[],
                    fase: Fase::Transparente,
                    mistura: Some(wgpu::BlendState::ALPHA_BLENDING),
                    dois_lados: true,
                },
                &[comum, &l],
            );
            let valores = placa.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("chuva"),
                size: size_of::<[[f32; 4]; 4]>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let grupo = grupo(&placa.device, &l, &[valores.as_entire_binding()]);
            NaPlaca {
                pipeline,
                valores: valores.into(),
                grupo,
            }
        });
        let mut a = chuva.atual;
        if celular {
            // Menos pingos: ficam mais perto da câmera e um pouco mais cheios.
            a.caixa = a.caixa.map(|m| m * 0.6);
            a.largura *= 1.4;
            a.opacidade *= 1.15;
        }
        let [vx, vz] = chuva.vento(tempo);
        // Um pouco mais clara que o fundo, seja dia ou noite.
        let cor = nevoa * 1.45 + Vec3::new(0.062, 0.070, 0.082);
        let valores = [
            [a.velocidade, a.comprimento, a.largura, a.opacidade],
            [vx, vz, a.balanco, tempo % 3600.0],
            cor.extend(0.0).to_array(),
            // Nada colado na câmera: risco grande na frente de tudo não é chuva.
            [a.caixa[0], a.caixa[1], a.caixa[1] * 0.11, 0.0],
        ];
        placa
            .queue
            .write_buffer(&n.valores, 0, bytemuck::cast_slice(&valores));
    }

    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>) {
        let (Some(n), true) = (&self.na_placa, self.quantos > 0) else {
            return;
        };
        passe.set_pipeline(&n.pipeline);
        passe.set_bind_group(2, &n.grupo, &[]);
        passe.draw(0..6, 0..self.quantos);
    }

    #[must_use]
    pub fn contagem(&self) -> (u32, u64) {
        (u32::from(self.quantos > 0), u64::from(self.quantos) * 2)
    }
}
