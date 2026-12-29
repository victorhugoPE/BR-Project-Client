//! O pedaço de glTF que o cliente anterior usa (malhas, materiais, esqueleto e animação, com os dados
//! em `.bin` à parte), convertido para `contratos::modelo::Modelo`.
mod bruto;
#[cfg(test)]
mod testes;

use crate::erro::{Erro, json};
use bruto::{Documento, Leitura};
use bytes::Bytes;
use contratos::modelo::{Modelo, Valores};

/// URIs dos buffers externos, para baixar antes de `ler`.
pub fn buffers_de(onde: &str, texto: &[u8]) -> Result<Vec<String>, Erro> {
    let d: Documento = json(onde, texto)?;
    d.buffers
        .into_iter()
        .map(|b| match b.uri {
            Some(u) if !u.starts_with("data:") => Ok(u),
            _ => Err(Erro::formato(onde, "só buffer em arquivo à parte")),
        })
        .collect()
}

/// `buffers` na mesma ordem de `buffers_de`; `pasta` é a do glTF no servidor, e é com ela que
/// `Material::textura` vira o nome completo da textura. Função pura.
pub fn ler(onde: &str, texto: &[u8], buffers: &[Bytes], pasta: &str) -> Result<Modelo, Erro> {
    Leitura {
        onde,
        d: json(onde, texto)?,
        buffers,
        pasta,
    }
    .montar()
}

/// Tamanho aproximado de geometria e animação.
#[must_use]
pub fn bytes_de(m: &Modelo) -> usize {
    let geometria: usize = m
        .primitivas
        .iter()
        .map(|p| {
            (p.posicoes.len() + p.normais.len()) * 12
                + (p.uvs.len() + p.uvs_luz.len()) * 8
                + p.ossos.len() * 8
                + p.pesos.len() * 16
                + p.indices.len() * 4
        })
        .sum();
    let animacao: usize = m
        .animacoes
        .iter()
        .flat_map(|a| &a.canais)
        .map(|c| {
            c.tempos.len() * 4
                + match &c.valores {
                    Valores::Posicao(v) | Valores::Escala(v) => v.len() * 12,
                    Valores::Giro(v) => v.len() * 16,
                }
        })
        .sum();
    geometria + animacao
}

#[must_use]
pub fn vertices_de(m: &Modelo) -> usize {
    m.primitivas.iter().map(|p| p.posicoes.len()).sum()
}
