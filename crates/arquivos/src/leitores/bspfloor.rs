//! `bspfloor.bin`: grade com as alturas dos pisos desenhados (`editor/world/js/bspfloor.js`).
//! As regras consultam os blocos; aqui se confere o cabeçalho.
use crate::erro::Erro;
use bytes::Bytes;

#[derive(Debug, Clone)]
pub struct PisoBsp {
    pub grade: u16,
    pub camadas_max: u16,
    pub origem: [i32; 2],
    pub espacamento: i32,
    pub dados: Bytes,
}

pub fn abrir(onde: &str, dados: Bytes) -> Result<PisoBsp, Erro> {
    let ruim = |m: &str| Erro::formato(onde, m);
    let u16_em = |i: usize| {
        dados
            .get(i..i + 2)
            .and_then(|b| b.try_into().ok())
            .map(u16::from_le_bytes)
    };
    let i32_em = |i: usize| {
        dados
            .get(i..i + 4)
            .and_then(|b| b.try_into().ok())
            .map(i32::from_le_bytes)
    };
    if dados.get(..4) != Some(b"BSPF") {
        return Err(ruim("sem a marca BSPF"));
    }
    let cortado = || ruim("cabeçalho cortado");
    let (grade, camadas_max) = (
        u16_em(4).ok_or_else(cortado)?,
        u16_em(6).ok_or_else(cortado)?,
    );
    let origem = [
        i32_em(8).ok_or_else(cortado)?,
        i32_em(12).ok_or_else(cortado)?,
    ];
    let espacamento = i32_em(16).ok_or_else(cortado)?;
    if grade == 0 || espacamento <= 0 {
        return Err(ruim("grade inválida"));
    }
    Ok(PisoBsp {
        grade,
        camadas_max,
        origem,
        espacamento,
        dados,
    })
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn cabecalho_curto_da_erro() {
        assert!(abrir("b", Bytes::from_static(b"BSPF\x01")).is_err());
        assert!(abrir("b", Bytes::from_static(b"nada")).is_err());
    }
}
