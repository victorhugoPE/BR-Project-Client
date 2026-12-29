//! Onde o nome fica na tela de um quadro para o outro (`writePlate`/`placePlate` do cliente anterior, dono,
//! 21/12): em movimento anda em passos de 1/4 de ponto CSS, o conjunto inteiro de uma vez;
//! parado por [`QUADROS_PARADO`] encaixa no ponto físico; oscilação menor que um passo não mexe.

const PASSO: f32 = 0.25;
const QUADROS_PARADO: u8 = 8;

/// `Math.round` do navegador (meio sobe, também nos negativos).
fn arredondar(v: f32) -> f32 {
    (v + 0.5).floor()
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Posicao {
    /// Último passo aceito.
    passo: Option<(f32, f32)>,
    escrita: (f32, f32),
    parado: u8,
}

impl Posicao {
    /// Recebe o ponto projetado, em pontos CSS, e devolve onde desenhar.
    pub fn mover(&mut self, x: f32, y: f32, dpr: f32) -> (f32, f32) {
        match self.passo {
            Some((px, py)) if (x - px).abs() < PASSO && (y - py).abs() < PASSO => {
                if self.parado < QUADROS_PARADO {
                    self.parado += 1;
                    if self.parado == QUADROS_PARADO {
                        self.escrita = (arredondar(px * dpr) / dpr, arredondar(py * dpr) / dpr);
                    }
                }
            }
            _ => {
                let p = (arredondar(x / PASSO) * PASSO, arredondar(y / PASSO) * PASSO);
                self.passo = Some(p);
                self.escrita = p;
                self.parado = 0;
            }
        }
        self.escrita
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    /// A mesma série passada pelo `placePlate` do cliente anterior no Node, com dpr 2.
    #[test]
    fn serie_igual_a_do_referencia() {
        let mut entrada = vec![(100.1, 50.9), (100.2, 50.9), (100.4, 51.0), (101.13, 51.0)];
        entrada.extend([(101.2, 51.05); 10]);
        entrada.extend([(101.6, 51.05), (-3.125, -0.375)]);
        let mut saida = vec![(100.0, 51.0); 2];
        saida.push((100.5, 51.0));
        saida.extend([(101.25, 51.0); 8]);
        saida.extend([(101.5, 51.0); 4]);
        saida.push((-3.0, -0.25));
        let mut p = Posicao::default();
        let obtida: Vec<(f32, f32)> = entrada.iter().map(|&(x, y)| p.mover(x, y, 2.0)).collect();
        assert_eq!(obtida, saida);
    }
}
