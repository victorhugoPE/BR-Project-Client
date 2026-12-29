//! Leitor de KTX2 já em blocos nativos (ASTC 4x4 e BC7), sem supercompressão:
//! o formato dos pacotes do cliente anterior (`js/streamer/native-ktx2.js`).

/// Bytes de um bloco 4x4 em ASTC 4x4 e em BC7.
pub const BYTES_POR_BLOCO: usize = 16;
pub const LADO_DO_BLOCO: u32 = 4;

const IDENTIFICADOR: [u8; 12] = [
    0xAB, b'K', b'T', b'X', b' ', b'2', b'0', 0xBB, b'\r', b'\n', 0x1A, b'\n',
];
const FIM_DO_CABECALHO: usize = 80;
const BYTES_POR_NIVEL: usize = 24;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Familia {
    Astc4x4,
    Bc7,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Formato {
    pub familia: Familia,
    pub srgb: bool,
}

impl Formato {
    #[must_use]
    pub fn de_vk(vk: u32) -> Option<Self> {
        let (familia, srgb) = match vk {
            157 => (Familia::Astc4x4, false),
            158 => (Familia::Astc4x4, true),
            145 => (Familia::Bc7, false),
            146 => (Familia::Bc7, true),
            _ => return None,
        };
        Some(Self { familia, srgb })
    }

    #[must_use]
    pub fn vk(self) -> u32 {
        match (self.familia, self.srgb) {
            (Familia::Astc4x4, false) => 157,
            (Familia::Astc4x4, true) => 158,
            (Familia::Bc7, false) => 145,
            (Familia::Bc7, true) => 146,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ErroKtx2 {
    #[error("não é um arquivo KTX2")]
    Identificador,
    #[error("arquivo KTX2 cortado")]
    Cortado,
    #[error("formato VK {0} não é ASTC 4x4 nem BC7")]
    Formato(u32),
    #[error("KTX2 com supercompressão {0}; só 0 é aceito")]
    Supercompressao(u32),
    #[error("KTX2 não é uma textura 2D simples")]
    NaoE2d,
    #[error("tamanho {largura}x{altura} não é múltiplo de 4")]
    Tamanho { largura: u32, altura: u32 },
    #[error("nível {0} do KTX2 com tamanho errado")]
    Nivel(usize),
}

#[derive(Debug)]
pub struct Ktx2<'a> {
    pub formato: Formato,
    pub largura: u32,
    pub altura: u32,
    /// Do maior para o menor.
    pub niveis: Vec<&'a [u8]>,
}

/// Lado, em pixels, do nível `n` de um lado `base`.
#[must_use]
pub fn lado_do_nivel(base: u32, n: u32) -> u32 {
    base.checked_shr(n).unwrap_or(0).max(1)
}

/// Bytes de um nível em blocos 4x4.
#[must_use]
pub fn bytes_do_nivel(largura: u32, altura: u32) -> usize {
    largura.div_ceil(LADO_DO_BLOCO) as usize
        * altura.div_ceil(LADO_DO_BLOCO) as usize
        * BYTES_POR_BLOCO
}

pub fn ler(dados: &[u8]) -> Result<Ktx2<'_>, ErroKtx2> {
    if dados.get(..12) != Some(&IDENTIFICADOR[..]) {
        return Err(ErroKtx2::Identificador);
    }
    let u32_em = |i: usize| -> Result<u32, ErroKtx2> {
        dados
            .get(i..i + 4)
            .and_then(|b| b.try_into().ok())
            .map(u32::from_le_bytes)
            .ok_or(ErroKtx2::Cortado)
    };
    let u64_em = |i: usize| -> Result<usize, ErroKtx2> {
        dados
            .get(i..i + 8)
            .and_then(|b| b.try_into().ok())
            .map(u64::from_le_bytes)
            .and_then(|v| usize::try_from(v).ok())
            .ok_or(ErroKtx2::Cortado)
    };

    let vk = u32_em(12)?;
    let (largura, altura, fundo) = (u32_em(20)?, u32_em(24)?, u32_em(28)?);
    let (camadas, faces) = (u32_em(32)?, u32_em(36)?);
    let quantos = u32_em(40)?.max(1);
    let supercompressao = u32_em(44)?;

    let formato = Formato::de_vk(vk).ok_or(ErroKtx2::Formato(vk))?;
    if supercompressao != 0 {
        return Err(ErroKtx2::Supercompressao(supercompressao));
    }
    if fundo > 0 || camadas > 1 || faces != 1 || largura == 0 || altura == 0 {
        return Err(ErroKtx2::NaoE2d);
    }
    if !largura.is_multiple_of(LADO_DO_BLOCO) || !altura.is_multiple_of(LADO_DO_BLOCO) {
        return Err(ErroKtx2::Tamanho { largura, altura });
    }
    if quantos > largura.max(altura).ilog2() + 1 {
        return Err(ErroKtx2::Cortado);
    }

    let mut niveis = Vec::with_capacity(quantos as usize);
    for n in 0..quantos {
        let entrada = FIM_DO_CABECALHO + n as usize * BYTES_POR_NIVEL;
        let inicio = u64_em(entrada)?;
        let tamanho = u64_em(entrada + 8)?;
        if tamanho != bytes_do_nivel(lado_do_nivel(largura, n), lado_do_nivel(altura, n)) {
            return Err(ErroKtx2::Nivel(n as usize));
        }
        let fim = inicio.checked_add(tamanho).ok_or(ErroKtx2::Cortado)?;
        niveis.push(dados.get(inicio..fim).ok_or(ErroKtx2::Cortado)?);
    }
    Ok(Ktx2 {
        formato,
        largura,
        altura,
        niveis,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod testes {
    use super::*;
    use crate::sintetica;

    const ASTC: Formato = Formato {
        familia: Familia::Astc4x4,
        srgb: true,
    };

    #[test]
    fn le_todos_os_niveis() {
        let bytes = sintetica::ktx2_xadrez(ASTC, 64);
        let k = ler(&bytes).unwrap();
        assert_eq!((k.formato, k.largura, k.altura), (ASTC, 64, 64));
        let tamanhos: Vec<usize> = k.niveis.iter().map(|n| n.len()).collect();
        assert_eq!(tamanhos, [4096, 1024, 256, 64, 16, 16, 16]);
    }

    fn com(campo: usize, valor: u32) -> Vec<u8> {
        let mut bytes = sintetica::ktx2_xadrez(ASTC, 16);
        bytes[campo..campo + 4].copy_from_slice(&valor.to_le_bytes());
        bytes
    }

    #[test]
    fn recusa_o_que_nao_sobe_direto() {
        assert_eq!(ler(b"PNG").unwrap_err(), ErroKtx2::Identificador);
        assert_eq!(ler(&com(12, 37)).unwrap_err(), ErroKtx2::Formato(37));
        assert_eq!(ler(&com(44, 2)).unwrap_err(), ErroKtx2::Supercompressao(2));
        assert_eq!(ler(&com(36, 6)).unwrap_err(), ErroKtx2::NaoE2d);
        assert_eq!(
            ler(&com(20, 18)).unwrap_err(),
            ErroKtx2::Tamanho {
                largura: 18,
                altura: 16
            }
        );
        assert_eq!(ler(&com(40, 30)).unwrap_err(), ErroKtx2::Cortado);
    }

    #[test]
    fn arquivo_cortado_nao_estoura() {
        let bytes = sintetica::ktx2_xadrez(ASTC, 16);
        for n in 0..bytes.len() {
            assert!(ler(&bytes[..n]).is_err(), "aceitou {n} bytes");
        }
    }

    /// Arquivos de verdade do cliente anterior: `cliente anterior=<pasta> cargo test -p placa -- --ignored`.
    #[test]
    #[ignore = "lê arquivos do jogo, fora do repositório"]
    fn le_os_pacotes_do_referencia() {
        let raiz = std::env::var("DADOS_DO_JOGO")
            .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into());
        for perfil in ["astc", "bc7"] {
            for nome in ["ring-ground", "lightmap/g0p2"] {
                let caminho = format!("{raiz}/assets/world/17_21/{nome}.{perfil}.ktx2");
                let bytes = std::fs::read(&caminho).unwrap();
                let k = ler(&bytes).unwrap_or_else(|e| panic!("{caminho}: {e}"));
                println!(
                    "{nome}.{perfil}: {:?} {}x{} {} níveis",
                    k.formato,
                    k.largura,
                    k.altura,
                    k.niveis.len()
                );
            }
        }
    }
}
