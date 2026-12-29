//! Projétil: persegue o alvo, com a velocidade crescendo até o teto (`Flight` do cliente anterior).
use crate::particulas::UU;
use glam::{Quat, Vec3};

/// `NSkillProjectile` de quase todas as classes, em UU/s e UU/s².
const VELOCIDADE_PADRAO: f32 = 1000.0;
const ACELERACAO_PADRAO: f32 = 3000.0;

/// Giro da frente do efeito (+X) para a direção dada.
#[must_use]
pub fn mirando(d: Vec3) -> Quat {
    let plano = d.x.hypot(d.z);
    let guinada = if plano > 0.0 { (-d.z).atan2(d.x) } else { 0.0 };
    Quat::from_rotation_y(guinada) * Quat::from_rotation_z(d.y.atan2(plano))
}

#[derive(Debug, Clone, Copy)]
pub struct Voo {
    pub atual: Vec3,
    origem: Vec3,
    destino: Vec3,
    pub alvo: i32,
    pub giro: Quat,
    v: f32,
    a: f32,
    /// `FlyingTime`: chega exatamente nesse tempo, com a mesma curva.
    tempo: f32,
    natural: f32,
    passado: f32,
}

impl Voo {
    #[must_use]
    pub fn novo(
        origem: Vec3,
        alvo: i32,
        destino: Vec3,
        vel: Option<f32>,
        acel: Option<f32>,
        tempo: f32,
    ) -> Self {
        let v = vel.unwrap_or(VELOCIDADE_PADRAO) * UU;
        let a = acel.unwrap_or(ACELERACAO_PADRAO) * UU;
        let d = origem.distance(destino);
        let natural = if a > 0.0 {
            (-v + (v * v + 2.0 * a * d).sqrt()) / a
        } else if v > 0.0 {
            d / v
        } else {
            0.0
        };
        let mut s = Self {
            atual: origem,
            origem,
            destino,
            alvo,
            giro: Quat::IDENTITY,
            v,
            a,
            tempo,
            natural,
            passado: 0.0,
        };
        s.mirar();
        s
    }

    fn mirar(&mut self) {
        let de = if self.tempo > 0.0 {
            self.origem
        } else {
            self.atual
        };
        let d = self.destino - de;
        if d != Vec3::ZERO {
            self.giro = mirando(d);
        }
    }

    /// Avança; verdadeiro ao acertar. `alvo_agora` é o centro do alvo, se ele ainda existe.
    pub fn passo(&mut self, dt: f32, alvo_agora: Option<Vec3>) -> bool {
        if let Some(c) = alvo_agora {
            self.destino = c;
        }
        self.mirar();
        self.passado += dt;
        if self.tempo > 0.0 {
            let s = (self.passado / self.tempo).min(1.0);
            let t = s * self.natural;
            let anda = |x: f32| self.v * x + self.a * x * x / 2.0;
            let tudo = anda(self.natural);
            self.atual = self
                .origem
                .lerp(self.destino, if tudo > 0.0 { anda(t) / tudo } else { s });
            return s >= 1.0;
        }
        self.v = (self.v + self.a * dt).min(self.a.max(self.v));
        let passo = self.v * dt;
        let falta = self.atual.distance(self.destino);
        if falta <= passo || falta < 1e-4 {
            self.atual = self.destino;
            return true;
        }
        self.atual = self.atual.lerp(self.destino, passo / falta);
        false
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn com_tempo_de_voo_chega_na_hora() {
        let mut v = Voo::novo(Vec3::ZERO, 1, Vec3::new(10.0, 0.0, 0.0), None, None, 0.5);
        assert!(!v.passo(0.25, None));
        assert!(
            v.atual.x > 0.0 && v.atual.x < 5.0,
            "acelerando: {}",
            v.atual.x
        );
        assert!(v.passo(0.26, None));
        assert!((v.atual.x - 10.0).abs() < 1e-5);
    }

    #[test]
    fn persegue_o_alvo_que_anda() {
        let mut v = Voo::novo(Vec3::ZERO, 1, Vec3::X, None, None, 0.0);
        for _ in 0..200 {
            if v.passo(0.02, Some(Vec3::new(0.0, 0.0, 3.0))) {
                break;
            }
        }
        assert!(v.atual.distance(Vec3::new(0.0, 0.0, 3.0)) < 1e-4);
    }

    #[test]
    fn a_frente_do_efeito_aponta_para_a_direcao() {
        let d = Vec3::new(1.0, 2.0, -3.0).normalize();
        assert!((mirando(d) * Vec3::X).distance(d) < 1e-5);
    }
}
