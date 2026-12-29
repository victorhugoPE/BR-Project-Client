//! O que a página mandou e o laço de desenho ainda precisa obedecer.
use contratos::pagina::ParaMotor;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Estado {
    pub largura: u32,
    pub altura: u32,
    pub visivel: bool,
    /// Pixels do quadro por ponto da página; `None` até a página dizer.
    pub dpr: Option<f32>,
}

impl Estado {
    #[must_use]
    pub const fn novo(largura: u32, altura: u32) -> Self {
        Self {
            largura,
            altura,
            visivel: true,
            dpr: None,
        }
    }

    pub fn aplicar(&mut self, recado: &ParaMotor) {
        match *recado {
            ParaMotor::Densidade { dpr } if dpr.is_finite() && dpr > 0.0 => self.dpr = Some(dpr),
            ParaMotor::Tamanho { largura, altura } => {
                self.largura = largura.max(1);
                self.altura = altura.max(1);
            }
            ParaMotor::Visivel { visivel } => self.visivel = visivel,
            _ => {}
        }
    }
}

/// Quantas vezes remontar tudo depois de perder a placa antes de desistir.
pub const REMONTAGENS: u32 = 5;

/// Espera antes da `vez` de remontar (a partir de 1): logo depois da perda pode não haver
/// adaptador. `None`: desista.
#[must_use]
pub fn espera_para_remontar(vez: u32) -> Option<u32> {
    (1..=REMONTAGENS)
        .contains(&vez)
        .then(|| 250u32 << (vez - 1))
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn remonta_com_espera_crescente_e_depois_desiste() {
        let esperas: Vec<Option<u32>> = (1..=REMONTAGENS + 1).map(espera_para_remontar).collect();
        assert_eq!(
            esperas,
            [
                Some(250),
                Some(500),
                Some(1000),
                Some(2000),
                Some(4000),
                None
            ]
        );
    }

    #[test]
    fn obedece_a_pagina() {
        let mut e = Estado::novo(10, 10);
        e.aplicar(&ParaMotor::Tamanho {
            largura: 915,
            altura: 0,
        });
        e.aplicar(&ParaMotor::Visivel { visivel: false });
        e.aplicar(&ParaMotor::Densidade { dpr: 1.0 });
        e.aplicar(&ParaMotor::Densidade { dpr: 0.0 });
        assert_eq!(
            e,
            Estado {
                largura: 915,
                altura: 1,
                visivel: false,
                dpr: Some(1.0)
            }
        );
    }
}
