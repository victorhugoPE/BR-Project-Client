//! Ritmo de um golpe para o contato do clipe cair no `hitDelay` do servidor
//! (cliente anterior `planAttackSwing`, `character.js`).

/// `AttackShot` mediano dos NPCs (os clipes deles não trazem a marca).
pub const CONTATO_DO_NPC: f32 = 0.473;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TipoDeAtaque {
    Comum,
    Duplo,
    Arco,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Cauda {
    pub a_partir_de_ms: f32,
    pub ritmo: f32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PlanoDeGolpe {
    pub ritmo: f32,
    pub contato_ms: Option<f32>,
    pub fim_ms: f32,
    pub cauda: Option<Cauda>,
}

impl PlanoDeGolpe {
    /// Segundos do clipe após `t` segundos de golpe.
    #[must_use]
    pub fn tempo_do_clipe(&self, t: f32) -> f32 {
        match self.cauda {
            Some(c) if t * 1000.0 > c.a_partir_de_ms => {
                let a = c.a_partir_de_ms / 1000.0;
                a * self.ritmo + (t - a) * c.ritmo
            }
            _ => t * self.ritmo,
        }
    }
}

/// `contato` é a fração do clipe onde o golpe acerta.
#[must_use]
pub fn plano(
    clipe_s: f32,
    contato: Option<f32>,
    ritmo_reserva: f32,
    hit_delay_ms: Option<f32>,
    tipo: TipoDeAtaque,
) -> PlanoDeGolpe {
    let base = if ritmo_reserva.is_finite() && ritmo_reserva > 0.0 {
        ritmo_reserva
    } else {
        1.0
    };
    let atraso = hit_delay_ms.filter(|&d| d > 0.0 && clipe_s > 0.0 && tipo != TipoDeAtaque::Arco);
    let Some(atraso) = atraso else {
        return PlanoDeGolpe {
            ritmo: base,
            contato_ms: None,
            fim_ms: clipe_s.max(0.0) / base * 1000.0,
            cauda: None,
        };
    };
    let u = contato
        .filter(|&u| u > 0.0 && u < 1.0)
        .unwrap_or(CONTATO_DO_NPC);
    let ritmo = u * clipe_s * 1000.0 / atraso;
    // `CreatureAttack`: a dupla bate em T/4 e fica livre em 3/4 T.
    let ciclo = atraso
        * if tipo == TipoDeAtaque::Duplo {
            3.0
        } else {
            2.0
        };
    let fim = atraso / u;
    let cauda = (fim > ciclo).then(|| Cauda {
        a_partir_de_ms: atraso,
        ritmo: (1.0 - u) * clipe_s * 1000.0 / (ciclo - atraso),
    });
    PlanoDeGolpe {
        ritmo,
        contato_ms: Some(atraso),
        fim_ms: if cauda.is_some() { ciclo } else { fim },
        cauda,
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn contato_no_hit_delay() {
        let p = plano(1.5, Some(0.6), 1.0, Some(600.0), TipoDeAtaque::Comum);
        assert!((p.tempo_do_clipe(0.6) - 0.6 * 1.5).abs() < 1e-5);
        assert!(p.cauda.is_none());
        assert!((p.fim_ms - 1000.0).abs() < 1e-2);
    }

    #[test]
    fn cauda_termina_no_ciclo() {
        let p = plano(2.0, Some(0.3), 1.0, Some(500.0), TipoDeAtaque::Comum);
        let c = p.cauda.unwrap();
        assert!((p.fim_ms - 1000.0).abs() < 1e-3);
        assert!((p.tempo_do_clipe(1.0) - 2.0).abs() < 1e-5);
        assert_eq!(c.a_partir_de_ms, 500.0);
    }

    #[test]
    fn arco_usa_o_ritmo_do_servidor() {
        let p = plano(1.5, None, 1.2, Some(600.0), TipoDeAtaque::Arco);
        assert_eq!(p.ritmo, 1.2);
        assert!((p.fim_ms - 1250.0).abs() < 1e-2);
    }
}
