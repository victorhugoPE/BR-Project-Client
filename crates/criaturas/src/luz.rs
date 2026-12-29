//! Luz e névoa dos seres: o mundo preenche a cada quadro. Cores lineares, já vezes a
//! intensidade (`AmbientLight`, `HemisphereLight` e `DirectionalLight` do cliente anterior).
use glam::Vec3;

/// Névoa atmosférica do cliente anterior (`fog-atmos.js`); sem ela vale a linear (perto, longe).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct NevoaAtmosferica {
    /// Densidade na base, queda com a altura, altura da base.
    pub densidade: f32,
    pub queda: f32,
    pub base: f32,
    pub direcao_do_sol: Vec3,
    pub forca_do_sol: f32,
    pub cor_do_sol: Vec3,
    pub opacidade_maxima: f32,
    /// Fim do mundo carregado (início, fim) e distância sem névoa.
    pub borda: (f32, f32),
    pub limpo: f32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Luz {
    pub ambiente: Vec3,
    pub ceu: Vec3,
    pub solo: Vec3,
    pub sol: Vec3,
    /// De onde a luz vem (normalizada).
    pub direcao_do_sol: Vec3,
    pub cor_da_nevoa: Vec3,
    /// Névoa linear `(perto, longe)`; `None` desliga.
    pub nevoa: Option<(f32, f32)>,
    pub atmosfera: Option<NevoaAtmosferica>,
    pub exposicao: f32,
    /// Celular: o cliente anterior mistura a névoa em sRGB, sobre a cor já codificada (como o `mundo`).
    pub nevoa_em_srgb: bool,
}

fn linear(c: u32) -> Vec3 {
    let canal = |d: u32| {
        let v = ((c >> d) & 0xff) as f32 / 255.0;
        if v <= 0.040_45 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    Vec3::new(canal(16), canal(8), canal(0))
}

impl Default for Luz {
    /// O meio-dia do cliente anterior ao ar livre (`app/view.js`), sem névoa.
    fn default() -> Self {
        Self {
            ambiente: linear(0xdd_e3ed) * 1.15,
            ceu: linear(0xe4_edfc) * 1.10,
            solo: linear(0x90_8575) * 1.10,
            sol: linear(0xff_f2dc) * 1.65,
            direcao_do_sol: Vec3::new(0.5, 1.0, 0.35).normalize(),
            cor_da_nevoa: linear(0x80_8080),
            nevoa: None,
            atmosfera: None,
            exposicao: 1.0,
            nevoa_em_srgb: false,
        }
    }
}

/// Quantas luzes pontuais cabem (as `LUZES` do `mundo`: tocha, braseiros e lampiões).
pub const MAXIMO_DE_PONTUAIS: usize = 20;

/// `PointLight` do three: tocha, braseiro ou lampião, já escolhida por quem conhece o mundo.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LuzPontual {
    pub posicao: Vec3,
    /// Linear, vezes a intensidade.
    pub cor: Vec3,
    /// `distance`; zero ou menos não acende.
    pub alcance: f32,
    /// `decay`.
    pub queda: f32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct LuzUniforme {
    ambiente: [f32; 4],
    ceu: [f32; 4],
    solo: [f32; 4],
    sol: [f32; 4],
    direcao: [f32; 4],
    nevoa_cor: [f32; 4],
    nevoa_linear: [f32; 4],
    atm: [f32; 4],
    atm_sol: [f32; 4],
    atm_cor_sol: [f32; 4],
    atm_borda: [f32; 4],
    /// w: alcance; as usadas vêm primeiro e um zero encerra.
    pontual_pos: [[f32; 4]; MAXIMO_DE_PONTUAIS],
    /// w: queda.
    pontual_cor: [[f32; 4]; MAXIMO_DE_PONTUAIS],
}

impl LuzUniforme {
    #[must_use]
    pub fn tem_pontuais(&self) -> bool {
        self.pontual_pos[0][3] > 0.0
    }

    /// Junta as luzes pontuais; além de [`MAXIMO_DE_PONTUAIS`] ficam de fora.
    pub fn acender(&mut self, luzes: &[LuzPontual]) {
        let acesas = luzes.iter().filter(|l| l.alcance > 0.0);
        for (i, l) in acesas.take(MAXIMO_DE_PONTUAIS).enumerate() {
            self.pontual_pos[i] = l.posicao.extend(l.alcance).to_array();
            self.pontual_cor[i] = l.cor.extend(l.queda).to_array();
        }
    }
}

impl Luz {
    #[must_use]
    pub fn uniforme(&self) -> LuzUniforme {
        let v = |c: Vec3, w: f32| [c.x, c.y, c.z, w];
        let (perto, longe, ligada) = match self.nevoa {
            Some((p, l)) => (p, l.max(p + 1e-3), 1.0),
            None => (0.0, 1.0, 0.0),
        };
        let a = self.atmosfera;
        LuzUniforme {
            ambiente: v(self.ambiente, self.exposicao),
            ceu: v(self.ceu, 0.0),
            solo: v(self.solo, 0.0),
            sol: v(self.sol, 0.0),
            direcao: v(self.direcao_do_sol.normalize_or_zero(), 0.0),
            nevoa_cor: v(self.cor_da_nevoa, 0.0),
            nevoa_linear: [
                perto,
                longe,
                ligada,
                f32::from(u8::from(self.nevoa_em_srgb)),
            ],
            atm: a.map_or([0.0; 4], |a| [a.densidade, a.queda, a.base, 1.0]),
            atm_sol: a.map_or([0.0, 1.0, 0.0, 0.0], |a| {
                v(a.direcao_do_sol, a.forca_do_sol)
            }),
            atm_cor_sol: a.map_or([1.0; 4], |a| v(a.cor_do_sol, a.opacidade_maxima)),
            atm_borda: a.map_or([1e6, 2e6, 0.0, 0.0], |a| {
                [a.borda.0, a.borda.1, a.limpo, 0.0]
            }),
            pontual_pos: [[0.0; 4]; MAXIMO_DE_PONTUAIS],
            pontual_cor: [[0.0; 4]; MAXIMO_DE_PONTUAIS],
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn uniforme_tem_o_tamanho_do_wgsl() {
        assert_eq!(size_of::<LuzUniforme>(), (11 + 2 * MAXIMO_DE_PONTUAIS) * 16);
        let u = Luz::default().uniforme();
        assert_eq!(u.nevoa_linear[2], 0.0);
    }

    #[test]
    fn apagadas_ficam_de_fora_e_as_acesas_vem_primeiro() {
        let luz = |alcance, x| LuzPontual {
            posicao: Vec3::X * x,
            cor: Vec3::ONE,
            alcance,
            queda: 1.3,
        };
        let mut u = Luz::default().uniforme();
        u.acender(&[luz(0.0, 1.0), luz(60.0, 2.0)]);
        assert!(u.tem_pontuais());
        assert_eq!(u.pontual_pos[0], [2.0, 0.0, 0.0, 60.0]);
        assert_eq!(u.pontual_cor[0][3], 1.3);
        assert_eq!(u.pontual_pos[1][3], 0.0);
        u.acender(&vec![luz(1.0, 0.0); MAXIMO_DE_PONTUAIS + 3]);
        assert_eq!(u.pontual_pos[MAXIMO_DE_PONTUAIS - 1][3], 1.0);
    }
}
