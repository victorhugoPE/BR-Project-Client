//! As luzes dos palcos do cliente anterior (three.js r160): ambiente, hemisfério, três direcionais, a luz do
//! peito do personagem e a exposição do ACES. Cores já lineares e vezes a intensidade.
use glam::Vec3;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Estudio {
    pub ambiente: Vec3,
    pub ceu: Vec3,
    pub solo: Vec3,
    /// (de onde vem, cor).
    pub direcionais: [(Vec3, Vec3); 3],
    pub exposicao: f32,
    /// Força da sombra do corpo no chão.
    pub sombra: f32,
    /// Quanto essa sombra é azulada, da noite.
    pub sombra_fria: f32,
}

#[must_use]
pub fn linear(cor: u32) -> Vec3 {
    let canal = |d: u32| {
        let v = ((cor >> d) & 0xff) as f32 / 255.0;
        if v <= 0.040_45 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    Vec3::new(canal(16), canal(8), canal(0))
}

fn de(x: f32, y: f32, z: f32, cor: u32, forca: f32) -> (Vec3, Vec3) {
    (Vec3::new(x, y, z).normalize(), linear(cor) * forca)
}

impl Estudio {
    /// `createStage`.
    #[must_use]
    pub fn palco() -> Self {
        Self {
            ambiente: linear(0xe2_e8f0) * 1.3,
            ceu: linear(0xff_fbeb),
            solo: linear(0x1e_293b),
            direcionais: [
                de(1.5, 2.8, 2.0, 0xff_e9b8, 2.0),
                de(-1.8, 2.0, -1.8, 0x8f_b4d8, 1.2),
                de(0.0, 1.0, 2.5, 0xff_ffff, 0.9),
            ],
            exposicao: 1.15,
            sombra: 1.0,
            sombra_fria: 0.0,
        }
    }

    /// A praça da árvore: sol da tarde por trás, céu, e a luz que volta do piso de pedra e das folhas douradas.
    #[must_use]
    pub fn cenario(sol: Vec3) -> Self {
        Self {
            ambiente: Vec3::new(0.95, 0.80, 0.58) * 0.95,
            ceu: Vec3::new(0.66, 0.76, 0.95) * 0.9,
            solo: Vec3::new(0.90, 0.62, 0.36) * 1.25,
            direcionais: [
                (
                    sol.try_normalize().unwrap_or(Vec3::Y),
                    Vec3::new(1.0, 0.80, 0.54) * 6.6,
                ),
                (
                    Vec3::new(0.45, 0.55, 1.0).normalize(),
                    Vec3::new(1.0, 0.88, 0.70) * 1.15,
                ),
                (
                    Vec3::new(-0.8, 0.25, 0.5).normalize(),
                    Vec3::new(0.72, 0.80, 1.0) * 0.45,
                ),
            ],
            exposicao: 0.98,
            sombra: 1.0,
            sombra_fria: 0.0,
        }
    }

    /// A mesma praça no fim da tarde (sol baixo e laranja) e de noite (lua por trás, a árvore dourada
    /// e as lanternas em volta). As três se misturam enquanto a hora passa.
    #[must_use]
    pub fn cenario_na_hora(sol: Vec3, tarde: f32, noite: f32) -> Self {
        let dia = Self::cenario(sol);
        let [(rumo, _), (frente, _), (lado, _)] = dia.direcionais;
        let poente = Self {
            ambiente: Vec3::new(0.86, 0.56, 0.42) * 0.72,
            ceu: Vec3::new(0.80, 0.60, 0.62) * 0.75,
            solo: Vec3::new(0.85, 0.48, 0.24) * 0.95,
            direcionais: [
                (rumo, Vec3::new(1.0, 0.56, 0.22) * 7.4),
                (frente, Vec3::new(1.0, 0.74, 0.52) * 0.85),
                (lado, Vec3::new(0.70, 0.62, 0.90) * 0.40),
            ],
            exposicao: 0.95,
            sombra: 0.9,
            sombra_fria: 0.0,
        };
        let luar = Self {
            ambiente: Vec3::new(0.40, 0.48, 0.66) * 0.60,
            ceu: Vec3::new(0.46, 0.50, 0.58) * 0.50,
            solo: Vec3::new(0.50, 0.42, 0.34) * 0.40,
            direcionais: [
                (rumo, Vec3::new(0.52, 0.74, 1.15) * 2.6),
                (frente, Vec3::new(1.0, 0.84, 0.64) * 2.1),
                (lado, Vec3::new(0.50, 0.70, 1.0) * 0.50),
            ],
            exposicao: 0.95,
            sombra: 0.6,
            sombra_fria: 1.0,
        };
        dia.rumo_a(&poente, tarde).rumo_a(&luar, noite)
    }

    fn rumo_a(self, outro: &Self, quanto: f32) -> Self {
        let t = quanto.clamp(0.0, 1.0);
        Self {
            ambiente: self.ambiente.lerp(outro.ambiente, t),
            ceu: self.ceu.lerp(outro.ceu, t),
            solo: self.solo.lerp(outro.solo, t),
            direcionais: std::array::from_fn(|i| {
                let (d, c) = self.direcionais[i];
                (d, c.lerp(outro.direcionais[i].1, t))
            }),
            exposicao: self.exposicao + (outro.exposicao - self.exposicao) * t,
            sombra: self.sombra + (outro.sombra - self.sombra) * t,
            sombra_fria: self.sombra_fria + (outro.sombra_fria - self.sombra_fria) * t,
        }
    }

    /// `CharacterShowcaseViewport`, usada também pelo retrato.
    #[must_use]
    pub fn vitrine() -> Self {
        Self {
            ambiente: linear(0xe2_e8f0) * 1.6,
            ceu: linear(0xff_fbeb) * 1.1,
            solo: linear(0x1e_293b) * 1.1,
            direcionais: [
                de(1.5, 2.8, 2.0, 0xfe_f08a, 2.0),
                de(-1.8, 2.0, -1.8, 0x38_bdf8, 1.8),
                de(0.0, 1.0, 2.5, 0xff_ffff, 1.0),
            ],
            exposicao: 1.25,
            sombra: 1.0,
            sombra_fria: 0.0,
        }
    }
}

/// `pawnLight` do `Character` (só no computador): presa ao grupo, gira com ele.
pub const PEITO_POSICAO: Vec3 = Vec3::new(0.0, 1.1, 0.15);
pub const PEITO_ALCANCE: f32 = 2.5;
pub const PEITO_QUEDA: f32 = 1.4;

#[must_use]
pub fn peito_cor() -> Vec3 {
    linear(0xf8_ebd2) * 0.4
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn a_luz_da_praca_segue_a_hora() {
        let sol = Vec3::new(-0.3, 0.8, -0.5);
        let em = |tarde, noite| Estudio::cenario_na_hora(sol, tarde, noite);
        assert_eq!(em(0.0, 0.0), Estudio::cenario(sol), "de dia nada muda");
        let brilho = |e: &Estudio| e.direcionais[0].1.element_sum() + e.ambiente.element_sum();
        let (dia, tarde, noite) = (em(0.0, 0.0), em(1.0, 0.0), em(0.0, 1.0));
        assert!(brilho(&dia) > brilho(&tarde) && brilho(&tarde) > brilho(&noite));
        let quente = |c: Vec3| c.x / c.z;
        assert!(quente(tarde.direcionais[0].1) > quente(dia.direcionais[0].1));
        assert!(quente(noite.direcionais[0].1) < 1.0, "a lua é azulada");
        assert_eq!(noite, em(0.0, 7.0), "fora da faixa não estoura");
        assert!(brilho(&em(0.5, 0.0)) < brilho(&dia) && brilho(&em(0.5, 0.0)) > brilho(&tarde));
    }
}
