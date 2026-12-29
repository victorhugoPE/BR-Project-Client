//! `scene-index.<perfil>.json` e o manifesto de cada cena (`assets.<perfil>.<hash>.json`).
use crate::erro::{Erro, json};
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Deserialize)]
pub struct Cifragem {
    pub alg: String,
    pub kid: Option<String>,
    pub iv_bytes: u32,
    pub tag_bytes: u32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EntradaCena {
    /// URL do manifesto da cena.
    pub manifest: String,
    /// Versão do `scene.json`.
    pub scene: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct IndiceCenas {
    pub package_id: String,
    pub encryption: Cifragem,
    pub scenes: HashMap<String, EntradaCena>,
}

impl IndiceCenas {
    pub fn ler(onde: &str, bytes: &[u8]) -> Result<Self, Erro> {
        let i: Self = json(onde, bytes)?;
        let c = &i.encryption;
        if c.alg != "AES-256-GCM"
            || c.iv_bytes != 12
            || c.tag_bytes != 16
            || i.package_id.is_empty()
        {
            return Err(Erro::formato(onde, "cifra de chunk não suportada"));
        }
        Ok(i)
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct Arquivo {
    pub bytes: u64,
    pub v: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Chunk {
    pub index: u32,
    pub file: String,
    /// Tamanho e hash do arquivo cifrado.
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Trecho {
    pub chunk_index: u32,
    pub offset: usize,
    pub length: usize,
}

/// Apelido: o nome de textura do jogo e onde o KTX2 dela está nos chunks.
#[derive(Debug, Clone, Deserialize)]
pub struct Apelido {
    pub source: String,
    pub ktx2_bytes: usize,
    pub chunk_segments: Vec<Trecho>,
}

#[derive(Debug, Deserialize)]
struct SecaoKtx2 {
    /// O Lobby não tem textura em chunk nenhum.
    #[serde(default, alias = "aliases")]
    runtime_assets: Vec<Apelido>,
    chunks: Vec<Chunk>,
}

#[derive(Debug, Deserialize)]
struct Bruto {
    tile: String,
    files: HashMap<String, Arquivo>,
    ktx2: SecaoKtx2,
}

#[derive(Debug, Clone)]
pub struct ManifestoCena {
    /// Caminho absoluto no servidor ("/scenes/21_19/scene.json").
    pub arquivos: HashMap<String, Arquivo>,
    pub apelidos: Vec<Apelido>,
    pub chunks: Vec<Chunk>,
}

/// Nome de arquivo de chunk aceito (o resto do caminho vem de fora).
fn chunk_valido(c: &Chunk) -> bool {
    let hex = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
    c.file
        .strip_prefix("sha256-")
        .and_then(|f| f.strip_suffix(".chunk"))
        .is_some_and(hex)
        && hex(&c.sha256)
}

impl ManifestoCena {
    pub fn ler(onde: &str, bytes: &[u8]) -> Result<Self, Erro> {
        let b: Bruto = json(onde, bytes)?;
        if !b.ktx2.chunks.iter().all(chunk_valido) {
            return Err(Erro::formato(onde, "chunk inválido"));
        }
        let arquivos = b
            .files
            .into_iter()
            .map(|(nome, a)| {
                let caminho = if nome.starts_with('/') {
                    nome
                } else {
                    format!("/scenes/{}/{nome}", b.tile)
                };
                (caminho, a)
            })
            .collect();
        Ok(Self {
            arquivos,
            apelidos: b.ktx2.runtime_assets,
            chunks: b.ktx2.chunks,
        })
    }
}
