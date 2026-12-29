//! Texturas dos efeitos em vetores (`texture_2d_array`) por tamanho e formato: um grupo ligado
//! serve a centenas de partículas num desenho só.
use crate::erro::ErroEfeitos;
use placa::ktx2::{self, Familia};
use placa::{Dono, Placa, wgpu};
use std::collections::{HashMap, HashSet};

const CAMADAS_INICIAIS: u32 = 4;
/// Vezes que uma textura é pedida antes de desistir.
const TENTATIVAS: u8 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Onde {
    pub vetor: u16,
    pub camada: u32,
}

struct Vetor {
    textura: Dono<wgpu::Texture>,
    grupo: wgpu::BindGroup,
    formato: wgpu::TextureFormat,
    lado: (u32, u32),
    mips: u32,
    usadas: u32,
}

#[derive(Default)]
pub struct Banco {
    vetores: Vec<Vetor>,
    onde: HashMap<String, Onde>,
    /// Cor média (tela, já vezes o alfa), para a luz que o efeito solta.
    cores: HashMap<String, [f32; 3]>,
    pedidas: HashSet<String>,
    falhas: HashMap<String, u8>,
    novas: Vec<String>,
    pub bytes: usize,
}

fn formato(f: ktx2::Formato) -> wgpu::TextureFormat {
    use wgpu::{AstcBlock, AstcChannel, TextureFormat as T};
    match (f.familia, f.srgb) {
        (Familia::Bc7, false) => T::Bc7RgbaUnorm,
        (Familia::Bc7, true) => T::Bc7RgbaUnormSrgb,
        (Familia::Astc4x4, s) => T::Astc {
            block: AstcBlock::B4x4,
            channel: if s {
                AstcChannel::UnormSrgb
            } else {
                AstcChannel::Unorm
            },
        },
    }
}

pub struct Ligacao<'a> {
    pub layout: &'a wgpu::BindGroupLayout,
    pub amostrador: &'a wgpu::Sampler,
    pub ambiente: &'a wgpu::Buffer,
}

fn criar(
    placa: &Placa,
    l: &Ligacao<'_>,
    f: wgpu::TextureFormat,
    lado: (u32, u32),
    mips: u32,
    camadas: u32,
) -> (Dono<wgpu::Texture>, wgpu::BindGroup) {
    let textura = placa.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("efeitos"),
        size: wgpu::Extent3d {
            width: lado.0,
            height: lado.1,
            depth_or_array_layers: camadas,
        },
        mip_level_count: mips,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: f,
        usage: wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_DST
            | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
        texture_binding_view_dimension: Some(wgpu::TextureViewDimension::D2Array),
    });
    let vista = textura.create_view(&wgpu::TextureViewDescriptor {
        dimension: Some(wgpu::TextureViewDimension::D2Array),
        ..Default::default()
    });
    let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("efeitos"),
        layout: l.layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&vista),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::Sampler(l.amostrador),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: l.ambiente.as_entire_binding(),
            },
        ],
    });
    (textura.into(), grupo)
}

impl Banco {
    #[must_use]
    pub fn grupo(&self, vetor: u16) -> Option<&wgpu::BindGroup> {
        self.vetores.get(usize::from(vetor)).map(|v| &v.grupo)
    }

    /// Onde a textura está; se ainda não chegou, anota o pedido.
    pub fn achar(&mut self, nome: &str) -> Option<Onde> {
        let onde = self.onde.get(nome).copied();
        if onde.is_none() && !self.pedidas.contains(nome) {
            self.pedidas.insert(nome.to_owned());
            self.novas.push(nome.to_owned());
        }
        onde
    }

    /// O download falhou: o próximo quadro que a quiser pede de novo, até o limite.
    pub fn falhou(&mut self, nome: &str) {
        let n = self.falhas.entry(nome.to_owned()).or_default();
        *n = n.saturating_add(1);
        if *n < TENTATIVAS {
            self.pedidas.remove(nome);
        }
    }

    #[must_use]
    pub fn cor(&self, nome: &str) -> Option<[f32; 3]> {
        self.cores.get(nome).copied()
    }

    /// Nomes pedidos desde a última chamada.
    pub fn faltando(&mut self) -> Vec<String> {
        std::mem::take(&mut self.novas)
    }

    /// Recebe o KTX2 nativo (ASTC 4x4 ou BC7) de `nome`.
    pub fn receber(
        &mut self,
        placa: &Placa,
        l: &Ligacao<'_>,
        nome: &str,
        dados: &[u8],
    ) -> Result<(), ErroEfeitos> {
        let falha = |m: String| ErroEfeitos::Textura(nome.to_owned(), m);
        if self.onde.contains_key(nome) {
            return Ok(());
        }
        let k = ktx2::ler(dados).map_err(|e| falha(e.to_string()))?;
        if !placa.capacidades().le(k.formato.familia) {
            return Err(falha("a placa não lê este formato".into()));
        }
        if let Some([r, g, b, a]) = placa::cor_media(&k) {
            self.cores.insert(nome.to_owned(), [r * a, g * a, b * a]);
        }
        let niveis: Vec<&[u8]> = k.niveis.iter().map(|n| &n[..]).collect();
        self.guardar(
            placa,
            l,
            nome,
            formato(k.formato),
            (k.largura, k.altura),
            &niveis,
        )
    }

    /// Uma imagem RGBA sRGB sem compressão, um nível só.
    pub fn receber_rgba(
        &mut self,
        placa: &Placa,
        l: &Ligacao<'_>,
        nome: &str,
        (largura, altura): (u32, u32),
        rgba: &[u8],
    ) -> Result<(), ErroEfeitos> {
        if self.onde.contains_key(nome) {
            return Ok(());
        }
        if largura == 0 || altura == 0 || rgba.len() != (largura * altura * 4) as usize {
            return Err(ErroEfeitos::Textura(
                nome.to_owned(),
                "tamanho errado".into(),
            ));
        }
        let f = wgpu::TextureFormat::Rgba8UnormSrgb;
        self.guardar(placa, l, nome, f, (largura, altura), &[rgba])
    }

    /// Põe a textura no lugar da que estiver com este nome.
    pub fn trocar(
        &mut self,
        placa: &Placa,
        l: &Ligacao<'_>,
        nome: &str,
        f: ktx2::Formato,
        lado: (u32, u32),
        niveis: &[&[u8]],
    ) -> Result<(), ErroEfeitos> {
        if !placa.capacidades().le(f.familia) {
            let motivo = "a placa não lê este formato".into();
            return Err(ErroEfeitos::Textura(nome.to_owned(), motivo));
        }
        // A camada antiga fica sem dono; são 4 bytes.
        self.onde.remove(nome);
        self.guardar(placa, l, nome, formato(f), lado, niveis)
    }

    fn guardar(
        &mut self,
        placa: &Placa,
        l: &Ligacao<'_>,
        nome: &str,
        f: wgpu::TextureFormat,
        lado: (u32, u32),
        niveis: &[&[u8]],
    ) -> Result<(), ErroEfeitos> {
        let mips = niveis.len() as u32;
        let (bloco, bytes) = (f.block_dimensions().0, f.block_copy_size(None).unwrap_or(4));
        let limite = placa.device.limits().max_texture_array_layers;
        let vaga = self
            .vetores
            .iter()
            .position(|v| v.formato == f && v.lado == lado && v.mips == mips && v.usadas < limite);
        let i = match vaga {
            Some(i) => i,
            None => {
                let (textura, grupo) = criar(placa, l, f, lado, mips, CAMADAS_INICIAIS);
                self.vetores.push(Vetor {
                    textura,
                    grupo,
                    formato: f,
                    lado,
                    mips,
                    usadas: 0,
                });
                self.vetores.len() - 1
            }
        };
        let v = &mut self.vetores[i];
        let camadas = v.textura.depth_or_array_layers();
        if v.usadas == camadas {
            crescer(placa, l, v, (camadas * 2).min(limite));
        }
        for (n, nivel) in (0u32..).zip(niveis) {
            let bx = ktx2::lado_do_nivel(lado.0, n).div_ceil(bloco);
            let by = ktx2::lado_do_nivel(lado.1, n).div_ceil(bloco);
            placa.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &v.textura,
                    mip_level: n,
                    origin: wgpu::Origin3d {
                        x: 0,
                        y: 0,
                        z: v.usadas,
                    },
                    aspect: wgpu::TextureAspect::All,
                },
                nivel,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(bx * bytes),
                    rows_per_image: Some(by),
                },
                wgpu::Extent3d {
                    width: bx * bloco,
                    height: by * bloco,
                    depth_or_array_layers: 1,
                },
            );
        }
        self.onde.insert(
            nome.to_owned(),
            Onde {
                vetor: i as u16,
                camada: v.usadas,
            },
        );
        v.usadas += 1;
        self.bytes += niveis.iter().map(|n| n.len()).sum::<usize>();
        Ok(())
    }
}

fn crescer(placa: &Placa, l: &Ligacao<'_>, v: &mut Vetor, camadas: u32) {
    let (textura, grupo) = criar(placa, l, v.formato, v.lado, v.mips, camadas);
    let mut enc = placa.device.create_command_encoder(&Default::default());
    for n in 0..v.mips {
        // Em formato de bloco a cópia é em blocos inteiros, mesmo nos mips pequenos.
        let bloco = v.formato.block_dimensions().0;
        let tam = |lado: u32| ktx2::lado_do_nivel(lado, n).next_multiple_of(bloco);
        fn em(t: &wgpu::Texture, n: u32) -> wgpu::TexelCopyTextureInfo<'_> {
            wgpu::TexelCopyTextureInfo {
                texture: t,
                mip_level: n,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            }
        }
        enc.copy_texture_to_texture(
            em(&v.textura, n),
            em(&textura, n),
            wgpu::Extent3d {
                width: tam(v.lado.0),
                height: tam(v.lado.1),
                depth_or_array_layers: v.usadas,
            },
        );
    }
    placa.queue.submit([enc.finish()]);
    (v.textura, v.grupo) = (textura, grupo);
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn textura_que_falhou_e_pedida_de_novo_ate_o_limite() {
        let mut b = Banco::default();
        for tentativa in 1..=TENTATIVAS {
            assert!(b.achar("P/t").is_none());
            assert_eq!(b.faltando(), ["P/t"], "tentativa {tentativa}");
            assert!(b.achar("P/t").is_none() && b.faltando().is_empty());
            b.falhou("P/t");
        }
        assert!(b.achar("P/t").is_none() && b.faltando().is_empty());
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes_na_placa {
    use super::*;

    #[test]
    fn a_textura_original_toma_o_lugar_da_cor_provisoria() {
        let placa =
            pollster::block_on(Placa::abrir_sem_tela(placa::Opcoes { amostras: 4 })).unwrap();
        let pintor = crate::desenho::pintor::Pintor::novo(&placa);
        let mut b = Banco::default();
        let l = pintor.ligacao();
        b.receber_rgba(&placa, &l, "f", (1, 1), &[120, 90, 60, 255])
            .unwrap();
        let provisoria = b.achar("f").unwrap();
        let familia = if placa.capacidades().le(Familia::Bc7) {
            Familia::Bc7
        } else {
            Familia::Astc4x4
        };
        let formato = ktx2::Formato {
            familia,
            srgb: true,
        };
        b.trocar(&placa, &l, "f", formato, (4, 4), &[&[0; 16]])
            .unwrap();
        assert_ne!(b.achar("f").unwrap(), provisoria);
        assert!(b.faltando().is_empty() && placa.erro().is_none());
    }

    /// O vetor que cresceu não pode continuar ocupando a memória de vídeo.
    #[test]
    fn o_vetor_que_cresceu_e_destruido() {
        let placa =
            pollster::block_on(Placa::abrir_sem_tela(placa::Opcoes { amostras: 4 })).unwrap();
        let pintor = crate::desenho::pintor::Pintor::novo(&placa);
        let mut b = Banco::default();
        let l = pintor.ligacao();
        b.receber_rgba(&placa, &l, "0", (4, 4), &[0; 64]).unwrap();
        let velha = b.vetores[0].textura.clone();
        for i in 1..=CAMADAS_INICIAIS {
            b.receber_rgba(&placa, &l, &i.to_string(), (4, 4), &[0; 64])
                .unwrap();
        }
        assert!(placa.erro().is_none());
        placa.queue.write_texture(
            velha.as_image_copy(),
            &[0; 64],
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(16),
                rows_per_image: Some(4),
            },
            wgpu::Extent3d {
                width: 4,
                height: 4,
                depth_or_array_layers: 1,
            },
        );
        placa.queue.submit([]);
        let _ = placa.device.poll(wgpu::PollType::wait_indefinitely());
        assert!(placa.erro().is_some(), "a textura velha continua viva");
    }
}
