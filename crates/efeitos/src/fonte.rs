//! A fonte das janelas (`Lineage2-latin.ttf`) num atlas: contorno TrueType preenchido aqui, sem
//! dependência. Canal 0 é a letra, canal 1 é a sombra (`text-shadow` do cliente anterior).
const PRIMEIRO: u8 = 32;
const ULTIMO: u8 = 126;
pub const LADO_DO_ATLAS: u32 = 512;
/// Folga em volta de cada letra, para a sombra.
const FOLGA: usize = 6;
const LINHAS_POR_PIXEL: usize = 4;

#[derive(Debug, Clone, Copy, Default)]
pub struct Letra {
    /// Retângulo no atlas, em pixels.
    pub x: u32,
    pub y: u32,
    pub largura: u32,
    pub altura: u32,
    /// Do ponto de escrita (linha de base) ao canto de cima à esquerda, em pixels da fonte.
    pub desvio: [f32; 2],
    pub avanco: f32,
}

pub struct Atlas {
    /// Dois bytes por pixel.
    pub pixels: Vec<u8>,
    /// Tamanho em pixels em que as letras foram desenhadas.
    pub px: f32,
    letras: Vec<Letra>,
}

impl Atlas {
    #[must_use]
    pub fn letra(&self, c: char) -> Letra {
        let i = u8::try_from(c)
            .ok()
            .filter(|c| (PRIMEIRO..=ULTIMO).contains(c))
            .unwrap_or(b'?');
        self.letras
            .get(usize::from(i - PRIMEIRO))
            .copied()
            .unwrap_or_default()
    }

    #[must_use]
    pub fn largura_de(&self, texto: &str) -> f32 {
        texto.chars().map(|c| self.letra(c).avanco).sum()
    }
}

struct Ttf<'a>(&'a [u8]);

impl Ttf<'_> {
    fn u8(&self, i: usize) -> Option<u8> {
        self.0.get(i).copied()
    }
    fn u16(&self, i: usize) -> Option<u16> {
        Some(u16::from_be_bytes([self.u8(i)?, self.u8(i + 1)?]))
    }
    fn i16(&self, i: usize) -> Option<i16> {
        self.u16(i).map(|v| v as i16)
    }
    fn u32(&self, i: usize) -> Option<u32> {
        Some(u32::from(self.u16(i)?) << 16 | u32::from(self.u16(i + 2)?))
    }
    fn tabela(&self, nome: &[u8; 4]) -> Option<usize> {
        (0..usize::from(self.u16(4)?))
            .map(|i| 12 + i * 16)
            .find(|&r| self.0.get(r..r + 4) == Some(nome))
            .and_then(|r| self.u32(r + 8))
            .map(|v| v as usize)
    }

    /// `cmap` formato 4 (o BMP do Windows).
    fn glifo(&self, c: u16) -> Option<u16> {
        let cmap = self.tabela(b"cmap")?;
        let sub = (0..usize::from(self.u16(cmap + 2)?))
            .filter_map(|i| self.u32(cmap + 8 + i * 8).map(|o| cmap + o as usize))
            .find(|&s| self.u16(s) == Some(4))?;
        let n = usize::from(self.u16(sub + 6)?);
        let (fins, inicios) = (sub + 14, sub + 16 + n);
        let (deltas, desvios) = (inicios + n, inicios + n * 2);
        for k in (0..n).step_by(2) {
            if self.u16(fins + k)? < c {
                continue;
            }
            let inicio = self.u16(inicios + k)?;
            if c < inicio {
                return Some(0);
            }
            let delta = self.u16(deltas + k)?;
            let r = usize::from(self.u16(desvios + k)?);
            if r == 0 {
                return Some(c.wrapping_add(delta));
            }
            let g = self.u16(desvios + k + r + usize::from(c - inicio) * 2)?;
            return Some(if g == 0 { 0 } else { g.wrapping_add(delta) });
        }
        Some(0)
    }

    fn inicio_do_glifo(&self, g: u16) -> Option<(usize, usize)> {
        let longo = self.i16(self.tabela(b"head")? + 50)? != 0;
        let loca = self.tabela(b"loca")?;
        let em = |i: usize| -> Option<usize> {
            Some(if longo {
                self.u32(loca + i * 4)? as usize
            } else {
                usize::from(self.u16(loca + i * 2)?) * 2
            })
        };
        let (a, b) = (em(usize::from(g))?, em(usize::from(g) + 1)?);
        Some((self.tabela(b"glyf")? + a, b - a))
    }

    /// Segmentos do contorno em unidades da fonte, com as curvas já quebradas.
    fn contorno(
        &self,
        g: u16,
        dx: f32,
        dy: f32,
        fundo: u8,
        saida: &mut Vec<[f32; 4]>,
    ) -> Option<()> {
        let (ini, tam) = self.inicio_do_glifo(g)?;
        if tam == 0 {
            return Some(());
        }
        let contornos = self.i16(ini)?;
        if contornos < 0 {
            return self.composto(ini + 10, dx, dy, fundo, saida);
        }
        let contornos = usize::from(contornos as u16);
        let fins: Vec<usize> = (0..contornos)
            .map(|i| self.u16(ini + 10 + i * 2).map(usize::from))
            .collect::<Option<_>>()?;
        let n = fins.last()? + 1;
        let mut p = ini + 10 + contornos * 2;
        p += 2 + usize::from(self.u16(p)?);
        let mut bandeiras = Vec::with_capacity(n);
        while bandeiras.len() < n {
            let b = self.u8(p)?;
            p += 1;
            bandeiras.push(b);
            if b & 8 != 0 {
                for _ in 0..self.u8(p)? {
                    bandeiras.push(b);
                }
                p += 1;
            }
        }
        let mut pontos = vec![(0.0f32, 0.0f32, false); n];
        for eixo in 0..2 {
            let (curto, igual) = if eixo == 0 { (2, 16) } else { (4, 32) };
            let mut v = 0i32;
            for (i, ponto) in pontos.iter_mut().enumerate() {
                let b = bandeiras[i];
                if b & curto != 0 {
                    let d = i32::from(self.u8(p)?);
                    p += 1;
                    v += if b & igual != 0 { d } else { -d };
                } else if b & igual == 0 {
                    v += i32::from(self.i16(p)?);
                    p += 2;
                }
                if eixo == 0 {
                    ponto.0 = v as f32 + dx;
                } else {
                    ponto.1 = v as f32 + dy;
                }
                ponto.2 = b & 1 != 0;
            }
        }
        let mut a = 0;
        for f in fins {
            quebrar(pontos.get(a..=f)?, saida);
            a = f + 1;
        }
        Some(())
    }

    fn composto(
        &self,
        mut p: usize,
        dx: f32,
        dy: f32,
        fundo: u8,
        saida: &mut Vec<[f32; 4]>,
    ) -> Option<()> {
        loop {
            let bandeiras = self.u16(p)?;
            let g = self.u16(p + 2)?;
            p += 4;
            let (mut x, mut y) = (0.0, 0.0);
            let palavras = bandeiras & 1 != 0;
            if bandeiras & 2 != 0 {
                (x, y) = if palavras {
                    (f32::from(self.i16(p)?), f32::from(self.i16(p + 2)?))
                } else {
                    (
                        f32::from(self.u8(p)? as i8),
                        f32::from(self.u8(p + 1)? as i8),
                    )
                };
            }
            p += if palavras { 4 } else { 2 };
            p += if bandeiras & 8 != 0 {
                2
            } else if bandeiras & 0x40 != 0 {
                4
            } else if bandeiras & 0x80 != 0 {
                8
            } else {
                0
            };
            if fundo < 4 {
                self.contorno(g, dx + x, dy + y, fundo + 1, saida)?;
            }
            if bandeiras & 0x20 == 0 {
                return Some(());
            }
        }
    }
}

/// Contorno com pontos de controle fora da linha para segmentos retos.
fn quebrar(c: &[(f32, f32, bool)], saida: &mut Vec<[f32; 4]>) {
    let n = c.len();
    if n < 2 {
        return;
    }
    let meio =
        |a: (f32, f32, bool), b: (f32, f32, bool)| ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0, true);
    let inicio = c.iter().position(|p| p.2);
    let (primeiro, desde) = match inicio {
        Some(i) => (c[i], i + 1),
        None => (meio(c[0], c[n - 1]), 0),
    };
    let mut atual = primeiro;
    let mut controle: Option<(f32, f32, bool)> = None;
    for k in 0..n {
        let p = c[(desde + k) % n];
        match (controle, p.2) {
            (None, true) => {
                saida.push([atual.0, atual.1, p.0, p.1]);
                atual = p;
            }
            (None, false) => controle = Some(p),
            (Some(q), na_linha) => {
                let fim = if na_linha { p } else { meio(q, p) };
                curva(atual, q, fim, saida);
                atual = fim;
                controle = (!na_linha).then_some(p);
            }
        }
    }
    match controle {
        Some(q) => curva(atual, q, primeiro, saida),
        None => saida.push([atual.0, atual.1, primeiro.0, primeiro.1]),
    }
}

fn curva(a: (f32, f32, bool), q: (f32, f32, bool), b: (f32, f32, bool), saida: &mut Vec<[f32; 4]>) {
    const PASSOS: usize = 8;
    let mut antes = (a.0, a.1);
    for i in 1..=PASSOS {
        let t = i as f32 / PASSOS as f32;
        let u = 1.0 - t;
        let p = (
            u * u * a.0 + 2.0 * u * t * q.0 + t * t * b.0,
            u * u * a.1 + 2.0 * u * t * q.1 + t * t * b.1,
        );
        saida.push([antes.0, antes.1, p.0, p.1]);
        antes = p;
    }
}

/// Preenche por regra de voltas, com cobertura exata na horizontal.
fn preencher(segmentos: &[[f32; 4]], largura: usize, altura: usize) -> Vec<f32> {
    let mut cobertura = vec![0.0f32; largura * altura];
    let mut cruzamentos: Vec<(f32, i32)> = Vec::new();
    for linha in 0..altura * LINHAS_POR_PIXEL {
        let y = (linha as f32 + 0.5) / LINHAS_POR_PIXEL as f32;
        cruzamentos.clear();
        for &[x0, y0, x1, y1] in segmentos {
            if (y0 <= y) != (y1 <= y) {
                cruzamentos.push((
                    x0 + (y - y0) / (y1 - y0) * (x1 - x0),
                    if y1 > y0 { 1 } else { -1 },
                ));
            }
        }
        cruzamentos.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut voltas = 0;
        let fila = linha / LINHAS_POR_PIXEL * largura;
        for par in cruzamentos.windows(2) {
            voltas += par[0].1;
            if voltas == 0 {
                continue;
            }
            let (a, b) = (par[0].0.max(0.0), par[1].0.min(largura as f32));
            let mut x = a;
            while x < b {
                let i = x.floor() as usize;
                let prox = (i as f32 + 1.0).min(b);
                cobertura[fila + i] += (prox - x) / LINHAS_POR_PIXEL as f32;
                x = prox;
            }
        }
    }
    cobertura
}

/// Desfoque em caixa duas vezes, perto do `0 1px 3px` com `0 0 6px` do CSS.
fn sombra(c: &[f32], largura: usize, altura: usize, raio: usize) -> Vec<f32> {
    let passar = |v: &[f32], dx: usize, dy: usize| -> Vec<f32> {
        (0..v.len())
            .map(|i| {
                let (x, y) = ((i % largura) as isize, (i / largura) as isize);
                let soma: f32 = (-(raio as isize)..=raio as isize)
                    .map(|k| {
                        let (xx, yy) = (x + k * dx as isize, y + k * dy as isize);
                        let dentro =
                            xx >= 0 && yy >= 0 && xx < largura as isize && yy < altura as isize;
                        if dentro {
                            v[yy as usize * largura + xx as usize]
                        } else {
                            0.0
                        }
                    })
                    .sum();
                soma / (2 * raio + 1) as f32
            })
            .collect()
    };
    let a = passar(&passar(c, 1, 0), 0, 1);
    passar(&passar(&a, 1, 0), 0, 1)
}

/// `px` é o tamanho da fonte em pixels reais da tela. `None`: arquivo que não se entende.
#[must_use]
pub fn montar(ttf: &[u8], px: f32) -> Option<Atlas> {
    let f = Ttf(ttf);
    let por_unidade = px / f32::from(f.u16(f.tabela(b"head")? + 18)?);
    let hmtx = f.tabela(b"hmtx")?;
    let metricas = f.u16(f.tabela(b"hhea")? + 34)?;
    let lado = LADO_DO_ATLAS as usize;
    let mut pixels = vec![0u8; lado * lado * 2];
    let (mut x, mut y, mut fileira) = (0usize, 0usize, 0usize);
    let mut letras = Vec::with_capacity(usize::from(ULTIMO - PRIMEIRO) + 1);
    let mut segmentos = Vec::new();
    for c in PRIMEIRO..=ULTIMO {
        let g = f.glifo(u16::from(c))?;
        let avanco = f32::from(f.u16(hmtx + usize::from(g.min(metricas.saturating_sub(1))) * 4)?)
            * por_unidade;
        segmentos.clear();
        f.contorno(g, 0.0, 0.0, 0, &mut segmentos)?;
        let mut letra = Letra {
            avanco,
            ..Default::default()
        };
        if !segmentos.is_empty() {
            let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
            for s in &mut segmentos {
                // Para pixels, com Y para baixo.
                *s = [
                    s[0] * por_unidade,
                    -s[1] * por_unidade,
                    s[2] * por_unidade,
                    -s[3] * por_unidade,
                ];
                (x0, y0) = (x0.min(s[0]).min(s[2]), y0.min(s[1]).min(s[3]));
                (x1, y1) = (x1.max(s[0]).max(s[2]), y1.max(s[1]).max(s[3]));
            }
            let (ox, oy) = (x0.floor() - FOLGA as f32, y0.floor() - FOLGA as f32);
            for s in &mut segmentos {
                *s = [s[0] - ox, s[1] - oy, s[2] - ox, s[3] - oy];
            }
            let largura = (x1 - ox).ceil() as usize + FOLGA;
            let altura = (y1 - oy).ceil() as usize + FOLGA;
            if x + largura > lado {
                (x, y, fileira) = (0, y + fileira, 0);
            }
            if y + altura > lado || largura > lado {
                return None;
            }
            let cob = preencher(&segmentos, largura, altura);
            let sob = sombra(&cob, largura, altura, 2);
            for j in 0..altura {
                for i in 0..largura {
                    let d = ((y + j) * lado + x + i) * 2;
                    pixels[d] = (cob[j * largura + i].min(1.0) * 255.0) as u8;
                    // A sombra desce 1 px e é reforçada, como as duas sombras somadas.
                    let s = if j > 0 {
                        sob[(j - 1) * largura + i]
                    } else {
                        0.0
                    };
                    pixels[d + 1] = ((s * 2.2).min(1.0) * 255.0) as u8;
                }
            }
            letra = Letra {
                x: x as u32,
                y: y as u32,
                largura: largura as u32,
                altura: altura as u32,
                desvio: [ox, oy],
                avanco,
            };
            x += largura;
            fileira = fileira.max(altura);
        }
        letras.push(letra);
    }
    Some(Atlas { pixels, px, letras })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn quadrado_cheio_cobre_tudo_por_dentro() {
        let q = [
            [1.0, 1.0, 5.0, 1.0],
            [5.0, 1.0, 5.0, 5.0],
            [5.0, 5.0, 1.0, 5.0],
            [1.0, 5.0, 1.0, 1.0],
        ];
        let c = preencher(&q, 6, 6);
        assert!((c[2 * 6 + 2] - 1.0).abs() < 1e-4);
        assert_eq!(c[0], 0.0);
        assert!((c.iter().sum::<f32>() - 16.0).abs() < 0.05);
    }

    #[test]
    fn arquivo_ruim_nao_estoura() {
        assert!(montar(&[0; 40], 20.0).is_none());
    }

    #[test]
    #[ignore = "lê a fonte do cliente anterior"]
    fn monta_a_fonte_do_jogo() {
        let ttf = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../dados-do-jogo/editor/world/ui/font/Lineage2-latin.ttf"
        ))
        .unwrap();
        let a = montar(&ttf, 48.0).unwrap();
        assert!(a.letra('0').largura > 10 && a.largura_de("1234") > 40.0);
    }
}
