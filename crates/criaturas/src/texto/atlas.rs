//! Atlas de letras em prateleiras: canal vermelho é a letra, verde é o contorno escuro.
use super::{Glifo, Rasterizador};
use std::collections::HashMap;

/// Raio do borrão, em pontos físicos por ponto de fonte 13 (o `0 0 3px` do CSS).
const BORRAO_PX: f32 = 3.0;
/// Suavização a mais no filtro da letra, em pontos da tela.
const MACIEZ_PX: f32 = 0.3;
/// Reforço da letra em telas de 1 ponto físico por ponto CSS; em 2 não há nenhum.
const REFORCO: f32 = 0.8;

/// Quantas vezes maior que na tela a letra fica no atlas. O nome anda em passos de 1/4 de ponto:
/// com a letra no tamanho exato ela borrava e voltava a cada passo (dono, 25/12). Maior e já
/// filtrada, sai com a mesma nitidez em qualquer posição.
fn finura(dpr: f32) -> u32 {
    ((4.0 / dpr.max(0.5)).round() as u32).clamp(2, 4)
}

/// Quanto reforçar a letra depois do filtro. A cena no computador vai a 1,25 ponto físico por ponto
/// CSS, e no celular a 1,4: ali o traço (pouco mais de 1 ponto) nunca enchia um ponto inteiro e o
/// nome saía cinza, enquanto no cliente anterior é texto da página, na resolução cheia da tela.
fn reforco(dpr: f32) -> f32 {
    1.0 + REFORCO * (2.0 - dpr).clamp(0.0, 1.0)
}

/// Um ponto da tela de largura mais [`MACIEZ_PX`], no espaço ampliado `f` vezes.
fn filtro(f: u32) -> Vec<f32> {
    let raio = (f as f32 * 1.5).ceil() as i32;
    let degrau = |x: f32| 1.0 / (1.0 + (-1.702 * x / MACIEZ_PX).exp());
    let pesos: Vec<f32> = (-raio..=raio)
        .map(|d| d as f32 / f as f32)
        .map(|d| degrau(d + 0.5) - degrau(d - 0.5))
        .collect();
    let soma: f32 = pesos.iter().sum();
    pesos.into_iter().map(|p| p / soma).collect()
}

/// Passa o filtro nas linhas e depois nas colunas; `reforco` satura no cheio.
fn filtrar(v: &[u8], l: usize, a: usize, pesos: &[f32], reforco: f32) -> Vec<u8> {
    let raio = pesos.len() / 2;
    let passar = |v: &[f32], passo: usize, i: usize, n: usize, onde: usize| -> f32 {
        pesos
            .iter()
            .enumerate()
            .filter_map(|(k, p)| {
                let j = (i + k).checked_sub(raio).filter(|j| *j < n)?;
                Some(v[onde + j * passo - i * passo] * p)
            })
            .sum()
    };
    let v: Vec<f32> = v.iter().map(|b| f32::from(*b)).collect();
    let linhas: Vec<f32> = (0..l * a).map(|o| passar(&v, 1, o % l, l, o)).collect();
    (0..l * a)
        .map(|o| (passar(&linhas, l, o / l, a, o) * reforco).round() as u8)
        .collect()
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct LetraNoAtlas {
    /// `[x, y, largura, altura]` no atlas, já com a margem do contorno.
    pub recorte: [f32; 4],
    /// Largura e altura na tela; `esquerda`, `topo` e `avanco` também são da tela.
    pub tamanho: [f32; 2],
    pub esquerda: f32,
    pub topo: f32,
    pub avanco: f32,
}

pub struct Atlas {
    pub largura: u32,
    pub altura: u32,
    /// Dois bytes por ponto.
    pub pontos: Vec<u8>,
    /// Linhas tocadas desde o último envio à placa.
    pub sujo: Option<(u32, u32)>,
    letras: HashMap<(char, u32), LetraNoAtlas>,
    pares: HashMap<(char, char, u32), f32>,
    /// Pontos físicos por ponto CSS, para o contorno.
    pub dpr: f32,
    x: u32,
    y: u32,
    prateleira: u32,
    cheio: bool,
}

/// Contorno como o `text-shadow`: deslocado 1 px nos quatro lados (opaco) mais um borrão.
fn contorno(g: &Glifo, margem: u32, dpr: f32) -> (u32, u32, Vec<u8>) {
    let (l, a) = (g.largura + 2 * margem, g.altura + 2 * margem);
    let em = |x: i32, y: i32| -> f32 {
        let (x, y) = (x - margem as i32, y - margem as i32);
        if x < 0 || y < 0 || x >= g.largura as i32 || y >= g.altura as i32 {
            return 0.0;
        }
        f32::from(g.cobertura[(y as u32 * g.largura + x as u32) as usize]) / 255.0
    };
    let um = dpr.round().max(1.0) as i32;
    let raio = (BORRAO_PX * dpr).round().max(1.0) as i32;
    let sigma = BORRAO_PX * dpr * 0.5;
    let pesos: Vec<f32> = (-raio..=raio)
        .map(|d| (-((d * d) as f32) / (2.0 * sigma * sigma)).exp())
        .collect();
    let soma: f32 = pesos.iter().sum();
    let mut horizontal = vec![0.0_f32; (l * a) as usize];
    for y in 0..a as i32 {
        for x in 0..l as i32 {
            horizontal[(y as u32 * l + x as u32) as usize] = pesos
                .iter()
                .zip(-raio..=raio)
                .map(|(p, d)| em(x + d, y) * p)
                .sum::<f32>()
                / soma;
        }
    }
    let mut saida = vec![0; (l * a) as usize];
    for y in 0..a as i32 {
        for x in 0..l as i32 {
            let borrado: f32 = pesos
                .iter()
                .zip(-raio..=raio)
                .map(|(p, d)| {
                    let yy = y + d;
                    if yy < 0 || yy >= a as i32 {
                        0.0
                    } else {
                        horizontal[(yy as u32 * l + x as u32) as usize] * p
                    }
                })
                .sum::<f32>()
                / soma;
            // Camadas empilhadas, como as várias sombras do CSS.
            let mut livre = 1.0 - (borrado * 0.85).min(1.0);
            for (dx, dy) in [(um, 0), (-um, 0), (0, um), (0, -um)] {
                livre *= 1.0 - em(x - dx, y - dy);
            }
            saida[(y as u32 * l + x as u32) as usize] = ((1.0 - livre) * 255.0).round() as u8;
        }
    }
    (l, a, saida)
}

impl Atlas {
    #[must_use]
    pub fn novo(largura: u32, altura: u32) -> Self {
        Self {
            largura,
            altura,
            pontos: vec![0; (largura * altura * 2) as usize],
            sujo: Some((0, altura)),
            letras: HashMap::new(),
            pares: HashMap::new(),
            dpr: 1.0,
            x: 0,
            y: 0,
            prateleira: 0,
            cheio: false,
        }
    }

    /// Esvazia quando não coube alguma letra (troca de tela ou alfabeto grande).
    pub fn recomecar_se_cheio(&mut self) {
        if self.cheio {
            self.limpar();
        }
    }

    pub fn limpar(&mut self) {
        self.letras.clear();
        self.pares.clear();
        self.pontos.fill(0);
        (self.x, self.y, self.prateleira, self.cheio) = (0, 0, 0, false);
        self.sujo = Some((0, self.altura));
    }

    pub fn par(
        &mut self,
        fonte: &mut dyn Rasterizador,
        antes: char,
        depois: char,
        tamanho_px: u32,
    ) -> f32 {
        *self
            .pares
            .entry((antes, depois, tamanho_px))
            .or_insert_with(|| fonte.par(antes, depois, tamanho_px))
    }

    /// `None` se não couber neste quadro.
    pub fn letra(
        &mut self,
        fonte: &mut dyn Rasterizador,
        letra: char,
        tamanho_px: u32,
    ) -> Option<LetraNoAtlas> {
        if let Some(&g) = self.letras.get(&(letra, tamanho_px)) {
            return Some(g);
        }
        let vezes = finura(self.dpr);
        let na_tela = 1.0 / vezes as f32;
        let g = fonte.glifo(letra, tamanho_px * vezes);
        let mut pronta = LetraNoAtlas {
            avanco: g.avanco * na_tela,
            ..LetraNoAtlas::default()
        };
        if g.largura > 0 && g.altura > 0 {
            let dpr = self.dpr * vezes as f32;
            let margem = (BORRAO_PX * dpr).round().max(2.0) as u32;
            let (l, a, sombra) = contorno(&g, margem, dpr);
            let mut cheia = vec![0; (l * a) as usize];
            for (j, linha) in g.cobertura.chunks_exact(g.largura as usize).enumerate() {
                let de = ((margem + j as u32) * l + margem) as usize;
                cheia[de..de + linha.len()].copy_from_slice(linha);
            }
            let pesos = filtro(vezes);
            let forte = reforco(self.dpr);
            let cheia = filtrar(&cheia, l as usize, a as usize, &pesos, forte);
            let sombra = filtrar(&sombra, l as usize, a as usize, &pesos, forte);
            let (x, y) = self.vaga(l, a)?;
            for j in 0..a {
                for i in 0..l {
                    let p = (((y + j) * self.largura + x + i) * 2) as usize;
                    let de = (j * l + i) as usize;
                    self.pontos[p] = cheia[de];
                    self.pontos[p + 1] = sombra[de];
                }
            }
            let (de, ate) = self.sujo.unwrap_or((y, y + a));
            self.sujo = Some((de.min(y), ate.max(y + a)));
            pronta.recorte = [x as f32, y as f32, l as f32, a as f32];
            pronta.tamanho = [l as f32 * na_tela, a as f32 * na_tela];
            pronta.esquerda = (g.esquerda - margem as i32) as f32 * na_tela;
            pronta.topo = (g.topo + margem as i32) as f32 * na_tela;
        }
        self.letras.insert((letra, tamanho_px), pronta);
        Some(pronta)
    }

    fn vaga(&mut self, l: u32, a: u32) -> Option<(u32, u32)> {
        if self.x + l + 1 > self.largura {
            self.x = 0;
            self.y += self.prateleira + 1;
            self.prateleira = 0;
        }
        if l > self.largura || self.y + a > self.altura {
            self.cheio = true;
            return None;
        }
        let vaga = (self.x, self.y);
        self.x += l + 1;
        self.prateleira = self.prateleira.max(a);
        Some(vaga)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::super::testes::Blocos;
    use super::*;

    #[test]
    fn contorno_cerca_a_letra_e_o_atlas_recomeca() {
        let mut a = Atlas::novo(256, 128);
        let g = a.letra(&mut Blocos, 'a', 12).unwrap();
        let [x, y, l, _] = g.recorte.map(|v| v as u32);
        let em = |i: u32, j: u32| {
            let p = (((y + j) * 256 + x + i) * 2) as usize;
            (a.pontos[p], a.pontos[p + 1])
        };
        // Bloco de 6 pontos na tela, 24 no atlas.
        let margem = (l - 24) / 2;
        assert_eq!(g.tamanho[0], l as f32 / 4.0);
        assert_eq!(em(margem + 12, margem + 12), (255, 255));
        assert_eq!(em(margem - 8, margem + 12).0, 0);
        assert!(em(margem - 2, margem + 12).1 > 230, "contorno de 1 ponto");
        for c in 'b'..='z' {
            a.letra(&mut Blocos, c, 12);
        }
        assert!(a.letra(&mut Blocos, 'z', 12).is_none());
        a.recomecar_se_cheio();
        assert!(a.letra(&mut Blocos, 'z', 12).is_some());
    }

    /// Haste de 1 ponto da tela, como o "l" e o "i".
    struct Haste;
    impl Rasterizador for Haste {
        fn glifo(&mut self, _: char, t: u32) -> Glifo {
            let l = (t / 12).max(1);
            Glifo {
                largura: l,
                altura: t,
                esquerda: 0,
                topo: t as i32,
                avanco: l as f32,
                cobertura: vec![255; (l * t) as usize],
            }
        }
        fn linha(&mut self, t: u32) -> (f32, f32) {
            (t as f32, 0.0)
        }
    }

    #[test]
    fn o_traco_fino_chega_ao_claro_em_resolucao_baixa() {
        for dpr in [1.0, 1.25, 1.4, 2.0] {
            let mut a = Atlas {
                dpr,
                ..Atlas::novo(512, 512)
            };
            let g = a.letra(&mut Haste, 'l', (12.0 * dpr) as u32).unwrap();
            let meio = (g.recorte[1] + g.recorte[3] * 0.5) as u32;
            let pico = (0..g.recorte[2] as u32)
                .map(|i| a.pontos[((meio * 512 + g.recorte[0] as u32 + i) * 2) as usize])
                .max()
                .unwrap();
            assert!(pico >= 235, "dpr {dpr}: {pico}");
        }
    }

    #[test]
    fn a_nitidez_nao_muda_com_a_posicao() {
        for dpr in [1.0, 1.4, 2.0] {
            let mut a = Atlas {
                dpr,
                ..Atlas::novo(512, 512)
            };
            let g = a.letra(&mut Haste, 'l', (12.0 * dpr) as u32).unwrap();
            let meio = (g.recorte[1] + g.recorte[3] * 0.5) as u32;
            let vezes = g.recorte[2] / g.tamanho[0];
            // Lê como a placa: um ponto da tela por vez, com mistura entre vizinhos do atlas.
            let ler = |x: f32| {
                let x = (x * vezes - 0.5).max(0.0);
                let (i, f) = (x as u32, x.fract());
                let v = |i: u32| {
                    let i = i.min(g.recorte[2] as u32 - 1) + g.recorte[0] as u32;
                    f32::from(a.pontos[((meio * 512 + i) * 2) as usize])
                };
                v(i) * (1.0 - f) + v(i + 1) * f
            };
            let nitidez = |fase: f32| -> f32 {
                let linha: Vec<f32> = (0..g.tamanho[0] as u32)
                    .map(|p| ler(p as f32 + 0.5 - fase))
                    .collect();
                linha.windows(2).map(|w| (w[1] - w[0]).powi(2)).sum()
            };
            let todas: Vec<f32> = (0..8).map(|k| nitidez(k as f32 / 8.0)).collect();
            let maior = todas.iter().copied().fold(0.0, f32::max);
            let menor = todas.iter().copied().fold(f32::MAX, f32::min);
            // Um traço sozinho é o pior caso (no tamanho exato dava mais de 2,6); numa palavra as
            // letras caem em posições diferentes e se compensam.
            assert!(maior / menor < 1.9, "dpr {dpr}: {todas:?}");
        }
    }
}
