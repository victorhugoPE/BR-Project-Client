//! Geodata `blockstream-v1` (`editor/world/js/geodata.js`). Aqui só abre e confere; as consultas
//! (altura, passagem) são das regras.
use crate::erro::{Erro, json};
use bytes::Bytes;
use serde::Deserialize;

const MARCA: u32 = 0x4C32_4731;
/// Blocos por lado.
pub const BLOCOS: usize = 256;
const TETO: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
pub struct Zstd {
    pub data: String,
    pub bytes: usize,
    #[serde(rename = "uncompressedBytes")]
    pub uncompressed_bytes: usize,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Camada {
    pub data: String,
    pub encoding: String,
    pub bytes: usize,
    pub zstd: Option<Zstd>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ficha {
    pub cell_size: u32,
    pub origin: [f64; 2],
    pub cells: u32,
    pub layers: Vec<Camada>,
}

impl Ficha {
    pub fn ler(onde: &str, bytes: &[u8]) -> Result<Self, Erro> {
        let f: Self = json(onde, bytes)?;
        match f.layers.first() {
            Some(c) if c.encoding == "blockstream-v1" => Ok(f),
            _ => Err(Erro::formato(onde, "sem camada blockstream-v1")),
        }
    }
}

#[derive(Debug, Clone)]
pub struct Geodados {
    /// Canto da célula (0,0), L2.
    pub origem: [f64; 2],
    pub lado_celula: u32,
    pub celulas: u32,
    /// Arquivo descomprimido inteiro. Palavra da célula: `nswe = w & 0xF`, `altura = (w & !0xF) >> 1`.
    pub dados: Bytes,
    /// Começo de cada bloco (ordem: X por fora, Y por dentro).
    pub blocos: Vec<u32>,
}

/// Percorre os blocos uma vez: confere e indexa.
pub fn abrir(onde: &str, ficha: &Ficha, dados: Vec<u8>) -> Result<Geodados, Erro> {
    let ruim = |m: &str| Erro::formato(onde, m);
    let marca = dados
        .get(..4)
        .and_then(|b| b.try_into().ok())
        .map(u32::from_le_bytes);
    if marca != Some(MARCA) || dados.len() > TETO {
        return Err(ruim("não é geodata"));
    }
    let mut blocos = Vec::with_capacity(BLOCOS * BLOCOS);
    let mut p = 8usize;
    for _ in 0..BLOCOS * BLOCOS {
        blocos.push(u32::try_from(p).map_err(|_| ruim("grande demais"))?);
        let tipo = *dados.get(p).ok_or_else(|| ruim("cortado"))?;
        p += 1;
        match tipo {
            0 => p += 2,
            1 => p += 128,
            2 => {
                for _ in 0..64 {
                    let n = *dados.get(p).ok_or_else(|| ruim("cortado"))?;
                    if n == 0 || n > 127 {
                        return Err(ruim("número de andares inválido"));
                    }
                    p += 1 + usize::from(n) * 2;
                }
            }
            _ => return Err(ruim("tipo de bloco inválido")),
        }
    }
    if p > dados.len() {
        return Err(ruim("cortado"));
    }
    Ok(Geodados {
        origem: ficha.origin,
        lado_celula: ficha.cell_size,
        celulas: ficha.cells,
        dados: dados.into(),
        blocos,
    })
}

/// Do arquivo `.zst` ao índice. Função pura.
pub fn descomprimir(onde: &str, ficha: &Ficha, comprimido: &[u8]) -> Result<Geodados, Erro> {
    let z = ficha
        .layers
        .first()
        .and_then(|c| c.zstd.as_ref())
        .ok_or_else(|| Erro::formato(onde, "sem arquivo zstd"))?;
    if comprimido.len() != z.bytes || z.uncompressed_bytes > TETO {
        return Err(Erro::formato(onde, "tamanho comprimido diferente"));
    }
    let dados = crate::leitores::zstd::abrir(onde, comprimido, z.uncompressed_bytes)?;
    if dados.len() != z.uncompressed_bytes {
        return Err(Erro::formato(onde, "tamanho descomprimido diferente"));
    }
    if z.sha256
        .as_ref()
        .is_some_and(|h| !crate::baixador::sha256_hex(&dados).eq_ignore_ascii_case(h))
    {
        return Err(Erro::Integridade(onde.to_string()));
    }
    abrir(onde, ficha, dados)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn indexa_blocos_e_recusa_cortado() {
        let ficha = Ficha::ler(
            "g",
            br#"{"cellSize":16,"origin":[0,0],"cells":2048,
              "layers":[{"data":"geodata.bin","encoding":"blockstream-v1","bytes":1}]}"#,
        )
        .unwrap();
        let mut d = MARCA.to_le_bytes().to_vec();
        d.extend([20, 0, 19, 0]);
        d.extend([0u8, 5, 0].repeat(BLOCOS * BLOCOS));
        let g = abrir("g", &ficha, d.clone()).unwrap();
        assert_eq!((g.blocos.len(), g.blocos[1]), (65536, 11));
        d.pop();
        assert!(abrir("g", &ficha, d.clone()).is_err());
        d[8] = 7;
        assert!(abrir("g", &ficha, d).is_err());
    }
}
