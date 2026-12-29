//! Sobe `Imagem` para a placa, sozinha ou em pilha (array), e gera os níveis que faltam.
use crate::entrada::{Formato, Imagem};
use std::borrow::Cow;

/// Bytes por linha de blocos (ou de pontos) e número de linhas de um nível.
#[must_use]
pub fn linhas(formato: Formato, largura: u32, altura: u32) -> (u32, u32) {
    match formato {
        Formato::Astc4x4 | Formato::Bc7 => (largura.div_ceil(4) * 16, altura.div_ceil(4)),
        Formato::Rgba8 => (largura * 4, altura),
        Formato::R8 => (largura, altura),
    }
}

#[must_use]
pub fn formato_wgpu(formato: Formato, srgb: bool) -> wgpu::TextureFormat {
    use wgpu::{AstcBlock, AstcChannel, TextureFormat as T};
    match (formato, srgb) {
        (Formato::Bc7, false) => T::Bc7RgbaUnorm,
        (Formato::Bc7, true) => T::Bc7RgbaUnormSrgb,
        (Formato::Astc4x4, srgb) => T::Astc {
            block: AstcBlock::B4x4,
            channel: if srgb {
                AstcChannel::UnormSrgb
            } else {
                AstcChannel::Unorm
            },
        },
        (Formato::Rgba8, false) => T::Rgba8Unorm,
        (Formato::Rgba8, true) => T::Rgba8UnormSrgb,
        (Formato::R8, _) => T::R8Unorm,
    }
}

fn para_linear(v: u8) -> f32 {
    let c = f32::from(v) / 255.0;
    if c <= 0.040_45 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

fn para_srgb(c: f32) -> u8 {
    let v = if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    };
    (v * 255.0).round().clamp(0.0, 255.0) as u8
}

/// Metade do nível, média de 2x2. Em sRGB a média é feita em linear (menos o alfa).
#[must_use]
pub fn reduzir(dados: &[u8], largura: u32, altura: u32, canais: usize, srgb: bool) -> Vec<u8> {
    let (l, a) = ((largura / 2).max(1), (altura / 2).max(1));
    let tabela: Vec<f32> = (0..=255u8).map(para_linear).collect();
    let mut saida = vec![0u8; l as usize * a as usize * canais];
    for y in 0..a as usize {
        for x in 0..l as usize {
            for c in 0..canais {
                let cor = srgb && c < 3 && canais == 4;
                let mut soma = 0.0;
                for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                    let px = (x * 2 + dx).min(largura as usize - 1);
                    let py = (y * 2 + dy).min(altura as usize - 1);
                    let v = dados[(py * largura as usize + px) * canais + c];
                    soma += if cor {
                        tabela[v as usize]
                    } else {
                        f32::from(v)
                    };
                }
                saida[(y * l as usize + x) * canais + c] = if cor {
                    para_srgb(soma / 4.0)
                } else {
                    (soma / 4.0).round() as u8
                };
            }
        }
    }
    saida
}

/// Níveis prontos para subir: os do arquivo ou, para pontos soltos com um nível só, a cadeia inteira.
#[must_use]
pub fn niveis(imagem: &Imagem) -> Vec<Cow<'_, [u8]>> {
    let canais = match imagem.formato {
        Formato::Rgba8 => 4,
        Formato::R8 => 1,
        _ => 0,
    };
    if canais == 0 || imagem.niveis.len() > 1 {
        return imagem
            .niveis
            .iter()
            .map(|n| Cow::Borrowed(&n[..]))
            .collect();
    }
    let mut saida: Vec<Cow<'_, [u8]>> = imagem
        .niveis
        .iter()
        .map(|n| Cow::Borrowed(&n[..]))
        .collect();
    let (mut l, mut a) = (imagem.largura, imagem.altura);
    while (l > 1 || a > 1) && !saida.is_empty() {
        let menor = saida
            .last()
            .map(|n| reduzir(n, l, a, canais, imagem.srgb))
            .unwrap_or_default();
        (l, a) = ((l / 2).max(1), (a / 2).max(1));
        saida.push(Cow::Owned(menor));
    }
    saida
}

/// O que duas imagens precisam ter em comum para morar na mesma pilha.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Molde {
    pub formato: Formato,
    pub srgb: bool,
    pub largura: u32,
    pub altura: u32,
    pub niveis: u32,
}

impl Molde {
    #[must_use]
    pub fn de(i: &Imagem) -> Self {
        let soltos = matches!(i.formato, Formato::Rgba8 | Formato::R8) && i.niveis.len() == 1;
        Self {
            formato: i.formato,
            srgb: i.srgb,
            largura: i.largura,
            altura: i.altura,
            niveis: if soltos {
                i.largura.max(i.altura).ilog2() + 1
            } else {
                i.niveis.len() as u32
            },
        }
    }

    /// Memória de vídeo de uma camada.
    #[must_use]
    pub fn bytes(&self) -> usize {
        (0..self.niveis)
            .map(|n| {
                let (b, l) = linhas(
                    self.formato,
                    (self.largura >> n).max(1),
                    (self.altura >> n).max(1),
                );
                b as usize * l as usize
            })
            .sum()
    }
}

/// Os níveis de `imagem` para uma camada de `molde`, repetindo-a lado a lado quando é menor
/// (copia os blocos: serve para ASTC e BC7 sem tocar nos pontos; quem lê divide o UV pela
/// repetição). `None` se o formato não bate ou o molde não é múltiplo dela.
#[must_use]
pub fn ladrilhar(imagem: &Imagem, molde: Molde) -> Option<Vec<Vec<u8>>> {
    let (l, a) = (imagem.largura.max(1), imagem.altura.max(1));
    if imagem.formato != molde.formato
        || imagem.srgb != molde.srgb
        || !molde.largura.is_multiple_of(l)
        || !molde.altura.is_multiple_of(a)
    {
        return None;
    }
    let origem = niveis(imagem);
    if origem.is_empty() {
        return None;
    }
    (0..molde.niveis)
        .map(|n| {
            let k = (n as usize).min(origem.len() - 1);
            let (bytes, linhas_o) = linhas(molde.formato, (l >> k).max(1), (a >> k).max(1));
            let (largo, alto) = linhas(
                molde.formato,
                (molde.largura >> n).max(1),
                (molde.altura >> n).max(1),
            );
            let dados = origem[k].get(..bytes as usize * linhas_o as usize)?;
            let mut saida = Vec::with_capacity(largo as usize * alto as usize);
            for y in 0..alto {
                let inicio = (y % linhas_o) as usize * bytes as usize;
                let linha = &dados[inicio..inicio + bytes as usize];
                let mut falta = largo as usize;
                while falta > 0 {
                    let n = falta.min(linha.len());
                    saida.extend_from_slice(&linha[..n]);
                    falta -= n;
                }
            }
            Some(saida)
        })
        .collect()
}

/// Pilha de imagens do mesmo molde.
pub struct Pilha {
    pub textura: placa::Dono<wgpu::Texture>,
    pub vista: wgpu::TextureView,
    pub molde: Molde,
    pub bytes: usize,
}

/// Separa uma imagem de pontos soltos com `quantos` quadros, um embaixo do outro.
#[must_use]
pub fn fatiar(folha: &Imagem, quantos: u32) -> Option<Vec<Imagem>> {
    let dados = folha.niveis.first()?;
    let canais = match folha.formato {
        Formato::Rgba8 => 4,
        Formato::R8 => 1,
        _ => return None,
    };
    let altura = folha.altura / quantos.max(1);
    if altura == 0 || !folha.altura.is_multiple_of(quantos) {
        return None;
    }
    let passo = folha.largura as usize * altura as usize * canais;
    (0..quantos as usize)
        .map(|i| {
            let fatia = i * passo..(i + 1) * passo;
            (fatia.end <= dados.len()).then(|| Imagem {
                altura,
                niveis: vec![dados.slice(fatia)],
                ..folha.clone()
            })
        })
        .collect()
}

impl Pilha {
    /// Uma camada por quadro de [`fatiar`].
    pub fn de_quadros(placa: &placa::Placa, folha: &Imagem, quantos: u32) -> Option<Self> {
        let quadros = fatiar(folha, quantos)?;
        let pilha = Self::nova(&placa.device, Molde::de(quadros.first()?), quantos);
        for (camada, q) in (0..).zip(&quadros) {
            pilha.enviar(&placa.queue, camada, q);
        }
        Some(pilha)
    }

    pub fn nova(device: &wgpu::Device, molde: Molde, camadas: u32) -> Self {
        let camadas = camadas.max(1);
        let textura = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("pilha"),
            size: wgpu::Extent3d {
                width: molde.largura,
                height: molde.altura,
                depth_or_array_layers: camadas,
            },
            mip_level_count: molde.niveis,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: formato_wgpu(molde.formato, molde.srgb),
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let vista = textura.create_view(&wgpu::TextureViewDescriptor {
            dimension: Some(wgpu::TextureViewDimension::D2Array),
            ..Default::default()
        });
        Self {
            textura: textura.into(),
            vista,
            molde,
            bytes: molde.bytes() * camadas as usize,
        }
    }

    /// Sobe uma camada; devolve os bytes enviados. Níveis que não batem são ignorados.
    pub fn enviar(&self, queue: &wgpu::Queue, camada: u32, imagem: &Imagem) -> usize {
        let mut enviados = 0;
        for (n, dados) in (0..self.molde.niveis).zip(niveis(imagem)) {
            let (_, quantas) = linhas(
                self.molde.formato,
                (self.molde.largura >> n).max(1),
                (self.molde.altura >> n).max(1),
            );
            let bytes = self.enviar_faixa(queue, camada, n, &dados, 0, quantas);
            if bytes == 0 {
                log::warn!("textura com nível {n} curto");
                break;
            }
            enviados += bytes;
        }
        enviados
    }

    /// Sobe `quantas` linhas (de blocos, nos comprimidos) do nível `n`, a partir de `linha`;
    /// `dados` é o nível inteiro. Devolve os bytes enviados.
    pub fn enviar_faixa(
        &self,
        queue: &wgpu::Queue,
        camada: u32,
        n: u32,
        dados: &[u8],
        linha: u32,
        quantas: u32,
    ) -> usize {
        let l = (self.molde.largura >> n).max(1);
        let a = (self.molde.altura >> n).max(1);
        let (por_linha, _) = linhas(self.molde.formato, l, a);
        let inicio = linha as usize * por_linha as usize;
        let fim = inicio + quantas as usize * por_linha as usize;
        let Some(faixa) = dados.get(inicio..fim) else {
            return 0;
        };
        let bloco = if matches!(self.molde.formato, Formato::Astc4x4 | Formato::Bc7) {
            4
        } else {
            1
        };
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.textura,
                mip_level: n,
                origin: wgpu::Origin3d {
                    x: 0,
                    y: linha * bloco,
                    z: camada,
                },
                aspect: wgpu::TextureAspect::All,
            },
            faixa,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(por_linha),
                rows_per_image: Some(quantas),
            },
            wgpu::Extent3d {
                width: l.next_multiple_of(bloco),
                height: (quantas * bloco).min(a.next_multiple_of(bloco) - linha * bloco),
                depth_or_array_layers: 1,
            },
        );
        faixa.len()
    }

    pub fn unica(device: &wgpu::Device, queue: &wgpu::Queue, imagem: &Imagem) -> Self {
        let p = Self::nova(device, Molde::de(imagem), 1);
        p.enviar(queue, 0, imagem);
        p
    }
}

/// Um ponto de cor lisa, para quando a textura falta.
#[must_use]
pub fn lisa(rgba: [u8; 4]) -> Imagem {
    Imagem {
        formato: Formato::Rgba8,
        srgb: true,
        largura: 4,
        altura: 4,
        niveis: vec![rgba.repeat(16).into()],
    }
}

#[cfg(test)]
mod testes {
    #![allow(clippy::unwrap_used)]
    use super::*;

    #[test]
    fn a_folha_vira_quadros() -> Result<(), &'static str> {
        let folha = |altura: u32| Imagem {
            formato: Formato::Rgba8,
            srgb: true,
            largura: 2,
            altura,
            niveis: vec![(0..altura * 8).map(|i| (i / 8) as u8).collect()],
        };
        let q = fatiar(&folha(16), 8).ok_or("não fatiou")?;
        assert_eq!((q.len(), q[0].altura), (8, 2));
        assert_eq!((q[0].niveis[0][0], q[7].niveis[0][0]), (0, 14));
        assert!(fatiar(&folha(15), 8).is_none());
        Ok(())
    }

    #[test]
    fn cadeia_de_niveis() {
        let i = lisa([10, 200, 30, 255]);
        let n = niveis(&i);
        assert_eq!(n.iter().map(|n| n.len()).collect::<Vec<_>>(), [64, 16, 4]);
        assert_eq!(&n[2][..], &[10, 200, 30, 255]);
        assert_eq!(Molde::de(&i).bytes(), 84);
    }

    #[test]
    fn media_em_linear() {
        let preto_branco = [0, 0, 0, 255, 255, 255, 255, 255];
        assert_eq!(reduzir(&preto_branco, 2, 1, 4, true)[0], 188);
        assert_eq!(reduzir(&preto_branco, 2, 1, 4, false)[0], 128);
    }

    #[test]
    fn ladrilha_sem_reamostrar() {
        let mut pontos = lisa([0; 4]);
        pontos.niveis = vec![(0..64u8).collect::<Vec<_>>().into()];
        pontos.srgb = false;
        let mut molde = Molde::de(&pontos);
        (molde.largura, molde.altura, molde.niveis) = (8, 8, 4);
        let n = ladrilhar(&pontos, molde).unwrap();
        // Nível 0: as linhas do original repetidas na largura e na altura.
        assert_eq!(n[0].len(), 8 * 8 * 4);
        assert_eq!(&n[0][..16], &(0..16u8).collect::<Vec<_>>()[..]);
        assert_eq!(&n[0][16..32], &n[0][..16]);
        assert_eq!(&n[0][4 * 32..5 * 32], &n[0][..32]);
        // O último nível é o último do original.
        assert_eq!(n[3], niveis(&pontos)[2].to_vec());
    }

    #[test]
    fn blocos_comprimidos() {
        assert_eq!(linhas(Formato::Astc4x4, 256, 256), (1024, 64));
        assert_eq!(linhas(Formato::Bc7, 2, 2), (16, 1));
    }
}
