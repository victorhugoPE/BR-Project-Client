//! Altura do nome sobre os pés (cliente anterior `nameplate-anchor.js`).

const UU_PARA_M: f32 = 0.01;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Pose {
    #[default]
    EmPe,
    Sentado,
    Morto,
}

/// Ajustes da classe do NPC (`gamedata/nameplate.json`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AjusteDoNome {
    pub deslocamento: f32,
    pub deslocamento_morto: f32,
    pub escala_da_malha: f32,
}

impl Default for AjusteDoNome {
    fn default() -> Self {
        Self {
            deslocamento: 0.0,
            deslocamento_morto: 0.0,
            escala_da_malha: 1.0,
        }
    }
}

/// Quanto o nome sobe montado, pela pose do cavaleiro: 8 UU no strider, 28 na wyvern.
#[must_use]
pub fn subida_na_montaria(clipe_do_cavaleiro: &str) -> f32 {
    let uu = if clipe_do_cavaleiro.eq_ignore_ascii_case("riderStrider") {
        8.0
    } else if clipe_do_cavaleiro.eq_ignore_ascii_case("riderWyvern") {
        28.0
    } else {
        0.0
    };
    uu * UU_PARA_M
}

/// `altura_de_colisao` em unidades L2; sem ela vale `reserva` (metros).
#[must_use]
pub fn altura(
    altura_de_colisao: Option<f32>,
    reserva: f32,
    ajuste: AjusteDoNome,
    pose: Pose,
) -> f32 {
    let Some(ch) = altura_de_colisao.filter(|h| h.is_finite() && *h > 0.0) else {
        return reserva;
    };
    let inteira = 2.0 * ch;
    let mut uu = inteira * ajuste.escala_da_malha;
    match pose {
        Pose::Morto => uu += ajuste.deslocamento_morto - inteira * 0.65,
        Pose::Sentado => uu -= inteira * 0.6,
        Pose::EmPe => {}
    }
    (uu + ajuste.deslocamento) * UU_PARA_M
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn regra_do_cliente() {
        let a = AjusteDoNome::default();
        assert!((altura(Some(23.0), 1.0, a, Pose::EmPe) - 0.46).abs() < 1e-6);
        assert!((altura(Some(20.0), 1.0, a, Pose::Sentado) - 0.16).abs() < 1e-6);
        assert!((altura(Some(20.0), 1.0, a, Pose::Morto) - 0.14).abs() < 1e-6);
        assert_eq!(altura(None, 1.7, a, Pose::EmPe), 1.7);
        assert!((subida_na_montaria("riderStrider") - 0.08).abs() < 1e-6);
        assert!((subida_na_montaria("riderWyvern") - 0.28).abs() < 1e-6);
        assert_eq!(subida_na_montaria("sit"), 0.0);
    }
}
