//! Imagens na placa, pelo nome que o material usa; sobem aos poucos.
use crate::entrada::{FormatoDeImagem, Imagem};
use placa::{Dono, Placa, wgpu};
use std::collections::{HashMap, VecDeque};

struct Pronta {
    vista: wgpu::TextureView,
    _textura: Dono<wgpu::Texture>,
    bytes: usize,
    usada_em: f32,
    tamanho: (u32, u32),
}

#[derive(Default)]
pub struct Texturas {
    prontas: HashMap<String, Pronta>,
    fila: VecDeque<(String, Imagem)>,
    pub bytes: usize,
    varrida_em: f32,
}

/// De quanto em quanto tempo procurar o que soltar.
const VARRER_A_CADA_S: f32 = 1.0;

/// Média de 2x2 para um nível RGBA8.
fn metade(pontos: &[u8], largura: u32, altura: u32) -> (Vec<u8>, u32, u32) {
    let (l, a) = ((largura / 2).max(1), (altura / 2).max(1));
    let em = |x: u32, y: u32, c: u32| {
        let (x, y) = (x.min(largura - 1), y.min(altura - 1));
        u32::from(pontos[((y * largura + x) * 4 + c) as usize])
    };
    let mut saida = Vec::with_capacity((l * a * 4) as usize);
    for y in 0..a {
        for x in 0..l {
            for c in 0..4 {
                let soma = em(2 * x, 2 * y, c)
                    + em(2 * x + 1, 2 * y, c)
                    + em(2 * x, 2 * y + 1, c)
                    + em(2 * x + 1, 2 * y + 1, c);
                saida.push(((soma + 2) / 4) as u8);
            }
        }
    }
    (saida, l, a)
}

fn completar_mips(mut imagem: Imagem) -> Imagem {
    let (mut l, mut a) = (imagem.largura, imagem.altura);
    let tamanho = l as usize * a as usize * 4;
    if imagem.formato != FormatoDeImagem::Rgba8
        || imagem.niveis.len() != 1
        || imagem.niveis[0].len() != tamanho
    {
        return imagem;
    }
    while l > 1 || a > 1 {
        let ultimo = imagem.niveis.len() - 1;
        let (nivel, nl, na) = metade(&imagem.niveis[ultimo], l, a);
        imagem.niveis.push(nivel);
        (l, a) = (nl, na);
    }
    imagem
}

fn formato(f: FormatoDeImagem, srgb: bool) -> wgpu::TextureFormat {
    use wgpu::{AstcBlock, AstcChannel, TextureFormat as T};
    match (f, srgb) {
        (FormatoDeImagem::Rgba8, true) => T::Rgba8UnormSrgb,
        (FormatoDeImagem::Rgba8, false) => T::Rgba8Unorm,
        (FormatoDeImagem::Bc7, true) => T::Bc7RgbaUnormSrgb,
        (FormatoDeImagem::Bc7, false) => T::Bc7RgbaUnorm,
        (FormatoDeImagem::Astc4x4, srgb) => T::Astc {
            block: AstcBlock::B4x4,
            channel: if srgb {
                AstcChannel::UnormSrgb
            } else {
                AstcChannel::Unorm
            },
        },
    }
}

/// `None` se a placa não lê o formato ou a imagem está incompleta.
pub fn subir(
    placa: &Placa,
    rotulo: &str,
    imagem: &Imagem,
) -> Option<(Dono<wgpu::Texture>, wgpu::TextureView)> {
    let cap = placa.capacidades();
    let bloco = match imagem.formato {
        FormatoDeImagem::Astc4x4 if cap.astc => 4,
        FormatoDeImagem::Bc7 if cap.bc => 4,
        FormatoDeImagem::Rgba8 => 1,
        _ => return None,
    };
    let limite = placa.device.limits().max_texture_dimension_2d;
    let (l, a) = (imagem.largura, imagem.altura);
    if l == 0 || a == 0 || l > limite || a > limite || l % bloco != 0 || a % bloco != 0 {
        return None;
    }
    let bytes_por_bloco = if bloco == 4 { 16 } else { 4 };
    let medida = |n: u32| {
        let (l, a) = ((l >> n).max(1), (a >> n).max(1));
        (l.div_ceil(bloco), a.div_ceil(bloco))
    };
    let maximo = l.max(a).ilog2() + 1;
    let niveis: Vec<&Vec<u8>> = imagem
        .niveis
        .iter()
        .take(maximo as usize)
        .enumerate()
        .take_while(|(n, dados)| {
            let (x, y) = medida(*n as u32);
            dados.len() == (x * y * bytes_por_bloco) as usize
        })
        .map(|(_, d)| d)
        .collect();
    if niveis.is_empty() {
        return None;
    }
    let textura = placa.device.create_texture(&wgpu::TextureDescriptor {
        label: Some(rotulo),
        size: wgpu::Extent3d {
            width: l,
            height: a,
            depth_or_array_layers: 1,
        },
        mip_level_count: niveis.len() as u32,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: formato(imagem.formato, imagem.srgb),
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
        texture_binding_view_dimension: None,
    });
    for (n, dados) in (0u32..).zip(niveis) {
        let (x, y) = medida(n);
        placa.queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &textura,
                mip_level: n,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            dados,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(x * bytes_por_bloco),
                rows_per_image: Some(y),
            },
            wgpu::Extent3d {
                width: x * bloco,
                height: y * bloco,
                depth_or_array_layers: 1,
            },
        );
    }
    let vista = textura.create_view(&Default::default());
    Some((textura.into(), vista))
}

impl Texturas {
    pub fn registrar(&mut self, nome: &str, imagem: Imagem) {
        self.fila.push_back((nome.to_owned(), imagem));
    }

    #[must_use]
    pub fn ver(&self, nome: &str) -> Option<&wgpu::TextureView> {
        self.prontas.get(nome).map(|p| &p.vista)
    }

    /// `(largura, altura)` de uma textura pronta.
    #[must_use]
    pub fn tamanho(&self, nome: &str) -> Option<(u32, u32)> {
        self.prontas.get(nome).map(|p| p.tamanho)
    }

    /// Na placa ou na fila: não precisa registrar de novo.
    #[must_use]
    pub fn tem(&self, nome: &str) -> bool {
        self.prontas.contains_key(nome) || self.fila.iter().any(|(n, _)| n == nome)
    }

    /// Solta o que está sem uso há mais de `reter_s`; passando do limite de memória, o mais
    /// antigo sem uso sai antes (depois de 1 s, para o que acabou de chegar não sair).
    pub fn varrer<'a>(
        &mut self,
        em_uso: impl Iterator<Item = &'a str>,
        agora: f32,
        reter_s: f32,
        limite: usize,
    ) {
        // Na troca de mapa e acima do limite, já; no resto, não a cada quadro.
        if reter_s > 0.0 && self.bytes <= limite && agora - self.varrida_em < VARRER_A_CADA_S {
            return;
        }
        self.varrida_em = agora;
        for nome in em_uso {
            if let Some(p) = self.prontas.get_mut(nome) {
                p.usada_em = agora;
            }
        }
        // Com `reter_s` zero (troca de mapa) o que não está na lista sai já.
        let mut paradas: Vec<(f32, usize, String)> = self
            .prontas
            .iter()
            .filter(|(_, p)| p.usada_em < agora && (agora - p.usada_em > 1.0 || reter_s <= 0.0))
            .map(|(n, p)| (p.usada_em, p.bytes, n.clone()))
            .collect();
        paradas.sort_by(|a, b| a.0.total_cmp(&b.0));
        for (usada_em, bytes, nome) in paradas {
            if agora - usada_em >= reter_s || self.bytes > limite {
                self.prontas.remove(&nome);
                self.bytes -= bytes;
            }
        }
    }

    #[must_use]
    pub fn esperando(&self) -> usize {
        self.fila.len()
    }

    /// Sobe da fila enquanto houver orçamento (ao menos uma); devolve o que sobrou dele.
    pub fn enviar(&mut self, placa: &Placa, mut orcamento: usize, agora: f32) -> usize {
        while orcamento > 0 {
            let Some((nome, imagem)) = self.fila.pop_front() else {
                break;
            };
            // Quem já desenha com ela guarda a vista: trocar destruiria a textura em uso.
            if self.prontas.contains_key(&nome) {
                continue;
            }
            let imagem = completar_mips(imagem);
            let bytes: usize = imagem.niveis.iter().map(Vec::len).sum();
            match subir(placa, &nome, &imagem) {
                Some((textura, vista)) => {
                    let nova = Pronta {
                        vista,
                        _textura: textura,
                        bytes,
                        usada_em: agora,
                        tamanho: (imagem.largura, imagem.altura),
                    };
                    self.prontas.insert(nome, nova);
                    self.bytes += bytes;
                    orcamento = orcamento.saturating_sub(bytes);
                }
                None => log::warn!("textura recusada: {nome}"),
            }
        }
        orcamento
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn mips_de_uma_imagem_lisa() {
        let i = completar_mips(Imagem {
            formato: FormatoDeImagem::Rgba8,
            srgb: true,
            largura: 4,
            altura: 2,
            niveis: vec![[10, 20, 30, 40].repeat(8)],
        });
        let tamanhos: Vec<usize> = i.niveis.iter().map(Vec::len).collect();
        assert_eq!(tamanhos, [32, 8, 4]);
        assert_eq!(i.niveis[2], [10, 20, 30, 40]);
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes_na_placa {
    use super::*;

    #[test]
    fn textura_solta_e_destruida() {
        let placa =
            pollster::block_on(Placa::abrir_sem_tela(placa::Opcoes { amostras: 4 })).unwrap();
        let mut t = Texturas::default();
        t.registrar(
            "a",
            Imagem {
                formato: FormatoDeImagem::Rgba8,
                srgb: true,
                largura: 4,
                altura: 4,
                niveis: vec![vec![0; 64]],
            },
        );
        t.enviar(&placa, usize::MAX, 0.0);
        let guardada = t.ver("a").unwrap().texture().clone();
        t.varrer(std::iter::empty(), 10.0, 0.0, 0);
        assert!(t.ver("a").is_none() && placa.erro().is_none());
        placa.queue.write_texture(
            guardada.as_image_copy(),
            &[0; 64],
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(16),
                rows_per_image: Some(4),
            },
            guardada.size(),
        );
        placa.queue.submit([]);
        let _ = placa.device.poll(wgpu::PollType::wait_indefinitely());
        assert!(placa.erro().is_some(), "a textura continua viva na placa");
    }

    #[test]
    fn nao_varre_a_cada_quadro() {
        let placa =
            pollster::block_on(Placa::abrir_sem_tela(placa::Opcoes { amostras: 4 })).unwrap();
        let mut t = Texturas::default();
        t.registrar(
            "a",
            Imagem {
                formato: FormatoDeImagem::Rgba8,
                srgb: true,
                largura: 4,
                altura: 4,
                niveis: vec![vec![0; 64]],
            },
        );
        t.enviar(&placa, usize::MAX, 0.0);
        t.varrer(std::iter::empty(), 5.0, 100.0, usize::MAX);
        t.varrer(std::iter::empty(), 5.5, 1.0, usize::MAX);
        assert!(t.ver("a").is_some(), "varreu meio segundo depois");
        t.varrer(std::iter::empty(), 6.1, 1.0, usize::MAX);
        assert!(t.ver("a").is_none());
    }
}
