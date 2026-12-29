//! Raios de sol entre os galhos: feixes translúcidos presos às copas grandes perto do jogador, na
//! direção do sol. O cliente original não os tem em árvore nenhuma (os dele são malhas postas em
//! cavernas), então aqui só entram as de alguns lugares, `LUGARES`: decisão do dono em 26/12.
use crate::ambiente::rampas;
use crate::corte::Caixa;
use crate::mundo::Nivel;
use bytemuck::{Pod, Zeroable};
use glam::Vec3;
use placa::{Dono, Fase, Placa, Receita};
use std::f32::consts::TAU;

const CODIGO: &str = concat!(
    placa::sombra_wgsl!(),
    include_str!("comum.wgsl"),
    include_str!("raios.wgsl")
);
/// Onde as árvores grandes ganham feixes: centro (x, z da cena, metros) e raio. Fora daqui, nenhuma.
const LUGARES: [([f32; 2], f32); 4] = [
    // Praça da aldeia dos elfos (21_19).
    ([454.0, -495.0], 60.0),
    // A Árvore-Mãe, ao norte da aldeia (21_19).
    ([462.0, -402.0], 60.0),
    // Floresta dos Espelhos (24_20).
    ([1475.0, -800.0], 175.0),
    // As seis gigantes da Ilha Primitiva (20_17).
    ([205.0, 145.0], 90.0),
];
/// Menores que isto são moitas e mudas. Na cena um humano tem 0,46 m.
const ALTURA_MINIMA_M: f32 = 3.0;
const COPA_MINIMA_M: f32 = 2.4;
const COMPRIMENTO_MAXIMO_M: f32 = 45.0;
/// Copa de árvore-mãe: leva `VEZES_NA_GIGANTE` o teto de feixes.
const GIGANTE_M: f32 = 8.0;
const VEZES_NA_GIGANTE: u32 = 5;
/// O vão sob a copa gigante é claro: o mesmo feixe sumiria nele.
const FORCA_NA_GIGANTE: f32 = 1.7;
/// Altura de onde saem os feixes dela, em metros e em parte da árvore (vale a maior): logo acima do
/// vão (a caixa das folhas começa nas plantas do pé).
const SAIDA_NA_GIGANTE_M: f32 = 8.0;
const SAIDA_NA_GIGANTE: f32 = 0.35;
/// Fração final do alcance em que o feixe some.
const SUMICO: f32 = 0.35;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Copa {
    /// Meio da copa no plano, na altura de onde o feixe sai.
    centro: Vec3,
    raio: f32,
    chao: f32,
}

fn tem_raios(p: Vec3) -> bool {
    LUGARES
        .iter()
        .any(|&([x, z], raio)| Vec3::new(x - p.x, 0.0, z - p.z).length() <= raio)
}

impl Copa {
    /// `folhas` e `tudo`: caixas no mundo. `None` se não é árvore grande ou o lugar não tem raios.
    pub fn nova(folhas: &Caixa, tudo: &Caixa) -> Option<Self> {
        let lado = folhas.max - folhas.min;
        let raio = lado.x.min(lado.z) * 0.5;
        let grande = tudo.max.y - tudo.min.y >= ALTURA_MINIMA_M && raio * 2.0 >= COPA_MINIMA_M;
        let mut saida = folhas.min.y + lado.y * 0.4;
        if raio > GIGANTE_M {
            let altura = (tudo.max.y - tudo.min.y) * SAIDA_NA_GIGANTE;
            saida = (tudo.min.y + altura.max(SAIDA_NA_GIGANTE_M)).min(folhas.max.y);
        }
        let centro = ((folhas.min + folhas.max) * 0.5).with_y(saida);
        (grande && tem_raios(centro)).then_some(Self {
            centro,
            raio,
            chao: tudo.min.y,
        })
    }

    fn distancia(&self, olho: Vec3) -> f32 {
        ((self.centro - olho).with_y(0.0).length() - self.raio).max(0.0)
    }
}

#[derive(Debug, Clone, Copy)]
struct Teto {
    copas: usize,
    feixes: u32,
    alcance: f32,
}

fn teto(nivel: Nivel) -> Teto {
    match nivel {
        Nivel::Celular => Teto {
            copas: 4,
            feixes: 3,
            alcance: 45.0,
        },
        Nivel::Computador => Teto {
            copas: 12,
            feixes: 6,
            alcance: 90.0,
        },
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct Feixe {
    topo: [f32; 3],
    largura: f32,
    pe: [f32; 3],
    fase: f32,
    forca: f32,
}

const FEIXES: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Feixe>() as u64,
    step_mode: wgpu::VertexStepMode::Instance,
    attributes: &wgpu::vertex_attr_array![
        0 => Float32x3, 1 => Float32, 2 => Float32x3, 3 => Float32, 4 => Float32
    ],
};

fn degrau(a: f32, b: f32, v: f32) -> f32 {
    let t = ((v - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// 0 à noite e na chuva; mais forte com o sol inclinado que a pino.
fn forca_do_sol(hora: f32, chuva: f32) -> f32 {
    if rampas::hora_de_lua(hora) {
        return 0.0;
    }
    let y = rampas::sol(hora).y;
    degrau(0.02, 0.2, y) * (1.0 - 0.35 * degrau(0.7, 1.0, y)) * (1.0 - chuva).max(0.0)
}

/// Sorteio fixo por árvore e feixe: o mesmo em qualquer quadro e em qualquer aparelho.
fn sorte(copa: &Copa, n: u32) -> f32 {
    let mut h = (copa.centro.x * 10.0) as i32 as u32;
    h = h.wrapping_mul(0x9E37_79B1) ^ (copa.centro.z * 10.0) as i32 as u32;
    h = h.wrapping_mul(0x85EB_CA77) ^ n;
    h ^= h >> 15;
    h = h.wrapping_mul(0xC2B2_AE3D);
    h ^= h >> 13;
    h as f32 / u32::MAX as f32
}

fn feixe(copa: &Copa, i: u32, sol: Vec3, forca: f32) -> Feixe {
    let s = |n| sorte(copa, i * 5 + n);
    let volta = s(0) * TAU;
    let longe = copa.raio * (0.15 + 0.6 * s(1).sqrt());
    let topo = copa.centro + Vec3::new(volta.cos(), 0.0, volta.sin()) * longe;
    let comprimento = ((topo.y - copa.chao) / sol.y.max(0.05)).min(COMPRIMENTO_MAXIMO_M);
    Feixe {
        topo: topo.to_array(),
        largura: (0.25 + 0.55 * s(2)) * (copa.raio / 4.0).sqrt().clamp(0.8, 3.0),
        pe: (topo - sol * comprimento).to_array(),
        fase: s(3) * TAU,
        forca: forca * (0.55 + 0.45 * s(4)),
    }
}

#[derive(Default)]
pub(crate) struct Raios {
    pipeline: Option<wgpu::RenderPipeline>,
    buffer: Option<Dono<wgpu::Buffer>>,
    perto: Vec<(f32, Copa)>,
    lista: Vec<Feixe>,
}

impl Raios {
    /// As copas mais próximas, até o teto. A primeira que ficou de fora vira o alcance: quem
    /// entra ou sai da lista já está apagado.
    fn escolher<'a>(
        &mut self,
        copas: impl Iterator<Item = &'a Copa>,
        olho: Vec3,
        sol: Vec3,
        forca: f32,
        teto: Teto,
    ) {
        self.perto.clear();
        self.lista.clear();
        if forca <= 0.0 {
            return;
        }
        for c in copas {
            let d = c.distancia(olho);
            if d >= teto.alcance {
                continue;
            }
            let lugar = self.perto.partition_point(|p| p.0 <= d);
            if lugar > teto.copas {
                continue;
            }
            self.perto.insert(lugar, (d, *c));
            self.perto.truncate(teto.copas + 1);
        }
        let alcance = self.perto.get(teto.copas).map_or(teto.alcance, |p| p.0);
        for (d, c) in self.perto.iter().take(teto.copas) {
            let f = forca * (1.0 - degrau(alcance * (1.0 - SUMICO), alcance.max(0.01), *d));
            if f <= 0.0 {
                continue;
            }
            let (vezes, f) = if c.raio > GIGANTE_M {
                (VEZES_NA_GIGANTE, f * FORCA_NA_GIGANTE)
            } else {
                (1, f)
            };
            let quantos = ((c.raio * 0.9) as u32).clamp(2, teto.feixes * vezes);
            self.lista.extend((0..quantos).map(|i| feixe(c, i, sol, f)));
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn preparar<'a>(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
        copas: impl Iterator<Item = &'a Copa>,
        olho: Vec3,
        sol: Vec3,
        (hora, chuva): (f32, f32),
        nivel: Nivel,
    ) {
        self.escolher(copas, olho, sol, forca_do_sol(hora, chuva), teto(nivel));
        if self.lista.is_empty() {
            return;
        }
        self.pipeline.get_or_insert_with(|| {
            placa.pipeline(
                &Receita {
                    rotulo: "raios-de-sol",
                    codigo: CODIGO,
                    vertices: &[FEIXES],
                    fase: Fase::Transparente,
                    mistura: Some(wgpu::BlendState::ALPHA_BLENDING),
                    dois_lados: true,
                },
                &[comum],
            )
        });
        let maximo = teto(nivel);
        let buffer = self.buffer.get_or_insert_with(|| {
            Dono::from(placa.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("raios-de-sol"),
                size: (maximo.copas
                    * (maximo.feixes * VEZES_NA_GIGANTE) as usize
                    * size_of::<Feixe>()) as u64,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }))
        });
        placa
            .queue
            .write_buffer(buffer, 0, bytemuck::cast_slice(&self.lista));
    }

    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>) {
        if let (Some(p), Some(b), false) = (&self.pipeline, &self.buffer, self.lista.is_empty()) {
            passe.set_pipeline(p);
            passe.set_vertex_buffer(0, b.slice(..));
            passe.draw(0..6, 0..self.lista.len() as u32);
        }
    }

    #[must_use]
    pub fn contagem(&self) -> (u32, u64) {
        let n = self.lista.len() as u64;
        (u32::from(n > 0), n * 2)
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn caixa(min: [f32; 3], max: [f32; 3]) -> Caixa {
        let mut c = Caixa::VAZIA;
        c.crescer(Vec3::from_array(min));
        c.crescer(Vec3::from_array(max));
        c
    }

    fn arvore(x: f32) -> Copa {
        Copa {
            centro: Vec3::new(x, 7.8, 0.0),
            raio: 4.0,
            chao: 0.0,
        }
    }

    #[test]
    fn moita_nao_tem_feixe() {
        let moita = caixa([0.0; 3], [6.0, 1.0, 6.0]);
        assert!(Copa::nova(&moita, &moita).is_none());
        let poste = caixa([0.0; 3], [1.0, 9.0, 1.0]);
        assert!(Copa::nova(&poste, &poste).is_none());
    }

    #[test]
    fn so_nos_lugares_escolhidos() {
        let em = |x: f32, z: f32| {
            let c = |a: [f32; 3], b: [f32; 3]| {
                caixa([x + a[0], a[1], z + a[2]], [x + b[0], b[1], z + b[2]])
            };
            Copa::nova(
                &c([-4.0, 5.0, -4.0], [4.0, 12.0, 4.0]),
                &c([-4.0, 0.0, -4.0], [4.0, 12.0, 4.0]),
            )
        };
        assert!(em(447.0, -509.0).is_some(), "aldeia dos elfos");
        assert!(em(1594.0, -760.0).is_some(), "Floresta dos Espelhos");
        // O salgueiro na beira do rio, na foto do dono.
        assert!(em(469.0, -623.0).is_none(), "campo dos elfos");
        assert!(em(-840.0, -2430.0).is_none(), "resto do mundo");
    }

    #[test]
    fn some_de_noite_e_na_chuva() {
        assert_eq!(forca_do_sol(1.0, 0.0), 0.0);
        assert_eq!(forca_do_sol(12.0, 1.0), 0.0);
        assert!(forca_do_sol(12.0, 0.0) > 0.4);
    }

    #[test]
    fn o_feixe_desce_na_direcao_do_sol_ate_o_chao() {
        let sol = Vec3::new(0.6, 0.8, 0.0);
        let f = feixe(&arvore(0.0), 1, sol, 1.0);
        let (topo, pe) = (Vec3::from_array(f.topo), Vec3::from_array(f.pe));
        assert!((topo - pe).normalize().abs_diff_eq(sol, 1e-4));
        assert!(pe.y.abs() < 1e-3, "{pe}");
        assert!(topo.with_y(0.0).length() <= 4.0, "sai de dentro da copa");
    }

    #[test]
    fn respeita_o_teto_e_quem_entra_na_lista_entra_apagado() {
        let copas: Vec<Copa> = (0..40).map(|i| arvore(i as f32 * 5.0)).collect();
        let mut r = Raios::default();
        let t = teto(Nivel::Celular);
        let mut somas = Vec::new();
        for passo in 0..200 {
            let olho = Vec3::new(passo as f32 * 0.1, 1.7, 0.0);
            r.escolher(copas.iter(), olho, Vec3::Y, 1.0, t);
            assert!(r.lista.len() <= t.copas * t.feixes as usize);
            somas.push(r.lista.iter().map(|f| f.forca).sum::<f32>());
        }
        let salto = somas.windows(2).map(|s| (s[1] - s[0]).abs());
        assert!(salto.fold(0.0, f32::max) < 0.6, "{somas:?}");
        assert!(somas.iter().all(|s| *s > 0.0));
    }

    #[test]
    fn longe_de_tudo_nada() {
        let mut r = Raios::default();
        let c = [arvore(500.0)];
        r.escolher(c.iter(), Vec3::ZERO, Vec3::Y, 1.0, teto(Nivel::Computador));
        assert!(r.lista.is_empty());
    }
}
