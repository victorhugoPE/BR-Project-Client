//! Céu na placa: um triângulo de tela cheia, só nos pontos que o mundo não cobriu.
use crate::ambiente::ceu::Ceu;
use crate::ambiente::neblina::Neblina;
use crate::entrada::Ceu as Imagens;
use crate::globais::{entrada_textura, entrada_uniforme, grupo, layout};
use crate::textura::Pilha;
use bytemuck::{Pod, Zeroable};
use glam::Vec3;
use placa::{Dono, Fase, Placa, Receita};

const CODIGO: &str = concat!(
    placa::sombra_wgsl!(),
    include_str!("comum.wgsl"),
    include_str!("ceu.wgsl")
);

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct Uniforme {
    cores: [[f32; 4]; 6],
    nevoa: [f32; 4],
    sol: [f32; 4],
    lua: [f32; 4],
    lua_direita: [f32; 4],
    lua_cima: [f32; 4],
    estrelas: [[f32; 4]; 3],
    desvio_a: [f32; 4],
    desvio_b: [f32; 4],
    desvio_c: [f32; 4],
    a: [f32; 4],
    b: [f32; 4],
    c: [f32; 4],
}

pub struct CeuNaPlaca {
    pipeline: wgpu::RenderPipeline,
    uniforme: Dono<wgpu::Buffer>,
    _pilhas: [Pilha; 2],
    grupo: wgpu::BindGroup,
    pub bytes_textura: usize,
}

fn v4(v: Vec3) -> [f32; 4] {
    v.extend(0.0).to_array()
}

impl CeuNaPlaca {
    pub fn novo(placa: &Placa, comum: &wgpu::BindGroupLayout, imagens: &Imagens) -> Self {
        use wgpu::TextureViewDimension::D2Array;
        let l = layout(
            &placa.device,
            &[
                entrada_uniforme(0),
                entrada_textura(1, D2Array),
                entrada_textura(2, D2Array),
            ],
        );
        let pipeline = placa.pipeline(
            &Receita {
                rotulo: "ceu",
                codigo: CODIGO,
                vertices: &[],
                // Depois de tudo que é opaco ou recortado: a placa descarta o que ficou coberto.
                fase: Fase::Recortado,
                mistura: None,
                dois_lados: true,
            },
            &[comum, &l],
        );
        let ruido = Pilha::unica(&placa.device, &placa.queue, &imagens.ruido);
        let lua = Pilha::unica(&placa.device, &placa.queue, &imagens.lua);
        let uniforme = placa.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("ceu"),
            size: size_of::<Uniforme>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let grupo = grupo(
            &placa.device,
            &l,
            &[
                uniforme.as_entire_binding(),
                wgpu::BindingResource::TextureView(&ruido.vista),
                wgpu::BindingResource::TextureView(&lua.vista),
            ],
        );
        Self {
            pipeline,
            uniforme: uniforme.into(),
            grupo,
            bytes_textura: ruido.bytes + lua.bytes,
            _pilhas: [ruido, lua],
        }
    }

    pub fn preparar(&self, placa: &Placa, c: &Ceu, n: &Neblina, segundos: f32, celular: bool) {
        let m = c.estrelas.to_cols_array_2d();
        let u = Uniforme {
            cores: c.cores.map(v4),
            nevoa: v4(n.cor),
            sol: v4(c.sol),
            lua: v4(c.lua),
            lua_direita: v4(c.lua_direita),
            lua_cima: v4(c.lua_cima),
            estrelas: m.map(|col| [col[0], col[1], col[2], 0.0]),
            desvio_a: c.desvios_a.to_array(),
            desvio_b: c.desvios_b.to_array(),
            desvio_c: [c.desvio_c[0], c.desvio_c[1], c.cobertura, c.cirros],
            a: [c.noite, c.sol_visivel, c.lua_visivel, c.lua_fase],
            b: [c.por_do_sol, c.nublado, 0.0, segundos % 3600.0],
            c: [
                0.9,
                0.08 + 0.25 * n.veu,
                n.veu,
                f32::from(u8::from(celular)),
            ],
        };
        placa
            .queue
            .write_buffer(&self.uniforme, 0, bytemuck::bytes_of(&u));
    }

    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>) {
        passe.set_pipeline(&self.pipeline);
        passe.set_bind_group(2, &self.grupo, &[]);
        passe.draw(0..3, 0..1);
    }
}
