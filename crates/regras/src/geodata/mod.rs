//! Geodata do servidor (formato `blockstream-v1`, o `geodata.bin` já descomprimido),
//! como o cliente anterior `geodata.js`. Medidas do L2. Recebe bytes; não busca nada.
//!
//! `u32 'L2G1', u16 tileX, u16 tileY`, depois blocos (X por fora, Y por dentro), cada um com
//! 8x8 células na mesma ordem: tipo 0 = plano (`i16`), 1 = 64 palavras, 2 = por célula,
//! `u8` camadas e as palavras. Palavra: NSWE nos 4 bits baixos (E1 W2 S4 N8, saída da célula),
//! altura = `(i16)(w & 0xFFF0) >> 1`.
use crate::piso_bsp::PisoBsp;
use serde::Deserialize;

/// Regra de andar do servidor (servidor `MaxZDiff` = 64).
pub const SUBIDA_MAXIMA: f64 = 64.0;
/// O Z que o servidor diz de um peão é o chão mais isto (`ClientZShift`).
pub const DESLOCAMENTO_Z: f64 = 16.0;
/// Quanto a camada pode estar do terreno desenhado e ainda ser o mesmo chão.
pub const ANCORA_MAXIMA: f64 = 64.0;
/// Geodata acima do desenho em campo aberto.
const DESENHO_PARA_GEODATA: f64 = 32.0;
pub(crate) const FOLGA_CELULA: f64 = 1e-6;
const MAGICA: u32 = 0x4C32_4731;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Meta {
    pub origin: [f64; 2],
    pub cell_size: f64,
    pub cells: i32,
    pub block_cells: i32,
    pub blocks: i32,
}

impl Default for Meta {
    fn default() -> Self {
        Self {
            origin: [0.0, 0.0],
            cell_size: 16.0,
            cells: 2048,
            block_cells: 8,
            blocks: 256,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ErroGeodata {
    #[error("geodata.json ilegível: {0}")]
    Meta(#[from] serde_json::Error),
    #[error("geodata com cabeçalho inválido")]
    Cabecalho,
    #[error("geodata cortado ou com bloco inválido (bloco {0})")]
    Bloco(usize),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Camada {
    pub nswe: u8,
    pub altura: i32,
}

fn palavra(w: i16) -> Camada {
    Camada {
        nswe: (w & 0x000F) as u8,
        altura: i32::from(w & !0x000F) >> 1,
    }
}

/// Camadas de uma célula, sem alocar.
#[derive(Debug, Clone, Copy)]
pub enum Camadas<'a> {
    Uma(Camada),
    Varias(&'a [u8]),
}

impl Camadas<'_> {
    pub fn iter(self) -> impl Iterator<Item = Camada> {
        let (uma, varias): (Option<Camada>, &[u8]) = match self {
            Self::Uma(c) => (Some(c), &[]),
            Self::Varias(b) => (None, b),
        };
        uma.into_iter().chain(
            varias
                .as_chunks::<2>()
                .0
                .iter()
                .map(|p| palavra(i16::from_le_bytes(*p))),
        )
    }
}

#[derive(Debug, Clone)]
pub struct Geodata {
    meta: Meta,
    bytes: Vec<u8>,
    /// Começo de cada bloco, conferido na carga.
    blocos: Vec<u32>,
}

impl Geodata {
    pub fn de_json(json: &[u8], bin: Vec<u8>) -> Result<Self, ErroGeodata> {
        Self::nova(serde_json::from_slice(json)?, bin)
    }

    pub fn nova(meta: Meta, bytes: Vec<u8>) -> Result<Self, ErroGeodata> {
        let valida = meta.block_cells == 8
            && (1..=1024).contains(&meta.blocks)
            && meta.cells > 0
            && meta.cells <= meta.blocks * 8
            && meta.cell_size > 0.0
            && bytes.get(..4) == Some(&MAGICA.to_le_bytes());
        if !valida {
            return Err(ErroGeodata::Cabecalho);
        }
        let total = (meta.blocks * meta.blocks) as usize;
        let mut blocos = Vec::with_capacity(total);
        let mut p = 8_usize;
        for i in 0..total {
            let erro = || ErroGeodata::Bloco(i);
            blocos.push(u32::try_from(p).map_err(|_| erro())?);
            let tipo = *bytes.get(p).ok_or_else(erro)?;
            p += 1;
            match tipo {
                0 => p += 2,
                1 => p += 128,
                2 => {
                    for _ in 0..64 {
                        p += 1 + usize::from(*bytes.get(p).ok_or_else(erro)?) * 2;
                    }
                }
                _ => return Err(erro()),
            }
            if p > bytes.len() {
                return Err(erro());
            }
        }
        Ok(Self {
            meta,
            bytes,
            blocos,
        })
    }

    pub fn meta(&self) -> &Meta {
        &self.meta
    }

    pub fn cobre(&self, x: f64, y: f64) -> bool {
        let lado = f64::from(self.meta.cells) * self.meta.cell_size;
        let [ox, oy] = self.meta.origin;
        x >= ox && y >= oy && x < ox + lado && y < oy + lado
    }

    fn celula(&self, v: f64, origem: f64) -> i64 {
        ((v - origem) / self.meta.cell_size + FOLGA_CELULA).floor() as i64
    }

    fn pedaco(&self, p: usize, n: usize) -> &[u8] {
        self.bytes.get(p..p + n).unwrap_or(&[])
    }

    /// Camadas da célula do ponto; fora do mapa responde pela borda, como o cliente anterior.
    pub fn camadas(&self, x: f64, y: f64) -> Camadas<'_> {
        let ultima = i64::from(self.meta.cells - 1);
        let cx = self.celula(x, self.meta.origin[0]).clamp(0, ultima) as usize;
        let cy = self.celula(y, self.meta.origin[1]).clamp(0, ultima) as usize;
        let bloco = (cx >> 3) * self.meta.blocks as usize + (cy >> 3);
        let celula = (cx & 7) * 8 + (cy & 7);
        let Some(&ini) = self.blocos.get(bloco) else {
            return Camadas::Varias(&[]);
        };
        let mut p = ini as usize + 1;
        match self.bytes[p - 1] {
            0 => {
                let h = self.pedaco(p, 2);
                let h = h.first_chunk::<2>().map_or(0, |b| i16::from_le_bytes(*b));
                Camadas::Uma(Camada {
                    nswe: 0x0F,
                    altura: i32::from(h),
                })
            }
            1 => Camadas::Varias(self.pedaco(p + celula * 2, 2)),
            _ => {
                for _ in 0..celula {
                    p += 1 + usize::from(self.bytes.get(p).copied().unwrap_or(0)) * 2;
                }
                let n = usize::from(self.bytes.get(p).copied().unwrap_or(0));
                Camadas::Varias(self.pedaco(p + 1, n * 2))
            }
        }
    }

    /// Camada mais baixa.
    pub fn mais_baixa(&self, x: f64, y: f64) -> Option<f64> {
        self.camadas(x, y)
            .iter()
            .map(|c| c.altura)
            .min()
            .map(f64::from)
    }

    /// Camada mais próxima de `z` (empate: a de baixo).
    pub fn mais_proxima(&self, x: f64, y: f64, z: f64) -> Option<f64> {
        self.camadas(x, y)
            .iter()
            .map(|c| f64::from(c.altura))
            .min_by(|a, b| (a - z).abs().total_cmp(&(b - z).abs()).then(a.total_cmp(b)))
    }

    /// Regra de andar: a camada mais alta abaixo de `z + subida`; nenhuma ao alcance = `z`.
    pub fn andando(&self, x: f64, y: f64, z: f64, subida: f64) -> Option<f64> {
        let teto = z + subida.min(SUBIDA_MAXIMA);
        let mut alguma = false;
        let mut chao: Option<f64> = None;
        for c in self.camadas(x, y).iter() {
            alguma = true;
            let h = f64::from(c.altura);
            if h < teto && chao.is_none_or(|f| h > f) {
                chao = Some(h);
            }
        }
        alguma.then(|| chao.unwrap_or(z))
    }

    /// Conferência de um destino clicado (o servidor revalida). `None`: sem dado, não recusar;
    /// `Some(None)`: claramente não é chão.
    pub fn chao_do_clique(&self, x: f64, y: f64, z_tocado: f64) -> Option<Option<f64>> {
        let referencia = z_tocado + DESENHO_PARA_GEODATA;
        let mut alguma = false;
        let mut chao: Option<f64> = None;
        for c in self.camadas(x, y).iter() {
            alguma = true;
            let h = f64::from(c.altura);
            let d = (h - referencia).abs();
            if c.nswe != 0 && d <= 128.0 && chao.is_none_or(|f| d < (f - referencia).abs()) {
                chao = Some(h);
            }
        }
        alguma.then_some(chao)
    }

    /// Altura de andar reancorada no terreno desenhado: a geodata escolhe o andar,
    /// o desenho dá o Z (cliente anterior `anchoredHeightAt`).
    pub fn ancorada(&self, x: f64, y: f64, z: Option<f64>, desenhado: f64) -> Option<f64> {
        let base = self.mais_proxima(x, y, desenhado)?;
        let escolher = |z: Option<f64>| match z {
            Some(z) => self.andando(x, y, z, SUBIDA_MAXIMA),
            None => self.mais_baixa(x, y),
        };
        if (base - desenhado).abs() > ANCORA_MAXIMA {
            return escolher(z);
        }
        let delta = base - desenhado;
        escolher(z.map(|z| z + delta)).map(|h| desenhado + (h - base))
    }

    /// Passagem entre células vizinhas, pela bandeira da célula de saída.
    pub fn passavel(&self, de: (f64, f64), ate: (f64, f64), z: Option<f64>) -> bool {
        let dx = (self.celula(ate.0, self.meta.origin[0]) - self.celula(de.0, self.meta.origin[0]))
            .signum();
        let dy = (self.celula(ate.1, self.meta.origin[1]) - self.celula(de.1, self.meta.origin[1]))
            .signum();
        let bandeira = match (dx, dy) {
            (1, _) => 0x1,
            (-1, _) => 0x2,
            (0, 1) => 0x4,
            (0, -1) => 0x8,
            _ => return true,
        };
        let altura = match z {
            Some(z) => self.mais_proxima(de.0, de.1, z),
            None => self.mais_baixa(de.0, de.1),
        };
        self.camadas(de.0, de.1)
            .iter()
            .find(|c| Some(f64::from(c.altura)) == altura)
            .is_some_and(|c| c.nswe & bandeira != 0)
    }
}

/// Os mapas carregados (o central e os vizinhos).
#[derive(Debug, Clone, Default)]
pub struct Chao {
    mapas: Vec<Geodata>,
    /// Pisos de prédios e objetos dos mapas que os têm (`piso_bsp.rs`).
    pisos: Vec<PisoBsp>,
    /// Água e masmorras das cenas carregadas (`agua.rs`).
    pub(crate) cenas: Vec<crate::agua::CenaDoMapa>,
}

impl Chao {
    /// Acrescenta ou troca o mapa de mesma origem.
    pub fn colocar(&mut self, g: Geodata) {
        self.tirar(g.meta.origin);
        self.mapas.push(g);
    }

    pub fn tirar(&mut self, origem: [f64; 2]) {
        self.mapas.retain(|m| m.meta.origin != origem);
        self.pisos.retain(|p| p.origem() != origem);
    }

    /// Acrescenta ou troca os pisos do mapa de mesma origem.
    pub fn colocar_piso(&mut self, p: PisoBsp) {
        self.pisos.retain(|a| a.origem() != p.origem());
        self.pisos.push(p);
    }

    pub fn piso_em(&self, x: f64, y: f64) -> Option<&PisoBsp> {
        self.pisos.iter().find(|p| p.cobre(x, y))
    }

    /// Ponto sem mapa carregado não tem resposta: perguntar à borda de outro mapa mente.
    pub fn em(&self, x: f64, y: f64) -> Option<&Geodata> {
        self.mapas.iter().find(|g| g.cobre(x, y))
    }
}

#[cfg(test)]
pub(crate) mod testes;
