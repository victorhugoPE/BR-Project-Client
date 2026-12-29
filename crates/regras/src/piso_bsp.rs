//! Pisos desenhados de prédios e objetos (`bspfloor.bin`) e a escolha do chão que se vê,
//! como o cliente anterior `bspfloor.js` (`drawnGroundL2` e `onStep`). Medidas do L2.
//!
//! `u32 'BSPF', u16 grade, u16 camadas, i32 origem x/y, i32 espaçamento`, a grade grossa, e
//! depois duas tramas por célula da geodata: `WALK` (tudo em que se anda) e `LIFT` (degraus
//! baixos que a geodata achatou).
use crate::geodata::{ANCORA_MAXIMA, FOLGA_CELULA, Geodata};

const MAGICA: u32 = 0x4650_5342;
const MAGICA_WALK: u32 = 0x4B4C_4157;
const MAGICA_LIFT: u32 = 0x5446_494C;
/// Quanto a camada da geodata fica acima do piso desenhado que ela descreve.
const FAIXA: [f64; 2] = [24.0, 40.0];
/// Degrau que a geodata achatou: `camada - superfície` nesta janela.
const DEGRAU: [f64; 2] = [16.0, 32.0];

#[derive(Debug, thiserror::Error)]
#[error("bspfloor inválido")]
pub struct ErroPisoBsp;

#[derive(Debug, Clone)]
struct Trama {
    espacamento: f64,
    celulas: i64,
    por_bloco: i64,
    blocos: i64,
    /// Começo de cada bloco; `u32::MAX` vazio.
    inicios: Vec<u32>,
}

#[derive(Debug, Clone)]
pub struct PisoBsp {
    bytes: Vec<u8>,
    origem: [i32; 2],
    andar: Option<Trama>,
    degraus: Option<Trama>,
}

struct Leitor<'a> {
    bytes: &'a [u8],
}

impl Leitor<'_> {
    fn u8(&self, p: usize) -> Result<u8, ErroPisoBsp> {
        self.bytes.get(p).copied().ok_or(ErroPisoBsp)
    }

    fn u16(&self, p: usize) -> Result<u16, ErroPisoBsp> {
        let b = self.bytes.get(p..p + 2).and_then(|b| b.first_chunk());
        b.map(|b| u16::from_le_bytes(*b)).ok_or(ErroPisoBsp)
    }

    fn i32(&self, p: usize) -> Result<i32, ErroPisoBsp> {
        let b = self.bytes.get(p..p + 4).and_then(|b| b.first_chunk());
        b.map(|b| i32::from_le_bytes(*b)).ok_or(ErroPisoBsp)
    }

    /// Passa um registro `u8 n, n x i16`.
    fn registro(&self, p: usize) -> Result<usize, ErroPisoBsp> {
        let fim = p + 1 + 2 * usize::from(self.u8(p)?);
        (fim <= self.bytes.len()).then_some(fim).ok_or(ErroPisoBsp)
    }

    /// Uma seção de blocos, se a marca está em `p`.
    fn trama(&self, p: &mut usize, magica: u32) -> Result<Option<Trama>, ErroPisoBsp> {
        if *p + 12 > self.bytes.len() || self.i32(*p)? as u32 != magica {
            return Ok(None);
        }
        let espacamento = self.i32(*p + 4)?;
        let celulas = i64::from(self.u16(*p + 8)?);
        let por_bloco = i64::from(self.u16(*p + 10)?);
        if espacamento <= 0 || por_bloco <= 0 || celulas % por_bloco != 0 {
            return Err(ErroPisoBsp);
        }
        let blocos = celulas / por_bloco;
        let mut q = *p + 12;
        let mut inicios = Vec::with_capacity((blocos * blocos) as usize);
        for _ in 0..blocos * blocos {
            let tipo = self.u8(q)?;
            if tipo == 0 {
                inicios.push(u32::MAX);
                q += 1;
                continue;
            }
            inicios.push(u32::try_from(q).map_err(|_| ErroPisoBsp)?);
            q += 1;
            let registros = if tipo == 1 { 1 } else { por_bloco * por_bloco };
            for _ in 0..registros {
                q = self.registro(q)?;
            }
        }
        *p = q;
        Ok(Some(Trama {
            espacamento: f64::from(espacamento),
            celulas,
            por_bloco,
            blocos,
            inicios,
        }))
    }
}

impl PisoBsp {
    pub fn novo(bytes: Vec<u8>) -> Result<Self, ErroPisoBsp> {
        let l = Leitor { bytes: &bytes };
        if l.i32(0)? as u32 != MAGICA {
            return Err(ErroPisoBsp);
        }
        let grade = usize::from(l.u16(4)?);
        let origem = [l.i32(8)?, l.i32(12)?];
        let mut p = 20;
        for _ in 0..grade * grade {
            p = l.registro(p)?;
        }
        let andar = l.trama(&mut p, MAGICA_WALK)?;
        let degraus = l.trama(&mut p, MAGICA_LIFT)?;
        if p != bytes.len() {
            return Err(ErroPisoBsp);
        }
        // Sem a trama de andar não há piso de onde levantar.
        let degraus = andar.as_ref().and(degraus);
        Ok(Self {
            bytes,
            origem,
            andar,
            degraus,
        })
    }

    pub fn origem(&self) -> [f64; 2] {
        self.origem.map(f64::from)
    }

    pub fn cobre(&self, x: f64, y: f64) -> bool {
        let [ox, oy] = self.origem();
        self.andar.as_ref().is_some_and(|t| {
            let lado = t.celulas as f64 * t.espacamento;
            x >= ox && y >= oy && x < ox + lado && y < oy + lado
        })
    }

    /// Alturas de uma célula, crescentes, sem alocar.
    fn alturas(&self, t: &Trama, x: f64, y: f64) -> impl Iterator<Item = f64> + Clone + '_ {
        // A mesma folga da geodata: o servidor para na divisa das células, e a conta em metros
        // fica um fio abaixo dela.
        let celula = |v: f64, o: i32| ((v - f64::from(o)) / t.espacamento + FOLGA_CELULA).floor();
        let cx = celula(x, self.origem[0]) as i64;
        let cy = celula(y, self.origem[1]) as i64;
        let dentro = cx >= 0 && cy >= 0 && cx < t.celulas && cy < t.celulas;
        let inicio = dentro
            .then(|| {
                let i = (cy / t.por_bloco) * t.blocos + (cx / t.por_bloco);
                t.inicios.get(i as usize).copied()
            })
            .flatten()
            .filter(|p| *p != u32::MAX);
        let registro: &[u8] = inicio.map_or(&[], |p| {
            let mut p = p as usize;
            let tipo = self.bytes[p];
            p += 1;
            if tipo != 1 {
                let quer = (cy % t.por_bloco) * t.por_bloco + (cx % t.por_bloco);
                for _ in 0..quer {
                    p += 1 + 2 * usize::from(self.bytes[p]);
                }
            }
            let n = usize::from(self.bytes[p]);
            &self.bytes[p + 1..p + 1 + 2 * n]
        });
        registro
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| f64::from(i16::from_le_bytes(*b)))
    }

    /// O que se vê em (x, y): o terreno, ou o piso desenhado sobre ele que a geodata descreve.
    /// `z` é o de quem anda (escolhe o andar). `None`: nem terreno nem piso.
    pub fn chao_desenhado(
        &self,
        geo: &Geodata,
        x: f64,
        y: f64,
        terreno: Option<f64>,
        z: Option<f64>,
    ) -> Option<f64> {
        let Some(andar) = &self.andar else {
            return terreno;
        };
        let z = z.or(terreno).or_else(|| geo.mais_baixa(x, y))?;
        let meio = (FAIXA[0] + FAIXA[1]) / 2.0;
        // (superfície, camada, na faixa)
        let mut melhor: Option<(f64, f64, bool)> = None;
        let acima = |s: f64| terreno.is_none_or(|t| s > t);
        let candidatos = terreno
            .into_iter()
            .chain(self.alturas(andar, x, y).filter(|s| acima(*s)));
        for s in candidatos {
            let Some(g) = geo.mais_proxima(x, y, s) else {
                continue;
            };
            let folga = g - s;
            if folga.abs() > ANCORA_MAXIMA {
                continue;
            }
            let na_faixa = (FAIXA[0]..=FAIXA[1]).contains(&folga);
            let troca = match melhor {
                None => true,
                Some((_, _, faixa)) if faixa != na_faixa => na_faixa,
                // Mesma camada: a mais perto do meio da faixa; andares diferentes: a de quem anda.
                Some((m, camada, _)) if camada == g => {
                    (folga - meio).abs() < (camada - m - meio).abs()
                }
                Some((m, ..)) => (s - z).abs() < (m - z).abs(),
            };
            if troca {
                melhor = Some((s, g, na_faixa));
            }
        }
        let Some((chao, camada, _)) = melhor else {
            return terreno;
        };
        Some(self.sobre_o_degrau(geo, (x, y), terreno, z, (chao, camada)))
    }

    /// Seção 3: o degrau sólido e baixo que a geodata achatou.
    fn sobre_o_degrau(
        &self,
        geo: &Geodata,
        (x, y): (f64, f64),
        terreno: Option<f64>,
        z: f64,
        (mut chao, mut camada): (f64, f64),
    ) -> f64 {
        let Some(degraus) = &self.degraus else {
            return chao;
        };
        let visiveis = self
            .alturas(degraus, x, y)
            .filter(move |s| terreno.is_none_or(|t| *s > t));
        let com_folga = |s: f64| geo.mais_proxima(x, y, s).map(|g| (g, g - s));
        // (1) Um degrau abaixo da faixa, de outra camada, mais perto de quem anda.
        let escolhida = camada;
        let mut distancia = (chao - z).abs();
        for s in visiveis.clone() {
            let Some((g, folga)) = com_folga(s) else {
                continue;
            };
            if g == escolhida || !(DEGRAU[0]..FAIXA[0]).contains(&folga) {
                continue;
            }
            if (s - z).abs() < distancia {
                (chao, camada, distancia) = (s, g, (s - z).abs());
            }
        }
        // (2) Sobre o piso escolhido, o degrau mais alto da mesma camada.
        for s in visiveis {
            let Some((g, folga)) = com_folga(s) else {
                continue;
            };
            if s > chao && g == camada && (DEGRAU[0]..DEGRAU[1]).contains(&folga) {
                chao = s;
            }
        }
        chao
    }
}

#[cfg(test)]
mod testes;
