//! O que o estado anormal muda no corpo (cliente anterior `abnormalvfx.js`). Atordoado, dormindo, mudo e
//! preso não mudam o corpo: são efeitos, presos nas âncoras (`Criaturas::ancora`).
use contratos::cena::Anormal;

/// `AbnormalEffect.BIGHEAD`, que o contrato ainda não nomeia.
pub const CABECAO: u32 = 0x2000;
/// `material.color = 0x71717a`, em linear.
const PEDRA: [f32; 3] = [0.165, 0.165, 0.195];
const OPACIDADE_INVISIVEL: f32 = 0.25;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Visual {
    pub opacidade: f32,
    pub tinta: [f32; 3],
    /// Paralisado ou de pedra: a animação para.
    pub congelado: bool,
    /// Cabeça em dobro.
    pub cabecao: bool,
    pub sombra: bool,
}

impl Default for Visual {
    fn default() -> Self {
        Self {
            opacidade: 1.0,
            tinta: [1.0; 3],
            congelado: false,
            cabecao: false,
            sombra: true,
        }
    }
}

impl Visual {
    /// Morto não mostra estado nenhum.
    #[must_use]
    pub fn de(anormal: Anormal, morto: bool) -> Self {
        let mut v = Self::default();
        if morto {
            return v;
        }
        if anormal.tem(Anormal::INVISIVEL) {
            v.opacidade = OPACIDADE_INVISIVEL;
            v.sombra = false;
        }
        if anormal.tem(Anormal::PETRIFICADO) {
            v.tinta = PEDRA;
        }
        v.congelado = anormal.congelado();
        v.cabecao = anormal.tem(CABECAO);
        v
    }

    /// Multiplicador da cor na placa: tinta linear e opacidade.
    #[must_use]
    pub fn em_bytes(&self) -> [u8; 4] {
        let b = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
        [
            b(self.tinta[0]),
            b(self.tinta[1]),
            b(self.tinta[2]),
            b(self.opacidade),
        ]
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn invisivel_pedra_e_morto() {
        let v = Visual::de(Anormal(Anormal::INVISIVEL | Anormal::PETRIFICADO), false);
        assert_eq!((v.opacidade, v.sombra, v.congelado), (0.25, false, true));
        assert_eq!(v.em_bytes(), [42, 42, 50, 64]);
        let morto = Visual::de(Anormal(u32::MAX), true);
        assert_eq!(morto, Visual::default());
        let atordoado = Visual::de(Anormal(Anormal::ATORDOADO), false);
        assert_eq!(atordoado, Visual::default());
    }
}
