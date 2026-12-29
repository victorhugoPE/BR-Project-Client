//! `NArrow` (`ArrowProjectile` do cliente anterior): presa no arco até o tiro, depois voa reta atrás do alvo e
//! chega no instante marcado, na curva de aceleração do projétil.
use crate::cena::{Cena, Corpo};
use crate::particulas::UU;
use crate::voo::mirando;
use glam::{Quat, Vec3};

const VELOCIDADE: f32 = 1500.0;
const ACELERACAO: f32 = 3000.0;
/// Quanto antes do tiro a flecha aparece no arco (valor do cliente anterior, não do cliente).
const ANTES_DO_TIRO_S: f32 = 0.2;
/// `sqrt(r*h)` de um guerreiro humano (9 x 23).
const REFERENCIA_DE_ESCALA: f32 = 207.0;
const OSSOS_DO_ARCO: [&str; 3] = ["Bow_Bone", "Bow Bone", "Weapon_R_Bone"];

/// Segundos para percorrer `distancia` metros saindo com a velocidade do `NArrow`.
#[must_use]
pub fn tempo_de_voo(distancia: f32) -> f32 {
    let (v, a, d) = (VELOCIDADE, ACELERACAO, distancia / UU);
    if d <= 0.0 {
        return 0.0;
    }
    (-v + (v * v + 2.0 * a * d).sqrt()) / a
}

/// Fração do caminho andada na fração `s` do voo.
fn andado(s: f32, natural: f32) -> f32 {
    if natural <= 0.0 {
        return s;
    }
    let d = |t: f32| VELOCIDADE * t + ACELERACAO * t * t / 2.0;
    d(s * natural) / d(natural)
}

/// O que acontece quando chega.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AoChegar {
    Nada,
    /// Explode o lançamento com este número.
    Explodir(u32),
}

#[derive(Debug, Clone)]
pub struct Flecha {
    pub de: i32,
    pub alvo: i32,
    /// Conjuração que ainda pode desistir dela.
    pub conjurador: Option<i32>,
    pub ao_chegar: AoChegar,
    pub pos: Vec3,
    pub giro: Quat,
    pub escala: f32,
    origem: Vec3,
    mira: Vec3,
    /// Instantes do relógio do motor.
    aparece_em: f64,
    solta_em: f64,
    voo: f32,
    natural: f32,
}

fn do_arco(cena: &dyn Cena, id: i32, c: &Corpo) -> Vec3 {
    OSSOS_DO_ARCO
        .iter()
        .find_map(|n| cena.osso(id, n))
        .map_or_else(|| c.centro(), |o| o.0)
}

impl Flecha {
    /// `chegada`: segundos até o dano (golpe de arco). `tiro`: segundos até soltar (habilidade), e o
    /// voo dura o natural.
    #[must_use]
    pub fn nova(
        cena: &dyn Cena,
        agora: f64,
        (de, alvo): (i32, i32),
        chegada: f32,
        tiro: Option<f32>,
    ) -> Option<Self> {
        let (a, b) = (cena.corpo(de)?, cena.corpo(alvo)?);
        let origem = do_arco(cena, de, &a);
        let natural = tempo_de_voo(origem.distance(b.centro()));
        let ate_bater = match tiro {
            Some(t) => t + natural,
            None if chegada > 0.0 => chegada,
            None => natural,
        };
        let voo = natural.min(ate_bater);
        let solta_em = agora + f64::from(ate_bater - voo);
        let cilindro = a.raio * a.altura / (UU * UU);
        Some(Self {
            de,
            alvo,
            conjurador: tiro.map(|_| de),
            ao_chegar: AoChegar::Nada,
            pos: origem,
            giro: mirando(b.centro() - origem),
            escala: if cilindro > 0.0 {
                (cilindro / REFERENCIA_DE_ESCALA).sqrt()
            } else {
                1.0
            },
            origem,
            mira: b.centro(),
            aparece_em: (solta_em - f64::from(ANTES_DO_TIRO_S)).max(agora),
            solta_em,
            voo,
            natural,
        })
    }

    #[must_use]
    pub fn visivel(&self, agora: f64) -> bool {
        agora >= self.aparece_em
    }

    #[must_use]
    pub fn solta(&self, agora: f64) -> bool {
        agora >= self.solta_em
    }

    #[must_use]
    pub fn chegaria(&self, agora: f64) -> bool {
        agora >= self.solta_em + f64::from(self.voo)
    }

    /// Verdadeiro ao acertar.
    pub fn andar(&mut self, cena: &dyn Cena, agora: f64) -> bool {
        if let Some(c) = cena.corpo(self.alvo) {
            self.mira = c.centro();
        }
        if !self.solta(agora) {
            if let Some(c) = cena.corpo(self.de) {
                self.origem = do_arco(cena, self.de, &c);
            }
            self.pos = self.origem;
            self.giro = mirando(self.mira - self.origem);
            return false;
        }
        let s = if self.voo > 0.0 {
            (((agora - self.solta_em) as f32) / self.voo).min(1.0)
        } else {
            1.0
        };
        self.pos = self.origem.lerp(self.mira, andado(s, self.natural));
        let d = self.mira - self.origem;
        if d != Vec3::ZERO {
            self.giro = mirando(d);
        }
        s >= 1.0
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    struct Par;
    impl Cena for Par {
        fn corpo(&self, id: i32) -> Option<Corpo> {
            Some(Corpo {
                pes: Vec3::new(if id == 1 { 0.0 } else { 6.0 }, 0.0, 0.0),
                giro: 0.0,
                raio: 0.09,
                altura: 0.23,
                morto: false,
                npc: false,
                arma: 5,
                escudo: false,
            })
        }
    }

    #[test]
    fn chega_no_instante_do_dano_e_aparece_pouco_antes_de_soltar() {
        let mut f = Flecha::nova(&Par, 0.0, (1, 2), 1.0, None).unwrap();
        let natural = tempo_de_voo(6.0);
        assert!((natural - 0.306).abs() < 0.01, "{natural}");
        assert!((f.escala - 1.0).abs() < 1e-3);
        assert!(!f.visivel(0.4) && f.visivel(0.55));
        assert!(!f.andar(&Par, 0.99));
        assert!(f.andar(&Par, 1.0 + 1e-3));
        assert!((f.pos.x - 6.0).abs() < 1e-4);
    }

    #[test]
    fn habilidade_solta_no_tiro_e_dano_curto_aperta_o_voo() {
        let f = Flecha::nova(&Par, 0.0, (1, 2), 0.0, Some(2.0)).unwrap();
        assert!(f.solta(2.01) && !f.solta(1.9) && f.conjurador == Some(1));
        let mut g = Flecha::nova(&Par, 0.0, (1, 2), 0.1, None).unwrap();
        assert!(g.solta(0.0));
        assert!(g.andar(&Par, 0.11));
    }
}
