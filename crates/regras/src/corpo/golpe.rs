//! Ritmo do golpe (cliente anterior `planAttackSwing`): o contato da animação cai no `hitDelay` do servidor.

/// Instante do contato nos clipes de NPC, como fração do clipe.
const CONTATO_NPC: f64 = 0.473;

/// O golpe em curso, para quem escolhe o clipe recalcular o ritmo com a duração dele.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Golpe {
    pub hit_delay_ms: Option<f64>,
    pub arco: bool,
    pub duplo: bool,
    pub ritmo_base: f64,
    pub critico: bool,
    pub errou: bool,
    pub soulshot: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PlanoDeGolpe {
    pub ritmo: f64,
    pub fim_ms: f64,
    /// Depois deste instante, este outro ritmo (contato tardio que estouraria o ciclo).
    pub cauda: Option<(f64, f64)>,
}

/// `clipe_s` é a duração do clipe; `contato` a fração do golpe nele, se o clipe diz.
#[must_use]
pub fn planejar_golpe(clipe_s: f64, contato: Option<f64>, g: &Golpe) -> PlanoDeGolpe {
    let base = if g.ritmo_base > 0.0 {
        g.ritmo_base
    } else {
        1.0
    };
    let comum = PlanoDeGolpe {
        ritmo: base,
        fim_ms: clipe_s / base * 1000.0,
        cauda: None,
    };
    let Some(atraso) = g.hit_delay_ms.filter(|d| *d > 0.0) else {
        return comum;
    };
    if clipe_s <= 0.0 || g.arco {
        return comum;
    }
    let u = contato
        .filter(|u| *u > 0.0 && *u < 1.0)
        .unwrap_or(CONTATO_NPC);
    let ritmo = u * clipe_s * 1000.0 / atraso;
    let ciclo = atraso * if g.duplo { 4.0 } else { 2.0 };
    let fim = atraso / u;
    if fim <= ciclo {
        return PlanoDeGolpe {
            ritmo,
            fim_ms: fim,
            cauda: None,
        };
    }
    let resto = (1.0 - u) * clipe_s * 1000.0 / (ciclo - atraso);
    PlanoDeGolpe {
        ritmo,
        fim_ms: ciclo,
        cauda: Some((atraso, resto)),
    }
}

/// Duração do gesto quando ainda não se sabe o clipe, em segundos.
pub(crate) fn duracao_sem_clipe(g: &Golpe, p_atk_spd: f64) -> f64 {
    let ms = match g.hit_delay_ms.filter(|d| *d > 0.0) {
        Some(d) if !g.arco => (d / CONTATO_NPC).min(d * if g.duplo { 4.0 } else { 2.0 }),
        _ if p_atk_spd > 0.0 => (500_000.0 / p_atk_spd).max(100.0),
        _ => 1000.0,
    };
    ms / 1000.0
}

#[cfg(test)]
mod testes {
    use super::*;

    fn g(atraso: f64, duplo: bool) -> Golpe {
        Golpe {
            hit_delay_ms: Some(atraso),
            arco: false,
            duplo,
            ritmo_base: 1.5,
            critico: false,
            errou: false,
            soulshot: false,
        }
    }

    #[test]
    fn contato_no_atraso_do_servidor() {
        let p = planejar_golpe(1.5, Some(0.5), &g(600.0, false));
        assert!((p.ritmo - 1.25).abs() < 1e-9 && (p.fim_ms - 1200.0).abs() < 1e-9);
    }

    #[test]
    fn contato_tardio_apressa_a_cauda() {
        let p = planejar_golpe(1.0, Some(0.3), &g(300.0, false));
        assert!((p.fim_ms - 600.0).abs() < 1e-9);
        assert!((p.cauda.map_or(0.0, |c| c.1) - 700.0 / 300.0).abs() < 1e-9);
    }

    #[test]
    fn sem_atraso_vale_o_ritmo_do_servidor() {
        let mut s = g(0.0, false);
        s.hit_delay_ms = None;
        assert!((planejar_golpe(1.5, None, &s).ritmo - 1.5).abs() < 1e-9);
    }
}
