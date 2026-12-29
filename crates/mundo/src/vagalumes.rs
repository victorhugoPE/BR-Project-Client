//! A luz própria da aldeia dos elfos (pedido do dono em 26/12: cidade encantada, clara e cheia de
//! brilho mesmo de noite): pontos luminosos em volta da árvore da praça, calculados no shader pelo
//! número e pela hora, sem nada a enviar a cada quadro.
use crate::ambiente::suave;
use crate::mundo::Nivel;
use glam::Vec3;
use placa::{Fase, Placa, Receita};

const CODIGO: &str = concat!(
    placa::sombra_wgsl!(),
    include_str!("comum.wgsl"),
    include_str!("vagalumes.wgsl")
);
/// O pé da árvore da praça (`oren_elf_worldtree1`, 21_19).
pub(crate) const ARVORE: Vec3 = Vec3::new(453.68, -30.92, -495.31);
/// Até onde a aldeia tem luz própria.
pub(crate) const RAIO_M: f32 = 62.0;
const VISIVEL_M: f32 = 190.0;
/// De dia eles quase somem no sol.
const DE_DIA: f32 = 0.25;

fn quantos(nivel: Nivel) -> u32 {
    match nivel {
        Nivel::Celular => 220,
        Nivel::Computador => 900,
    }
}

/// (hora do jogo, força geral, força do dourado da árvore) da luz própria da aldeia. A geral
/// completa o que a luz do mapa deixa de dar: as subidas e descidas caem nas viradas da luz
/// gravada (20h30, 23h30, 5h30 e 8h30), para a praça nunca ficar mais escura que às 2h (dono,
/// 28/12). Com o sol no céu o dourado vai pela metade, senão a árvore brilha como de noite.
const CURVA: [(f32, f32, f32); 11] = [
    (0.0, 0.3, 0.3),
    (0.75, 1.0, 1.0),
    (5.5, 1.0, 1.0),
    (6.0, 1.93, 0.5),
    (8.5, 1.93, 0.5),
    (9.0, 0.0, 0.0),
    (18.5, 0.0, 0.0),
    (20.5, 0.25, 0.1),
    (21.0, 1.24, 0.45),
    (23.5, 1.24, 0.45),
    (24.0, 0.3, 0.3),
];

/// Quanto a luz própria da aldeia está acesa a esta hora do jogo: `[geral, árvore]`.
pub(crate) fn aceso(hora: f32) -> [f32; 2] {
    let h = hora.rem_euclid(24.0);
    CURVA
        .windows(2)
        .find(|t| h <= t[1].0)
        .map_or([0.0; 2], |t| {
            let k = suave(t[0].0, t[1].0, h);
            [
                t[0].1 + (t[1].1 - t[0].1) * k,
                t[0].2 + (t[1].2 - t[0].2) * k,
            ]
        })
}

/// `encanto` do `comum.wgsl`: centro em x e z, a força no lugar do y (que o shader não usava)
/// e o raio; raio 0 apagada, longe dela ou na masmorra.
pub(crate) fn encanto(forca: f32, masmorra: bool, olho: Vec3) -> [f32; 4] {
    let perto = olho.distance(ARVORE) < RAIO_M + 700.0;
    let raio = if masmorra || forca <= 0.0 || !perto {
        0.0
    } else {
        RAIO_M
    };
    [ARVORE.x, forca, ARVORE.z, raio]
}

#[derive(Default)]
pub(crate) struct Vagalumes {
    pipeline: Option<wgpu::RenderPipeline>,
    quantos: u32,
}

impl Vagalumes {
    pub fn preparar(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
        olho: Vec3,
        nivel: Nivel,
        masmorra: bool,
    ) {
        let ligados = !masmorra && olho.distance(ARVORE) < VISIVEL_M;
        self.quantos = if ligados { quantos(nivel) } else { 0 };
        if !ligados {
            return;
        }
        self.pipeline.get_or_insert_with(|| {
            let soma = wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::SrcAlpha,
                dst_factor: wgpu::BlendFactor::One,
                operation: wgpu::BlendOperation::Add,
            };
            placa.pipeline(
                &Receita {
                    rotulo: "vagalumes",
                    codigo: CODIGO,
                    vertices: &[],
                    fase: Fase::Transparente,
                    mistura: Some(wgpu::BlendState {
                        color: soma,
                        alpha: wgpu::BlendComponent::OVER,
                    }),
                    dois_lados: true,
                },
                &[comum],
            )
        });
    }

    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>) {
        if let (Some(p), true) = (&self.pipeline, self.quantos > 0) {
            passe.set_pipeline(p);
            passe.draw(0..6, 0..self.quantos);
        }
    }

    #[must_use]
    pub fn contagem(&self) -> (u32, u64) {
        (u32::from(self.quantos > 0), u64::from(self.quantos) * 2)
    }
}

/// Quanto os pontos brilham, da noite cheia ao meio-dia.
#[must_use]
pub(crate) fn forca(noite: f32) -> f32 {
    DE_DIA + (1.0 - DE_DIA) * noite
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn a_aldeia_so_tem_luz_propria_de_noite_e_fora_da_masmorra() {
        assert_eq!(encanto(1.0, false, ARVORE)[3], RAIO_M);
        assert_eq!(encanto(0.0, false, ARVORE)[3], 0.0);
        assert_eq!(encanto(1.0, true, ARVORE)[3], 0.0);
        assert_eq!(encanto(1.0, false, Vec3::new(9000.0, 0.0, 0.0))[3], 0.0);
        assert!(forca(0.0) < 0.3 && forca(1.0) == 1.0);
    }

    #[test]
    fn a_luz_da_aldeia_cobre_o_entardecer_e_a_manha_sem_saltar() {
        // Noite cheia como sempre; de dia, nada.
        assert_eq!(aceso(2.0), [1.0, 1.0]);
        for h in [10.0, 12.0, 15.0, 17.0] {
            assert_eq!(aceso(h), [0.0, 0.0], "{h}");
        }
        // Começa baixinho no fim da tarde, está acesa antes dos postes (22h30) e segue de manhã.
        assert!(aceso(20.0)[0] > 0.0 && aceso(20.0)[0] < 0.5);
        for h in [21.0, 22.0, 22.5, 23.0, 6.0, 7.0, 8.0, 8.5] {
            let [geral, arvore] = aceso(h);
            assert!(geral > 0.5, "{h}: {geral}");
            // Com o sol no céu a árvore não brilha como de noite.
            assert!(arvore < 0.6, "{h}: {arvore}");
        }
        // Sem salto, nem na virada do dia.
        for i in 0..2400 {
            let (a, b) = (aceso(i as f32 * 0.01), aceso((i + 1) as f32 * 0.01));
            for k in 0..2 {
                assert!(
                    (a[k] - b[k]).abs() < 0.06,
                    "{}: {a:?} {b:?}",
                    i as f32 * 0.01
                );
            }
        }
    }
}
