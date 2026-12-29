//! Nomes sobre as cabeças (cliente anterior `nameplates.js`): atlas de letras feito na hora e, por nome,
//! título em cima, nome embaixo, contorno escuro.
pub mod atlas;
#[cfg(target_arch = "wasm32")]
pub mod canvas;
pub mod posicao;

pub use crate::entrada::linear_de as linear;

/// Tamanhos em pontos CSS, como no cliente anterior.
pub const NOME_PX: f32 = 13.0;
pub const TITULO_PX: f32 = 12.0;
pub const ENTRELINHA: f32 = 1.15;
/// Folga entre a cabeça e o texto.
pub const SUBIDA_PX: f32 = 7.0;

/// Uma letra desenhada: cobertura (um byte por ponto) e métricas em pontos físicos.
#[derive(Debug, Clone, Default)]
pub struct Glifo {
    pub largura: u32,
    pub altura: u32,
    /// Do ponto de escrita até a borda esquerda.
    pub esquerda: i32,
    /// Da linha de base até a borda de cima (positivo para cima).
    pub topo: i32,
    pub avanco: f32,
    pub cobertura: Vec<u8>,
}

/// Quem desenha as letras: o Canvas do Worker no navegador, uma fonte no teste nativo.
pub trait Rasterizador {
    fn glifo(&mut self, letra: char, tamanho_px: u32) -> Glifo;
    /// `(subida, descida)` da linha, ambas positivas.
    fn linha(&mut self, tamanho_px: u32) -> (f32, f32);
    /// Ajuste entre duas letras (o `font-kerning` que o navegador aplica ao texto).
    fn par(&mut self, _antes: char, _depois: char, _tamanho_px: u32) -> f32 {
        0.0
    }
    /// A fonte já chegou? Antes disso nada se escreve.
    fn pronta(&self) -> bool {
        true
    }
}

/// Um retângulo de letra na placa.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Letra {
    pub retangulo: [f32; 4],
    pub recorte: [f32; 4],
    pub cor: [f32; 4],
    pub contorno: u32,
}

/// Escreve uma linha centrada em `centro_x` com a linha de base em `base_y`:
/// contornos em `fundo`, letras em `frente`.
#[allow(clippy::too_many_arguments)]
pub fn linha_centrada(
    atlas: &mut atlas::Atlas,
    fonte: &mut dyn Rasterizador,
    texto: &str,
    tamanho_px: u32,
    centro_x: f32,
    base_y: f32,
    cor: [f32; 4],
    fundo: &mut Vec<Letra>,
    frente: &mut Vec<Letra>,
) -> (f32, f32) {
    let mut largura = 0.0;
    let mut antes = None;
    for l in texto.chars() {
        if let Some(a) = antes {
            largura += atlas.par(fonte, a, l, tamanho_px);
        }
        largura += atlas.letra(fonte, l, tamanho_px).map_or(0.0, |g| g.avanco);
        antes = Some(l);
    }
    let mut x = (centro_x - largura * 0.5).round();
    let y = base_y.round();
    let mut antes = None;
    for l in texto.chars() {
        if let Some(a) = antes {
            x += atlas.par(fonte, a, l, tamanho_px);
        }
        antes = Some(l);
        let Some(g) = atlas.letra(fonte, l, tamanho_px) else {
            continue;
        };
        if g.recorte[2] > 0.0 {
            let retangulo = [x + g.esquerda, y - g.topo, g.tamanho[0], g.tamanho[1]];
            let letra = |contorno| Letra {
                retangulo,
                recorte: g.recorte,
                cor,
                contorno,
            };
            fundo.push(letra(1));
            frente.push(letra(0));
        }
        x += g.avanco;
    }
    ((centro_x - largura * 0.5).round(), largura)
}

#[cfg(test)]
pub(crate) mod testes {
    use super::*;

    /// Letra quadrada de metade do tamanho, para testes sem fonte.
    pub(crate) struct Blocos;

    impl Rasterizador for Blocos {
        fn glifo(&mut self, letra: char, t: u32) -> Glifo {
            let l = if letra == ' ' { 0 } else { t / 2 };
            Glifo {
                largura: l,
                altura: l,
                esquerda: 0,
                topo: l as i32,
                avanco: t as f32 / 2.0,
                cobertura: vec![255; (l * l) as usize],
            }
        }
        fn linha(&mut self, t: u32) -> (f32, f32) {
            (t as f32 * 0.8, t as f32 * 0.2)
        }
    }

    #[test]
    fn centra_e_separa_contorno_das_letras() {
        let mut a = atlas::Atlas::novo(512, 256);
        let (mut fundo, mut frente) = (Vec::new(), Vec::new());
        linha_centrada(
            &mut a,
            &mut Blocos,
            "ab c",
            12,
            100.0,
            50.0,
            linear([220, 220, 220]),
            &mut fundo,
            &mut frente,
        );
        assert_eq!((fundo.len(), frente.len()), (3, 3));
        assert!(fundo.iter().all(|l| l.contorno == 1));
        let esquerda = frente[0].retangulo[0];
        let direita = frente[2].retangulo[0] + frente[2].retangulo[2];
        assert!(((esquerda + direita) * 0.5 - 100.0).abs() <= 2.0);
    }
}
