//! As misturas do chão: quais camadas cada pedaço realmente usa, e os pesos empacotados de quatro
//! em quatro em páginas RGBA.
use crate::entrada::{Formato, Imagem};

/// Folga em pontos da mistura, para o filtro, os primeiros níveis e a borda macia do piso novo.
const FOLGA: i64 = 6;

/// Canal vermelho do nível 0 de uma mistura.
pub struct Mistura<'a> {
    pub largura: usize,
    pub altura: usize,
    pontos: &'a [u8],
    passo: usize,
}

impl<'a> Mistura<'a> {
    #[must_use]
    pub fn de(i: &'a Imagem) -> Option<Self> {
        let passo = match i.formato {
            Formato::R8 => 1,
            Formato::Rgba8 => 4,
            _ => return None,
        };
        let pontos = i.niveis.first()?;
        let (largura, altura) = (i.largura as usize, i.altura as usize);
        (largura > 0 && pontos.len() >= largura * altura * passo).then_some(Self {
            largura,
            altura,
            pontos,
            passo,
        })
    }

    fn em(&self, x: i64, y: i64) -> u8 {
        let x = x.rem_euclid(self.largura as i64) as usize;
        let y = y.rem_euclid(self.altura as i64) as usize;
        self.pontos[(y * self.largura + x) * self.passo]
    }

    /// Algum peso no retângulo de UV (0..1)?
    #[must_use]
    pub fn usa(&self, u: [f32; 2], v: [f32; 2]) -> bool {
        let faixa = |r: [f32; 2], n: usize| {
            let a = (r[0] * n as f32 - 0.5).floor() as i64 - FOLGA;
            let b = (r[1] * n as f32 - 0.5).ceil() as i64 + FOLGA;
            a..=b
        };
        faixa(v, self.altura).any(|y| faixa(u, self.largura).any(|x| self.em(x, y) > 0))
    }

    /// A mistura já foi pintada com meio-tom (neve sobre rocha), e não só tudo ou nada?
    #[must_use]
    pub fn suave(&self) -> bool {
        let (mut com_peso, mut meio) = (0usize, 0usize);
        for i in 0..self.largura * self.altura {
            let v = self.pontos[i * self.passo];
            com_peso += usize::from(v > 8);
            meio += usize::from((9..247).contains(&v));
        }
        meio * 50 > com_peso
    }

    /// Reamostra para `lado x lado` no canal `canal` de uma página RGBA, com o filtro bilinear do
    /// `drawImage` do cliente anterior (misturas de 512 e de 1024 convivem no mesmo mapa).
    pub fn gravar(&self, pagina: &mut [u8], lado: usize, canal: usize) {
        // Ponto de origem, vizinho e quanto dele entra, por coordenada de destino.
        let eixo = |n: usize| -> Vec<(usize, usize, f32)> {
            (0..lado)
                .map(|d| {
                    let s = ((d as f32 + 0.5) * n as f32 / lado as f32 - 0.5).max(0.0);
                    let a = (s as usize).min(n - 1);
                    (a, (a + 1).min(n - 1), s - a as f32)
                })
                .collect()
        };
        let (xs, ys) = (eixo(self.largura), eixo(self.altura));
        let ponto =
            |x: usize, y: usize| f32::from(self.pontos[(y * self.largura + x) * self.passo]);
        for (y, &(y0, y1, fy)) in ys.iter().enumerate() {
            for (x, &(x0, x1, fx)) in xs.iter().enumerate() {
                let cima = ponto(x0, y0) + (ponto(x1, y0) - ponto(x0, y0)) * fx;
                let baixo = ponto(x0, y1) + (ponto(x1, y1) - ponto(x0, y1)) * fx;
                pagina[(y * lado + x) * 4 + canal] = (cima + (baixo - cima) * fy).round() as u8;
            }
        }
    }
}

/// Camadas (1..) que um pedaço usa; a 0 vale sempre.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Conjunto(pub Vec<u8>);

pub const MAXIMO_DE_CAMADAS: usize = 12;

impl Conjunto {
    /// Páginas de pesos que precisam ser lidas.
    #[must_use]
    pub fn paginas(&self) -> Vec<u8> {
        let mut p: Vec<u8> = self.0.iter().map(|c| (c - 1) / 4).collect();
        p.dedup();
        p.truncate(4);
        p
    }

    /// Como vai no uniforme: 12 camadas de um byte e até 4 páginas.
    #[must_use]
    pub fn empacotar(&self) -> [u32; 4] {
        let mut saida = [0u32; 4];
        for (i, c) in self.0.iter().take(MAXIMO_DE_CAMADAS).enumerate() {
            saida[i / 4] |= u32::from(*c) << (8 * (i % 4));
        }
        for (i, p) in self.paginas().iter().enumerate() {
            saida[3] |= u32::from(*p) << (8 * i);
        }
        saida
    }

    /// Leituras de textura por ponto.
    #[must_use]
    pub fn amostras(&self) -> usize {
        1 + self.0.len() + self.paginas().len()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    fn imagem(pontos: Vec<u8>, lado: u32) -> Imagem {
        Imagem {
            formato: Formato::R8,
            srgb: false,
            largura: lado,
            altura: lado,
            niveis: vec![pontos.into()],
        }
    }

    #[test]
    fn so_o_pedaco_com_peso() {
        let mut p = vec![0u8; 64 * 64];
        p[10 * 64 + 10] = 1;
        let i = imagem(p, 64);
        let m = Mistura::de(&i).unwrap();
        assert!(m.usa([0.0, 0.25], [0.0, 0.25]));
        assert!(!m.usa([0.5, 0.75], [0.5, 0.75]));
    }

    #[test]
    fn so_a_mistura_com_meio_tom_e_suave() {
        let dura = imagem([0, 255, 255, 0].repeat(16), 8);
        let macia = imagem([0, 60, 180, 255].repeat(16), 8);
        assert!(!Mistura::de(&dura).unwrap().suave());
        assert!(Mistura::de(&macia).unwrap().suave());
    }

    #[test]
    fn mistura_menor_e_ampliada_com_filtro() {
        let i = imagem(vec![0, 100, 0, 100], 2);
        let mut p = vec![0u8; 4 * 4 * 4];
        Mistura::de(&i).unwrap().gravar(&mut p, 4, 1);
        assert_eq!([p[1], p[5], p[9], p[13]], [0, 25, 75, 100]);
    }

    #[test]
    fn paginas_e_amostras() {
        let c = Conjunto(vec![1, 4, 6]);
        assert_eq!(c.paginas(), [0, 1]);
        assert_eq!(c.empacotar(), [0x0006_0401, 0, 0, 0x0100]);
        assert_eq!(c.amostras(), 6);
        assert_eq!(Conjunto::default().amostras(), 1);
    }
}
