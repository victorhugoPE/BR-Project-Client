//! Cubics: as esferas que voam em volta do dono (`cubics.js` / `ANCubics`).
use crate::cena::Cena;
use crate::efeito::Lugar;
use crate::motor::Motor;
use crate::particulas::UU;
use glam::Vec3;
use std::f32::consts::TAU;

const MAXIMO: usize = 4;
const NASCE_ACIMA_UU: f32 = 100.0;
const VELOCIDADE_MINIMA_UU: f32 = 100.0;
const VOLTA_UU: f32 = 512.0;
const SOME_UU: f32 = 1024.0;
const BALANCO: f32 = 0.08;
const RITMO_DO_BALANCO: f32 = 2.2;

/// `AddNCubic`: id de 1 a 9 e a sua classe.
#[must_use]
pub fn classe(id: u8) -> Option<&'static str> {
    const CLASSES: [&str; 9] = [
        "s_u013_a",
        "s_u013_d",
        "s_u013_c",
        "s_u013_e",
        "s_u013_b",
        "s_u013_e",
        "s_u013_b",
        "s_u013_d",
        "e_u096_cubic",
    ];
    CLASSES.get(usize::from(id).checked_sub(1)?).copied()
}

/// Ângulo do cubic `i` entre `n`, em radianos (`GetVelocity`).
fn angulo(i: usize, n: usize) -> f32 {
    let unidades = match (n, i) {
        (2, 0) => 0x6000,
        (2, _) => 0xA000,
        (3, 1) => 0x8000,
        (3, 2) => 0xA000,
        (4, i) => 0x6000 + i * 0x2000,
        _ => 0x6000,
    };
    unidades as f32 / 65536.0 * TAU
}

#[derive(Debug, Clone, Copy)]
pub struct Cubico {
    pub id: u8,
    pub pos: Vec3,
    serie: u32,
}

#[derive(Debug)]
pub struct Dono {
    pub quem: i32,
    pub cubicos: Vec<Cubico>,
    tempo: f32,
    antes: Option<Vec3>,
}

impl Motor {
    /// A lista do pacote (`CheckCubicStatus`): entram os novos na frente, saem os que sumiram.
    pub fn cubicos(&mut self, cena: &dyn Cena, quem: i32, lista: &[u8]) {
        let i = match self.cubicos.iter().position(|d| d.quem == quem) {
            Some(i) => i,
            None => {
                if !lista.iter().any(|&id| classe(id).is_some()) {
                    return;
                }
                self.cubicos.push(Dono {
                    quem,
                    cubicos: Vec::new(),
                    tempo: 0.0,
                    antes: None,
                });
                self.cubicos.len() - 1
            }
        };
        let efeitos = &mut self.efeitos;
        self.cubicos[i].cubicos.retain(|c| {
            let fica = lista.contains(&c.id);
            if !fica {
                efeitos.retain(|e| e.serie != c.serie);
            }
            fica
        });
        let nasce = cena
            .corpo(quem)
            .map_or(Vec3::ZERO, |c| c.pes + Vec3::Y * (NASCE_ACIMA_UU * UU));
        for &id in lista {
            let d = &mut self.cubicos[i];
            if d.cubicos.len() < MAXIMO
                && classe(id).is_some()
                && !d.cubicos.iter().any(|c| c.id == id)
            {
                d.cubicos.insert(
                    0,
                    Cubico {
                        id,
                        pos: nasce,
                        serie: 0,
                    },
                );
            }
        }
    }

    pub(crate) fn esquecer_cubicos(&mut self, quem: i32) {
        self.cubicos(&SemCena, quem, &[]);
        self.cubicos.retain(|d| d.quem != quem);
    }

    pub(crate) fn andar_cubicos(&mut self, cena: &dyn Cena, dt: f32) {
        let eu = cena.corpo(self.eu).map(|c| c.pes);
        let mut donos = std::mem::take(&mut self.cubicos);
        for d in &mut donos {
            let Some(c) = cena.corpo(d.quem) else {
                continue;
            };
            d.tempo += dt;
            let andou = d.antes.map_or(0.0, |a| a.distance(c.pes));
            d.antes = Some(c.pes);
            let ritmo = if dt > 0.0 { andou / dt } else { 0.0 };
            let passo = ritmo.max(VELOCIDADE_MINIMA_UU * UU) * dt;
            let n = d.cubicos.len();
            for (i, q) in d.cubicos.iter_mut().enumerate() {
                let a = c.giro + angulo(i, n);
                let balanco = (d.tempo * RITMO_DO_BALANCO + i as f32 * 1.7).sin() * BALANCO;
                let alvo = c.pes
                    + Vec3::new(a.sin(), 0.0, a.cos()) * (1.5 * c.raio)
                    + Vec3::Y * ((2.0 + balanco) * c.altura);
                if q.pos.distance(c.pes) > VOLTA_UU * UU {
                    q.pos = c.pes + Vec3::Y * (NASCE_ACIMA_UU * UU);
                } else {
                    let falta = alvo - q.pos;
                    q.pos = if falta.length() <= passo {
                        alvo
                    } else {
                        q.pos + falta.normalize_or_zero() * passo
                    };
                }
                let longe = eu.is_some_and(|e| e.distance(q.pos) > SOME_UU * UU);
                match self.efeitos.iter_mut().find(|e| e.serie == q.serie) {
                    Some(e) if longe => e.idade = f32::MAX,
                    Some(e) => e.pos = q.pos,
                    None if !longe => {
                        let Some(mut e) =
                            classe(q.id).and_then(|c| self.montar(c, Lugar::Fixo, 1.0))
                        else {
                            continue;
                        };
                        e.pos = q.pos;
                        e.um_tiro = false;
                        e.dono = Some(d.quem);
                        q.serie = self.por(e);
                    }
                    None => {}
                }
            }
        }
        donos.append(&mut self.cubicos);
        self.cubicos = donos;
        // Os que ficaram longe saem de cena.
        self.efeitos.retain(|e| e.idade < f32::MAX);
        self.andar_golpes_do_cubico(cena);
    }
}

struct SemCena;
impl Cena for SemCena {
    fn corpo(&self, _: i32) -> Option<crate::cena::Corpo> {
        None
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::cena::Corpo;

    struct Um;
    impl Cena for Um {
        fn corpo(&self, _: i32) -> Option<Corpo> {
            Some(Corpo {
                pes: Vec3::ZERO,
                giro: 0.0,
                raio: 0.09,
                altura: 0.23,
                morto: false,
                npc: false,
                arma: 0,
                escudo: false,
            })
        }
    }

    #[test]
    fn entram_na_frente_voam_ate_o_lugar_e_saem() {
        let mut m = Motor::default();
        m.eu = 1;
        m.tabelas
            .classes(br#"{"s_u013_a":{"emitters":[]},"s_u013_d":{"emitters":[]}}"#)
            .unwrap();
        m.cubicos(&Um, 1, &[1, 2, 42]);
        assert_eq!(
            m.cubicos[0]
                .cubicos
                .iter()
                .map(|c| c.id)
                .collect::<Vec<_>>(),
            [2, 1]
        );
        for _ in 0..200 {
            m.andar_cubicos(&Um, 0.05);
        }
        let p = m.cubicos[0].cubicos[0].pos;
        assert!((p.x.hypot(p.z) - 0.135).abs() < 1e-3, "{p}");
        assert!((p.y - 0.46).abs() < 0.03);
        m.cubicos(&Um, 1, &[]);
        assert!(m.cubicos[0].cubicos.is_empty() && m.efeitos.is_empty());
    }
}
