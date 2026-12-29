//! Descompressão zstd. Função pura, pode rodar em outro Worker.
use crate::erro::Erro;
use std::io::Read;

/// Descomprime no máximo `teto` bytes.
pub fn abrir(onde: &str, dados: &[u8], teto: usize) -> Result<Vec<u8>, Erro> {
    let ruim = |m: String| Erro::formato(onde, m);
    let leitor = ruzstd::decoding::StreamingDecoder::new(dados).map_err(|e| ruim(e.to_string()))?;
    let mut saida = Vec::new();
    leitor
        .take(teto as u64 + 1)
        .read_to_end(&mut saida)
        .map_err(|e| ruim(e.to_string()))?;
    if saida.len() > teto {
        return Err(ruim(format!("passa de {teto} bytes")));
    }
    Ok(saida)
}

/// Abre um quadro só, acrescentando a `saida`, e deixa `dados` no começo do seguinte.
pub fn abrir_quadro(
    onde: &str,
    dados: &mut &[u8],
    teto: usize,
    saida: &mut Vec<u8>,
) -> Result<(), Erro> {
    let ruim = |m: String| Erro::formato(onde, m);
    let antes = saida.len();
    let leitor = ruzstd::decoding::StreamingDecoder::new(dados).map_err(|e| ruim(e.to_string()))?;
    leitor
        .take(teto as u64 + 1)
        .read_to_end(saida)
        .map_err(|e| ruim(e.to_string()))?;
    if saida.len() - antes > teto {
        return Err(ruim(format!("passa de {teto} bytes")));
    }
    Ok(())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn lixo_da_erro_e_nao_panico() {
        assert!(abrir("z", b"nada disso", 100).is_err());
        assert!(abrir("z", &[0x28, 0xb5, 0x2f, 0xfd, 0, 0], 100).is_err());
    }
}
