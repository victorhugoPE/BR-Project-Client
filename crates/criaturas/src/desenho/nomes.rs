//! Todos os nomes do quadro num desenho só, na camada de cima (`Parte::sobre`): no cliente anterior são da página.
use super::icones::{Icones, Quadro as QuadroDoIcone};
use super::seres::{
    entrada_amostrador, entrada_textura, entrada_uniforme, garantir, layout, novo_buffer,
};
use super::texturas::Texturas;
use crate::elenco::{DonoDoNome, Elenco};
use crate::entrada::{COR_DO_NOME, Rotulo};
use crate::texto::atlas::Atlas;
use crate::texto::posicao::Posicao;
use crate::texto::{
    ENTRELINHA, Letra, NOME_PX, Rasterizador, SUBIDA_PX, TITULO_PX, linear, linha_centrada,
};
use glam::{Mat4, Vec3};
use placa::{Fase, Placa, Receita, wgpu};
use std::collections::HashMap;

const CODIGO: &str = include_str!("wgsl/nomes.wgsl");
const VERTICES: &[wgpu::VertexBufferLayout<'static>] = &[wgpu::VertexBufferLayout {
    array_stride: size_of::<Letra>() as u64,
    step_mode: wgpu::VertexStepMode::Instance,
    attributes: &wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Uint32],
}];
/// Cabe o alfabeto em dois tamanhos, com as letras ampliadas (`texto/atlas.rs`).
const ATLAS: u32 = 2048;
/// Folga além da borda em que o nome ainda é desenhado (pontos CSS).
const MARGENS: (f32, f32, f32) = (90.0, 40.0, 80.0);

/// Tamanho da tela em pontos físicos e quantos deles há num ponto CSS.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Tela {
    pub largura: f32,
    pub altura: f32,
    pub dpr: f32,
}

impl Default for Tela {
    fn default() -> Self {
        Self {
            largura: 915.0,
            altura: 412.0,
            dpr: 1.0,
        }
    }
}

/// Ponto da tela de uma posição da cena; `None` atrás da câmera.
#[must_use]
pub fn projetar(vp: Mat4, tela: Tela, p: Vec3) -> Option<(f32, f32)> {
    let c = vp * p.extend(1.0);
    if c.w <= 1e-4 || c.z > c.w {
        return None;
    }
    let x = (c.x / c.w * 0.5 + 0.5) * tela.largura;
    let y = (0.5 - c.y / c.w * 0.5) * tela.altura;
    let (lado, cima, baixo) = (
        MARGENS.0 * tela.dpr,
        MARGENS.1 * tela.dpr,
        MARGENS.2 * tela.dpr,
    );
    (x >= -lado && x <= tela.largura + lado && y >= -cima && y <= tela.altura + baixo)
        .then_some((x, y))
}

/// Um nome na fila do quadro.
#[derive(Debug, Clone, Copy)]
struct Vez {
    prioridade: u8,
    /// Da câmera, ao quadrado.
    distancia2: f32,
    i: usize,
    x: f32,
    y: f32,
}

/// Os de trás primeiro (o mais perto fica por cima); os prioritários depois de todos.
fn ordenar(fila: &mut [Vez]) {
    fila.sort_unstable_by(|a, b| {
        a.prioridade
            .cmp(&b.prioridade)
            .then(b.distancia2.total_cmp(&a.distancia2))
    });
}

/// Fecha um nome: os contornos dele e, por cima, as letras dele.
fn empilhar(letras: &mut Vec<Letra>, fundo: &mut Vec<Letra>, frente: &mut Vec<Letra>) {
    letras.append(fundo);
    letras.append(frente);
}

/// O que os ícones precisam além do elenco.
pub struct Extra<'a> {
    pub texturas: &'a Texturas,
    /// Atlas dos ícones de relação: nome da textura e a ordem das vagas de 16x16.
    pub relacao: Option<(&'a str, &'a [String])>,
}

/// Ícone de cerco (16x12) colado à esquerda do nome e, antes dele, os brasões (12 de altura).
fn ao_lado(
    pedidos: &mut Vec<(String, QuadroDoIcone)>,
    extra: &Extra<'_>,
    r: &Rotulo,
    (esquerda, meio): (f32, f32),
    dpr: f32,
) {
    let topo = (meio - 6.0 * dpr).round();
    let mut tem_icone = false;
    if let Some((atlas, ordem)) = extra.relacao {
        for camada in &r.icones {
            let Some(vaga) = ordem.iter().position(|n| n == camada) else {
                continue;
            };
            tem_icone = true;
            pedidos.push((
                atlas.to_owned(),
                QuadroDoIcone {
                    retangulo: [esquerda - 18.0 * dpr, topo, 16.0 * dpr, 12.0 * dpr],
                    recorte: [vaga as f32 * 16.0, 0.0, 16.0, 12.0],
                },
            ));
        }
    }
    let mut direita = esquerda - if tem_icone { 21.0 } else { 3.0 } * dpr;
    // Aliança à esquerda, clã à direita.
    for nome in [&r.brasao, &r.brasao_da_alianca].into_iter().flatten() {
        let Some((l, a)) = extra.texturas.tamanho(nome) else {
            continue;
        };
        let largura = 12.0 * l as f32 / a.max(1) as f32 * dpr;
        pedidos.push((
            nome.clone(),
            QuadroDoIcone {
                retangulo: [direita - largura, topo, largura, 12.0 * dpr],
                recorte: [0.0, 0.0, l as f32, a as f32],
            },
        ));
        direita -= largura + 2.0 * dpr;
    }
}

pub struct Nomes {
    icones: Icones,
    pipeline: wgpu::RenderPipeline,
    uniforme: wgpu::Buffer,
    textura: wgpu::Texture,
    grupo: wgpu::BindGroup,
    buffer: wgpu::Buffer,
    pub atlas: Atlas,
    pub fonte: Option<Box<dyn Rasterizador>>,
    pub tela: Tela,
    /// Na ordem de desenho, nome por nome.
    letras: Vec<Letra>,
    /// Contornos e letras do nome sendo escrito.
    fundo: Vec<Letra>,
    frente: Vec<Letra>,
    ordem: Vec<Vez>,
    /// Posição de cada nome na tela, entre um quadro e outro.
    posicoes: HashMap<DonoDoNome, Posicao>,
    /// Onde cada nome de ser foi desenhado, em pontos CSS.
    pub escritos: Vec<(i32, f32, f32)>,
}

impl Nomes {
    #[must_use]
    pub fn novo(placa: &Placa) -> Self {
        let layout = layout(
            placa,
            "nomes",
            &[
                entrada_uniforme(0),
                entrada_textura(1),
                entrada_amostrador(2),
            ],
        );
        let pipeline = placa.pipeline_sobre(
            &Receita {
                rotulo: "nomes",
                codigo: CODIGO,
                vertices: VERTICES,
                fase: Fase::Transparente,
                mistura: Some(wgpu::BlendState::ALPHA_BLENDING),
                dois_lados: true,
            },
            &[&layout],
        );
        let uniforme = novo_buffer(placa, 16, wgpu::BufferUsages::UNIFORM);
        let textura = placa.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("atlas de letras"),
            size: wgpu::Extent3d {
                width: ATLAS,
                height: ATLAS / 2,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rg8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let grupo = placa.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("nomes"),
            layout: &layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniforme.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(
                        &textura.create_view(&Default::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(placa.amostrador()),
                },
            ],
        });
        #[cfg(target_arch = "wasm32")]
        let fonte: Option<Box<dyn Rasterizador>> = match crate::texto::canvas::Canvas::novo() {
            Ok(c) => Some(Box::new(c)),
            Err(e) => {
                log::error!("sem canvas para os nomes: {e:?}");
                None
            }
        };
        #[cfg(not(target_arch = "wasm32"))]
        let fonte = None;
        Self {
            icones: Icones::novo(placa),
            pipeline,
            uniforme,
            textura,
            grupo,
            buffer: novo_buffer(
                placa,
                2048 * size_of::<Letra>() as u64,
                wgpu::BufferUsages::VERTEX,
            ),
            atlas: Atlas::novo(ATLAS, ATLAS / 2),
            fonte,
            tela: Tela::default(),
            letras: Vec::new(),
            fundo: Vec::new(),
            frente: Vec::new(),
            ordem: Vec::new(),
            posicoes: HashMap::new(),
            escritos: Vec::new(),
        }
    }

    /// Escreve os nomes do quadro em retângulos de letra.
    fn compor(&mut self, e: &Elenco, extra: &Extra<'_>, vp: Mat4, olho: Vec3) {
        self.icones.pedidos.clear();
        self.letras.clear();
        self.fundo.clear();
        self.frente.clear();
        self.escritos.clear();
        let Some(fonte) = self.fonte.as_deref_mut().filter(|f| f.pronta()) else {
            return;
        };
        self.atlas.recomecar_se_cheio();
        let tela = self.tela;
        self.ordem.clear();
        self.ordem
            .extend(e.nomes.iter().enumerate().filter_map(|(i, n)| {
                let (x, y) = projetar(vp, tela, n.ancora)?;
                Some(Vez {
                    prioridade: n.prioridade,
                    distancia2: n.ancora.distance_squared(olho),
                    i,
                    x,
                    y,
                })
            }));
        self.atlas.dpr = tela.dpr;
        // Quem saiu do jogo esquece a posição.
        self.posicoes.retain(|de, _| match *de {
            DonoDoNome::Ser(id) => e.rotulo(id).is_some(),
            DonoDoNome::Item(chave) => e.objetos.contains_key(&chave),
        });
        ordenar(&mut self.ordem);
        let px = |css: f32| (css * tela.dpr).round().max(1.0) as u32;
        let (nome_px, titulo_px) = (px(NOME_PX), px(TITULO_PX));
        for &Vez { i, x, y, .. } in &self.ordem {
            // A conta toda é feita em volta da origem e o nome inteiro vai junto para o lugar:
            // a distância entre as letras nunca muda.
            let (cx, cy) = self.posicoes.entry(e.nomes[i].de).or_default().mover(
                x / tela.dpr,
                y / tela.dpr - SUBIDA_PX,
                tela.dpr,
            );
            let origem = (cx * tela.dpr, cy * tela.dpr);
            let de_icone = self.icones.pedidos.len();
            let mut base = 0.0;
            let mut escrever = |texto: &str, tamanho: u32, cor: [u8; 3]| {
                let caixa = tamanho as f32 * ENTRELINHA;
                let (sobe, desce) = fonte.linha(tamanho);
                let linha_de_base = base - caixa + (caixa - sobe - desce) * 0.5 + sobe;
                let (esquerda, _) = linha_centrada(
                    &mut self.atlas,
                    fonte,
                    texto,
                    tamanho,
                    0.0,
                    linha_de_base,
                    linear(cor),
                    &mut self.fundo,
                    &mut self.frente,
                );
                base -= caixa;
                (esquerda, base + caixa * 0.5)
            };
            match e.nomes[i].de {
                DonoDoNome::Ser(id) => {
                    let Some(r) = e.rotulo(id) else {
                        continue;
                    };
                    let cor = r.cor_do_nome.unwrap_or(COR_DO_NOME);
                    // De baixo para cima: o nome e, sobre ele, o título.
                    let (esquerda, meio) = escrever(&r.nome, nome_px, cor);
                    if !r.titulo.is_empty() {
                        escrever(&r.titulo, titulo_px, r.cor_do_titulo.unwrap_or(cor));
                    }
                    self.escritos.push((id, cx, cy));
                    ao_lado(
                        &mut self.icones.pedidos,
                        extra,
                        r,
                        (esquerda, meio),
                        tela.dpr,
                    );
                }
                DonoDoNome::Item(chave) => {
                    let Some(item) = e.objetos.get(&chave).and_then(|o| o.item.as_ref()) else {
                        continue;
                    };
                    let cor = if item.dados.item_id == 57 {
                        [0xfa, 0xcc, 0x15]
                    } else {
                        COR_DO_NOME
                    };
                    escrever(&item.dados.nome, nome_px, cor);
                }
            }
            for l in self.fundo.iter_mut().chain(&mut self.frente) {
                l.retangulo[0] += origem.0;
                l.retangulo[1] += origem.1;
            }
            for (_, q) in &mut self.icones.pedidos[de_icone..] {
                q.retangulo[0] += origem.0;
                q.retangulo[1] += origem.1;
            }
            empilhar(&mut self.letras, &mut self.fundo, &mut self.frente);
        }
    }

    pub fn preparar(&mut self, placa: &Placa, e: &Elenco, extra: &Extra<'_>, vp: Mat4, olho: Vec3) {
        self.compor(e, extra, vp, olho);
        self.icones.preparar(placa, &self.uniforme, extra.texturas);
        if let Some((de, ate)) = self.atlas.sujo.take() {
            let linha = (self.atlas.largura * 2) as usize;
            placa.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &self.textura,
                    mip_level: 0,
                    origin: wgpu::Origin3d { x: 0, y: de, z: 0 },
                    aspect: wgpu::TextureAspect::All,
                },
                &self.atlas.pontos[de as usize * linha..ate as usize * linha],
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(linha as u32),
                    rows_per_image: None,
                },
                wgpu::Extent3d {
                    width: self.atlas.largura,
                    height: ate - de,
                    depth_or_array_layers: 1,
                },
            );
        }
        let tela = [
            self.tela.largura,
            self.tela.altura,
            self.atlas.largura as f32,
            self.atlas.altura as f32,
        ];
        placa
            .queue
            .write_buffer(&self.uniforme, 0, bytemuck::cast_slice(&tela));
        if self.letras.is_empty() {
            return;
        }
        let letras: &[u8] = bytemuck::cast_slice(&self.letras);
        garantir(
            placa,
            &mut self.buffer,
            letras.len() as u64,
            wgpu::BufferUsages::VERTEX,
        );
        placa.queue.write_buffer(&self.buffer, 0, letras);
    }

    #[must_use]
    pub fn desenhos(&self) -> u32 {
        u32::from(!self.letras.is_empty()) + self.icones.desenhos()
    }

    pub fn desenhar(&self, passe: &mut wgpu::RenderPass<'_>) {
        self.icones.desenhar(passe);
        let total = self.letras.len() as u32;
        if total == 0 {
            return;
        }
        passe.set_pipeline(&self.pipeline);
        passe.set_bind_group(1, &self.grupo, &[]);
        passe.set_vertex_buffer(0, self.buffer.slice(..));
        passe.draw(0..6, 0..total);
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use placa::Camera;

    #[test]
    fn projeta_como_a_tela_espelhada() {
        let c = Camera::olhando(Vec3::ZERO, Vec3::NEG_Z, 1.0, 1.0, 0.1, 0.0);
        let t = Tela {
            largura: 100.0,
            altura: 100.0,
            dpr: 1.0,
        };
        let (x, y) = projetar(c.vista_projecao, t, Vec3::new(1.0, 1.0, -10.0)).unwrap();
        assert!(x < 50.0 && y < 50.0);
        assert!(projetar(c.vista_projecao, t, Vec3::new(0.0, 0.0, 10.0)).is_none());
    }

    #[test]
    fn do_fundo_para_a_frente_e_os_prioritarios_por_cima() {
        let na_fila = |prioridade, distancia2, i| Vez {
            prioridade,
            distancia2,
            i,
            x: 0.0,
            y: 0.0,
        };
        let mut fila = [
            na_fila(2, 900.0, 0),
            na_fila(0, 4.0, 1),
            na_fila(1, 400.0, 2),
            na_fila(0, 100.0, 3),
        ];
        ordenar(&mut fila);
        assert_eq!(fila.map(|v| v.i), [3, 1, 2, 0]);
    }

    /// Um só desenho, mas o contorno do nome da frente cobre as letras do de trás.
    #[test]
    fn cada_nome_com_o_proprio_contorno_antes_das_letras() {
        let letra = |x, contorno| Letra {
            retangulo: [x, 0.0, 1.0, 1.0],
            recorte: [0.0; 4],
            cor: [1.0; 4],
            contorno,
        };
        let (mut letras, mut fundo, mut frente) = (Vec::new(), Vec::new(), Vec::new());
        for x in [1.0, 2.0] {
            fundo.push(letra(x, 1));
            frente.push(letra(x, 0));
            empilhar(&mut letras, &mut fundo, &mut frente);
        }
        let ordem: Vec<_> = letras
            .iter()
            .map(|l| (l.retangulo[0], l.contorno))
            .collect();
        assert_eq!(ordem, [(1.0, 1), (1.0, 0), (2.0, 1), (2.0, 0)]);
        assert!(fundo.is_empty() && frente.is_empty());
    }
}
