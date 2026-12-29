//! Cabeçalho KTX2 e PNG. A textura sai pronta para subir à placa: um bloco de bytes por nível.
use crate::erro::Erro;
use bytes::Bytes;

const ID: [u8; 12] = [
    0xab, b'K', b'T', b'X', b' ', b'2', b'0', 0xbb, b'\r', b'\n', 0x1a, b'\n',
];
const LADO_MAXIMO: u32 = 16_384;
/// PNG solto vira RGBA na memória: o maior do jogo é menor que isto (64 MB no pior caso).
const LADO_MAXIMO_PNG: u32 = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Formato {
    Astc4x4,
    Bc7,
    Rgba8,
    /// Um canal (mistura do chão).
    R8,
}

#[derive(Debug, Clone)]
pub struct Textura {
    /// Caminho de origem no jogo (chave do apelido ou do arquivo).
    pub nome: String,
    pub formato: Formato,
    pub srgb: bool,
    pub largura: u32,
    pub altura: u32,
    /// Do maior para o menor. PNG só traz o primeiro (a placa gera os outros se quiser).
    pub niveis: Vec<Bytes>,
}

impl Textura {
    #[must_use]
    pub fn bytes(&self) -> usize {
        self.niveis.iter().map(Bytes::len).sum()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ktx2 {
    pub vk_format: u32,
    pub largura: u32,
    pub altura: u32,
    pub supercompressao: u32,
    pub srgb: bool,
    /// (início, tamanho) de cada nível dentro do arquivo.
    pub niveis: Vec<(usize, usize)>,
}

impl Ktx2 {
    /// Formato que a placa lê direto; `None` é Basis (precisa transcodificar).
    #[must_use]
    pub fn formato(&self) -> Option<Formato> {
        match (self.supercompressao, self.vk_format) {
            (0, 157 | 158) => Some(Formato::Astc4x4),
            (0, 145 | 146) => Some(Formato::Bc7),
            _ => None,
        }
    }
}

fn u32_em(d: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(d.get(i..i + 4)?.try_into().ok()?))
}

fn u64_em(d: &[u8], i: usize) -> Option<usize> {
    usize::try_from(u64::from_le_bytes(d.get(i..i + 8)?.try_into().ok()?)).ok()
}

pub fn ler_ktx2(nome: &str, d: &[u8]) -> Result<Ktx2, Erro> {
    let ruim = |m: &str| Erro::formato(nome, m);
    if d.get(..12) != Some(&ID) {
        return Err(ruim("não é KTX2"));
    }
    let campo = |i| u32_em(d, i).ok_or_else(|| ruim("cabeçalho cortado"));
    let (vk_format, largura, altura) = (campo(12)?, campo(20)?, campo(24)?);
    let (niveis, supercompressao) = (campo(40)?.max(1), campo(44)?);
    if largura == 0 || altura == 0 || largura > LADO_MAXIMO || altura > LADO_MAXIMO || niveis > 15 {
        return Err(ruim("tamanho fora do limite"));
    }
    let niveis = (0..niveis as usize)
        .map(|n| {
            let linha = 80 + n * 24;
            let inicio = u64_em(d, linha).ok_or_else(|| ruim("índice de níveis cortado"))?;
            let tam = u64_em(d, linha + 8).ok_or_else(|| ruim("índice de níveis cortado"))?;
            match inicio.checked_add(tam) {
                Some(fim) if fim <= d.len() => Ok((inicio, tam)),
                _ => Err(ruim("nível fora do arquivo")),
            }
        })
        .collect::<Result<Vec<_>, _>>()?;
    // Função de transferência do descritor: 2 é sRGB.
    let srgb = u32_em(d, 48)
        .and_then(|dfd| d.get(dfd as usize + 14))
        .is_some_and(|t| *t == 2);
    Ok(Ktx2 {
        vk_format,
        largura,
        altura,
        supercompressao,
        srgb,
        niveis,
    })
}

/// KTX2 nativo vira `Textura` sem copiar; Basis é transcodificado para `destino`
/// (`Astc4x4` ou `Bc7`). Função pura, pode ir para outro Worker.
pub fn de_ktx2(nome: &str, dados: &Bytes, destino: Formato) -> Result<Textura, Erro> {
    let k = ler_ktx2(nome, dados)?;
    let (formato, niveis) = match k.formato() {
        Some(formato) => {
            let niveis = k
                .niveis
                .iter()
                .map(|&(i, t)| dados.slice(i..i + t))
                .collect();
            (formato, niveis)
        }
        None => (destino, transcodificar(nome, dados, destino)?),
    };
    for (n, nivel) in niveis.iter().enumerate() {
        let lado = |l: u32| (l >> n).max(1).div_ceil(4) as usize;
        if nivel.len() != lado(k.largura) * lado(k.altura) * 16 {
            return Err(Erro::formato(nome, format!("nível {n} com tamanho errado")));
        }
    }
    Ok(Textura {
        nome: nome.to_string(),
        formato,
        srgb: k.srgb,
        largura: k.largura,
        altura: k.altura,
        niveis,
    })
}

fn transcodificar(nome: &str, dados: &[u8], destino: Formato) -> Result<Vec<Bytes>, Erro> {
    let alvo = match destino {
        Formato::Astc4x4 => basisu::TargetFormat::Astc4x4Rgba,
        Formato::Bc7 => basisu::TargetFormat::Bc7Rgba,
        Formato::Rgba8 | Formato::R8 => return Err(Erro::formato(nome, "destino sem blocos")),
    };
    let ruim = |e: basisu::Error| Erro::formato(nome, format!("{e:?}"));
    let t = basisu::Transcoder::new(dados).map_err(ruim)?;
    (0..t.level_count())
        .map(|n| {
            t.transcode(n, alvo, basisu::DecodeFlags::NONE)
                .map(Bytes::from)
                .map_err(ruim)
        })
        .collect()
}

/// Decodifica PNG para RGBA8 (ou só o canal vermelho). Função pura, pode ir para outro Worker.
pub fn de_png(nome: &str, dados: &[u8], so_vermelho: bool, srgb: bool) -> Result<Textura, Erro> {
    let ruim = |e: png::DecodingError| Erro::formato(nome, e);
    let mut d = png::Decoder::new(std::io::Cursor::new(dados));
    d.set_transformations(png::Transformations::normalize_to_color8());
    let mut leitor = d.read_info().map_err(ruim)?;
    let (l, a) = leitor.info().size();
    if l > LADO_MAXIMO_PNG || a > LADO_MAXIMO_PNG {
        return Err(Erro::formato(nome, "imagem grande demais"));
    }
    let tamanho = leitor
        .output_buffer_size()
        .ok_or_else(|| Erro::formato(nome, "imagem grande demais"))?;
    let mut px = vec![0; tamanho];
    let info = leitor.next_frame(&mut px).map_err(ruim)?;
    px.truncate(info.buffer_size());
    let canais = info.color_type.samples();
    let saida: Vec<u8> = if so_vermelho {
        px.chunks_exact(canais).map(|p| p[0]).collect()
    } else if canais == 4 {
        px
    } else {
        px.chunks_exact(canais)
            .flat_map(|p| match *p {
                [c] => [c, c, c, 255],
                [c, a] => [c, c, c, a],
                _ => [p[0], p[1], p[2], 255],
            })
            .collect()
    };
    Ok(Textura {
        nome: nome.to_string(),
        formato: if so_vermelho {
            Formato::R8
        } else {
            Formato::Rgba8
        },
        srgb,
        largura: info.width,
        altura: info.height,
        niveis: vec![saida.into()],
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
pub mod testes {
    use super::*;

    /// KTX2 ASTC 4x4 mínimo, com um nível por item de `tamanhos`.
    pub fn ktx2_de_teste(vk: u32, lado: u32, tamanhos: &[usize]) -> Vec<u8> {
        let mut d = ID.to_vec();
        for v in [vk, 1, lado, lado, 0, 0, 1, tamanhos.len() as u32, 0] {
            d.extend(v.to_le_bytes());
        }
        let dfd = 80 + tamanhos.len() * 24;
        for v in [dfd as u32, 16, 0, 0] {
            d.extend(v.to_le_bytes());
        }
        d.extend([0; 16]);
        let mut inicio = dfd + 16;
        for t in tamanhos {
            for v in [inicio as u64, *t as u64, *t as u64] {
                d.extend(v.to_le_bytes());
            }
            inicio += t;
        }
        let mut bloco = [0u8; 16];
        bloco[14] = 2;
        d.extend(bloco);
        d.extend(vec![7; tamanhos.iter().sum()]);
        d
    }

    #[test]
    fn le_astc_sem_copiar_e_recusa_lixo() {
        let d = Bytes::from(ktx2_de_teste(158, 8, &[64, 16, 16, 16]));
        let t = de_ktx2("x", &d, Formato::Bc7).unwrap();
        assert_eq!(
            (t.formato, t.largura, t.niveis.len(), t.srgb),
            (Formato::Astc4x4, 8, 4, true)
        );
        assert_eq!(t.bytes(), 112);
        assert!(de_ktx2("x", &d.slice(..90), Formato::Bc7).is_err());
        assert!(de_ktx2("x", &Bytes::from_static(b"oi"), Formato::Bc7).is_err());
        let basis = Bytes::from(ktx2_de_teste(0, 8, &[64]));
        assert!(
            de_ktx2("x", &basis, Formato::Bc7).is_err(),
            "Basis inválido"
        );
    }

    #[test]
    fn png_cinza_vira_rgba_ou_r8() {
        let mut d = Vec::new();
        let mut e = png::Encoder::new(&mut d, 2, 1);
        e.set_color(png::ColorType::Grayscale);
        let mut w = e.write_header().unwrap();
        w.write_image_data(&[10, 200]).unwrap();
        drop(w);
        let t = de_png("g", &d, false, true).unwrap();
        assert_eq!(&t.niveis[0][..], &[10, 10, 10, 255, 200, 200, 200, 255]);
        assert_eq!(
            &de_png("g", &d, true, false).unwrap().niveis[0][..],
            &[10, 200]
        );
        assert!(de_png("g", &d[..20], false, true).is_err());
    }

    #[test]
    fn png_gigante_e_recusado_antes_de_alocar() {
        let mut d = Vec::new();
        let mut e = png::Encoder::new(&mut d, 16_384, 16_384);
        e.set_color(png::ColorType::Rgba);
        let mut w = e.write_header().unwrap();
        // Só o cabeçalho importa: a recusa vem antes de ler os pontos.
        w.write_chunk(png::chunk::IDAT, &[]).unwrap();
        drop(w);
        let erro = de_png("grande", &d, false, true).unwrap_err();
        assert!(erro.to_string().contains("grande demais"), "{erro}");
    }
}
