//! Cúbicos (`cubics.js`): até 4 orbes que seguem o dono. Aqui só onde cada um está; o desenho
//! é o efeito `LineageEffect` de cada id (pacote de efeitos).
use glam::Vec3;
use std::f32::consts::TAU;

pub const MAXIMO: usize = 4;
const UU: f32 = 0.01;
const NASCE_ACIMA_UU: f32 = 100.0;
const VELOCIDADE_MINIMA_UU: f32 = 100.0;
const SALTO_UU: f32 = 512.0;
const MEIO_UU: f32 = 512.0;
const APAGA_UU: f32 = 1024.0;
const BALANCO: f32 = 0.08;
const BALANCO_RAD_S: f32 = 2.2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Detalhe {
    Inteiro,
    Meio,
    Apagado,
}

/// Onde desenhar um cúbico neste quadro.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Cubico {
    pub dono: i32,
    /// Id do cúbico (1 a 9); a classe é `arquivos::extras::efeito_do_cubico`.
    pub id: i32,
    pub pos: Vec3,
    pub detalhe: Detalhe,
}

#[derive(Debug, Clone, Copy)]
pub struct Dono {
    pub pes: Vec3,
    pub giro: f32,
    pub raio_uu: f32,
    pub altura_uu: f32,
    /// Metros por segundo.
    pub velocidade: f32,
}

#[derive(Debug, Clone, Default)]
pub struct Cubicos {
    /// `(id, posição)`; `None` é recém-criado.
    vivos: Vec<(i32, Option<Vec3>)>,
    tempo: f32,
}

impl Cubicos {
    /// `CheckCubicStatus`: some quem não veio, o novo entra na frente.
    pub fn definir(&mut self, ids: &[i32]) {
        self.vivos.retain(|(id, _)| ids.contains(id));
        for &id in ids {
            let valido = (1..=9).contains(&id) && !self.vivos.iter().any(|v| v.0 == id);
            if valido && self.vivos.len() < MAXIMO {
                self.vivos.insert(0, (id, None));
            }
        }
    }

    #[must_use]
    pub fn vazio(&self) -> bool {
        self.vivos.is_empty()
    }

    pub fn avancar(&mut self, dono: &Dono, dt: f32) {
        self.tempo += dt;
        let quantos = self.vivos.len();
        let passo = (VELOCIDADE_MINIMA_UU * UU).max(dono.velocidade) * dt;
        let nascimento = dono.pes + Vec3::Y * NASCE_ACIMA_UU * UU;
        for (i, (_, pos)) in self.vivos.iter_mut().enumerate() {
            let alvo = destino(dono, i, quantos, self.tempo);
            let atual = pos.unwrap_or(nascimento);
            *pos = Some(if atual.distance(dono.pes) > SALTO_UU * UU {
                nascimento
            } else if atual.distance(alvo) <= passo.max(1e-6) {
                alvo
            } else {
                atual + (alvo - atual).normalize_or_zero() * passo
            });
        }
    }

    pub fn onde(&self, dono: i32, quem_ve: Vec3) -> impl Iterator<Item = Cubico> {
        self.vivos.iter().filter_map(move |&(id, pos)| {
            let pos = pos?;
            let d = pos.distance(quem_ve) / UU;
            let detalhe = if d > APAGA_UU {
                Detalhe::Apagado
            } else if d > MEIO_UU {
                Detalhe::Meio
            } else {
                Detalhe::Inteiro
            };
            Some(Cubico {
                dono,
                id,
                pos,
                detalhe,
            })
        })
    }
}

/// `GetVelocity`: o ponto no anel em volta do dono.
fn destino(dono: &Dono, i: usize, quantos: usize, t: f32) -> Vec3 {
    let unidades = match (quantos, i) {
        (2, 0) | (3, 0) => 0x6000,
        (2, _) => 0xA000,
        (3, 1) => 0x8000,
        (3, _) => 0xA000,
        (4, i) => 0x6000 + i as u32 * 0x2000,
        _ => 0x6000,
    };
    let a = dono.giro + unidades as f32 / 65536.0 * TAU;
    let anel = 1.5 * dono.raio_uu * UU;
    let balanco = (t * BALANCO_RAD_S + i as f32 * 1.7).sin() * BALANCO * dono.altura_uu * UU;
    dono.pes
        + Vec3::new(
            a.sin() * anel,
            2.0 * dono.altura_uu * UU + balanco,
            a.cos() * anel,
        )
}

#[cfg(test)]
mod testes {
    use super::*;

    /// Valores de `cubicTarget` do cliente anterior (dono em (1, 2, 3), giro 0,7, t = 1,25).
    #[test]
    fn anel_igual_ao_do_referencia() {
        let dono = Dono {
            pes: Vec3::new(1.0, 2.0, 3.0),
            giro: 0.7,
            raio_uu: 9.0,
            altura_uu: 23.0,
            velocidade: 0.0,
        };
        for (i, quantos, x, y, z) in [
            (0, 1, 1.011_51, 2.467_02, 2.865_49),
            (1, 2, 0.865_49, 2.442_23, 2.988_49),
            (1, 3, 0.913_03, 2.442_23, 2.896_75),
            (2, 3, 0.865_49, 2.457_56, 2.988_49),
            (3, 4, 0.896_75, 2.478_40, 3.086_97),
        ] {
            let p = destino(&dono, i, quantos, 1.25);
            assert!(
                p.abs_diff_eq(Vec3::new(x, y, z), 2e-5),
                "{i}/{quantos}: {p}"
            );
        }
    }

    #[test]
    fn no_maximo_quatro_o_novo_na_frente_e_voam_ate_o_anel() {
        let mut c = Cubicos::default();
        c.definir(&[1, 2, 2, 42]);
        c.definir(&[2, 3, 4, 5, 6]);
        let ids: Vec<i32> = c.vivos.iter().map(|v| v.0).collect();
        assert_eq!(ids, [5, 4, 3, 2]);
        c.definir(&[2]);
        let dono = Dono {
            pes: Vec3::ZERO,
            giro: 0.0,
            raio_uu: 9.0,
            altura_uu: 23.0,
            velocidade: 0.0,
        };
        c.avancar(&dono, 10.0);
        let v: Vec<Cubico> = c.onde(7, Vec3::ZERO).collect();
        assert_eq!((v.len(), v[0].id, v[0].detalhe), (1, 2, Detalhe::Inteiro));
        // 0x6000 = 135 graus, a 1,5 raios.
        assert!((v[0].pos.x - 0.135 * std::f32::consts::FRAC_1_SQRT_2).abs() < 1e-4);
        assert!((v[0].pos.y - 0.46).abs() < 0.02);
    }
}
