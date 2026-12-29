//! Pilhas de texturas, envio aos poucos e desenho das células.
use super::preparo::{self, Celula, Classe, Matriz, ParteDoModelo, Vaga, Vertice};
use crate::corte::{Caixa, Visao};
use crate::entrada::{Imagem, Objetos, Texturas};
use crate::globais::{entrada_textura, grupo, layout};
use crate::sombra::{Caster, DesenhoDaSombra};
use crate::textura::{Molde, Pilha, lisa};
use glam::{Mat4, Vec3};
use placa::{Dono, Fase, Placa, Receita};
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

const CAMADAS_POR_PILHA: usize = 256;
const CLASSES: [Classe; 6] = [
    Classe::Solido,
    Classe::Folhagem,
    Classe::Recorte,
    Classe::Mistura,
    Classe::Queda,
    Classe::Soma,
];

/// Quadros da cachoeira na imagem, um embaixo do outro (`ferramentas/quadros_da_cachoeira.py`).
const QUADROS_DA_QUEDA: u32 = 8;

const VERTICES: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Vertice>() as u64,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Snorm8x4, 2 => Float32x2, 3 => Uint16x2],
};
const INSTANCIAS: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Matriz>() as u64,
    step_mode: wgpu::VertexStepMode::Instance,
    attributes: &wgpu::vertex_attr_array![4 => Float32x3, 5 => Float32x3, 6 => Float32x3, 7 => Float32x3],
};

macro_rules! codigo {
    ($c:literal) => {
        codigo!($c, "../seco.wgsl")
    };
    ($c:literal, $tempo:literal) => {
        concat!(
            "const CLASSE: u32 = ",
            $c,
            "u;\n",
            placa::sombra_wgsl!(),
            include_str!("../comum.wgsl"),
            include_str!($tempo),
            include_str!("objeto.wgsl")
        )
    };
}

/// Só o sólido muda com o tempo (`true`: molhado).
fn receita(c: Classe, molhado: bool) -> Receita {
    let soma = wgpu::BlendState {
        color: wgpu::BlendComponent {
            src_factor: wgpu::BlendFactor::SrcAlpha,
            dst_factor: wgpu::BlendFactor::One,
            operation: wgpu::BlendOperation::Add,
        },
        alpha: wgpu::BlendComponent::OVER,
    };
    let (codigo, fase, mistura) = match c {
        Classe::Solido if molhado => (codigo!("0", "../molhado.wgsl"), Fase::Opaco, None),
        Classe::Solido => (codigo!("0"), Fase::Opaco, None),
        Classe::Folhagem => (codigo!("1"), Fase::Recortado, None),
        Classe::Recorte => (codigo!("2"), Fase::Opaco, None),
        Classe::Mistura => (
            codigo!("3"),
            Fase::Transparente,
            Some(wgpu::BlendState::ALPHA_BLENDING),
        ),
        Classe::Soma => (codigo!("4"), Fase::Transparente, Some(soma)),
        Classe::Queda => (
            codigo!("5"),
            Fase::Transparente,
            Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
        ),
    };
    Receita {
        rotulo: "objeto",
        codigo,
        vertices: &[VERTICES, INSTANCIAS],
        fase,
        mistura,
        // O cliente anterior desenha todo objeto dos dois lados.
        dois_lados: true,
    }
}

/// Camada de textura e pipelines, comuns a todos os mapas.
#[derive(Default)]
pub struct DesenhoDeObjetos {
    layout: Option<wgpu::BindGroupLayout>,
    pipelines: HashMap<Classe, wgpu::RenderPipeline>,
    pub(crate) molhado: bool,
    solido_molhado: Option<wgpu::RenderPipeline>,
    /// Os quadros da cachoeira; sem eles vale o único que o mapa traz, parado.
    queda: Option<(Pilha, wgpu::BindGroup)>,
}

impl DesenhoDeObjetos {
    pub fn cachoeira(&mut self, placa: &Placa, folha: &Imagem) {
        let Some(pilha) = Pilha::de_quadros(placa, folha, QUADROS_DA_QUEDA) else {
            log::warn!("imagem da cachoeira fora do formato");
            return;
        };
        let layout = self.layout(&placa.device);
        let g = grupo(
            &placa.device,
            &layout,
            &[wgpu::BindingResource::TextureView(&pilha.vista)],
        );
        self.queda = Some((pilha, g));
    }

    fn layout(&mut self, device: &wgpu::Device) -> wgpu::BindGroupLayout {
        self.layout
            .get_or_insert_with(|| {
                layout(
                    device,
                    &[entrada_textura(0, wgpu::TextureViewDimension::D2Array)],
                )
            })
            .clone()
    }

    pub fn garantir(&mut self, placa: &Placa, comum: &wgpu::BindGroupLayout) {
        if !self.pipelines.is_empty() {
            return;
        }
        let l = self.layout(&placa.device);
        for c in CLASSES {
            self.pipelines
                .insert(c, placa.pipeline(&receita(c, false), &[comum, &l]));
        }
        // Quem entra com a chuva caindo recebe os objetos depois de o tempo já ter sido escolhido.
        self.adiantar(placa, comum, self.molhado);
    }

    /// Cria o que o tempo pedido tem de próprio; `false` se já estava tudo pronto.
    pub(crate) fn adiantar(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
        molhado: bool,
    ) -> bool {
        if !molhado || self.solido_molhado.is_some() || self.pipelines.is_empty() {
            return false;
        }
        let l = self.layout(&placa.device);
        self.solido_molhado = Some(placa.pipeline(&receita(Classe::Solido, true), &[comum, &l]));
        true
    }

    fn pipeline(&self, classe: Classe) -> Option<&wgpu::RenderPipeline> {
        self.solido_molhado
            .as_ref()
            .filter(|_| self.molhado && classe == Classe::Solido)
            .or_else(|| self.pipelines.get(&classe))
    }
}

struct CelulaNaPlaca {
    vertices: Dono<wgpu::Buffer>,
    indices: Dono<wgpu::Buffer>,
    instancias: Dono<wgpu::Buffer>,
    desenhos: Vec<preparo::Desenho>,
    caixa: Caixa,
    centro: Vec3,
    visivel: bool,
    distancia: f32,
    /// Ordem de chegada: a lista é reordenada a cada quadro.
    ordem: u32,
}

/// Um envio que ainda falta.
pub enum Passo {
    Textura {
        pilha: usize,
        camada: u32,
        imagem: Arc<Imagem>,
    },
    Celula(Vec<(usize, Vec<Mat4>)>),
}

/// Os objetos de um mapa.
pub struct Carga {
    pub modelos: Vec<Vec<ParteDoModelo>>,
    vagas: Vec<Vec<Vaga>>,
    pilhas: Vec<(Pilha, wgpu::BindGroup)>,
    grupos_da_sombra: Vec<wgpu::BindGroup>,
    pub pendentes: VecDeque<Passo>,
    celulas: Vec<CelulaNaPlaca>,
    /// Colocações que o raio pode acertar.
    pub colocacoes: Vec<(usize, Mat4)>,
    pub bytes_textura: usize,
    pub bytes_geometria: usize,
}

fn chave_da_textura(p: &ParteDoModelo) -> String {
    p.textura.clone().unwrap_or_else(|| {
        let [r, g, b, _] = p.cor.map(|v| (v * 255.0) as u8);
        format!("#{r:02x}{g:02x}{b:02x}")
    })
}

fn imagem_de(p: &ParteDoModelo, texturas: &Texturas) -> Arc<Imagem> {
    p.textura
        .as_ref()
        .and_then(|n| texturas.get(n))
        .cloned()
        .unwrap_or_else(|| Arc::new(lisa(p.cor.map(|v| (v * 255.0) as u8))))
}

impl Carga {
    /// Prepara as pilhas e a fila de envios; as células perto de `foco` saem primeiro.
    pub fn nova(
        placa: &Placa,
        desenho: &mut DesenhoDeObjetos,
        objetos: &Objetos,
        foco: Vec3,
    ) -> Self {
        let modelos: Vec<Vec<ParteDoModelo>> = objetos
            .lotes
            .iter()
            .map(|l| preparo::achatar(&l.modelo))
            .collect();

        // Uma vaga por textura diferente, agrupadas pelo molde.
        let mut vagas_por_chave: HashMap<String, Vaga> = HashMap::new();
        let mut moldes: Vec<(Molde, Vec<Arc<Imagem>>)> = Vec::new();
        let vagas: Vec<Vec<Vaga>> = modelos
            .iter()
            .map(|partes| {
                partes
                    .iter()
                    .map(|p| {
                        *vagas_por_chave
                            .entry(chave_da_textura(p))
                            .or_insert_with(|| {
                                let imagem = imagem_de(p, &objetos.texturas);
                                let molde = Molde::de(&imagem);
                                let pilha = moldes
                                    .iter()
                                    .position(|(m, v)| *m == molde && v.len() < CAMADAS_POR_PILHA)
                                    .unwrap_or_else(|| {
                                        moldes.push((molde, Vec::new()));
                                        moldes.len() - 1
                                    });
                                moldes[pilha].1.push(imagem);
                                Vaga {
                                    pilha,
                                    camada: (moldes[pilha].1.len() - 1) as u16,
                                }
                            })
                    })
                    .collect()
            })
            .collect();

        let layout = desenho.layout(&placa.device);
        let mut pendentes = VecDeque::new();
        let mut bytes_textura = 0;
        let pilhas = moldes
            .into_iter()
            .enumerate()
            .map(|(i, (molde, imagens))| {
                let pilha = Pilha::nova(&placa.device, molde, imagens.len() as u32);
                bytes_textura += pilha.bytes;
                for (camada, imagem) in (0..).zip(imagens) {
                    pendentes.push_back(Passo::Textura {
                        pilha: i,
                        camada,
                        imagem,
                    });
                }
                let g = grupo(
                    &placa.device,
                    &layout,
                    &[wgpu::BindingResource::TextureView(&pilha.vista)],
                );
                (pilha, g)
            })
            .collect();

        let mut celulas: Vec<_> = preparo::por_celula(&objetos.lotes).into_iter().collect();
        let distancia = |k: &(i32, i32)| {
            let c = Vec3::new(k.0 as f32 + 0.5, 0.0, k.1 as f32 + 0.5) * preparo::CELULA;
            Vec3::new(c.x - foco.x, 0.0, c.z - foco.z).length()
        };
        celulas.sort_by(|a, b| distancia(&a.0).total_cmp(&distancia(&b.0)));
        let mut colocacoes = Vec::new();
        for (_, conteudo) in &celulas {
            for (modelo, matrizes) in conteudo {
                if modelos[*modelo].iter().any(|p| p.bloqueia) {
                    colocacoes.extend(matrizes.iter().map(|m| (*modelo, *m)));
                }
            }
        }
        pendentes.extend(celulas.into_iter().map(|(_, c)| Passo::Celula(c)));

        Self {
            modelos,
            vagas,
            pilhas,
            grupos_da_sombra: Vec::new(),
            pendentes,
            celulas: Vec::new(),
            colocacoes,
            bytes_textura,
            bytes_geometria: 0,
        }
    }

    /// Faz um envio; devolve os bytes mandados à placa, ou `None` se não há mais.
    pub fn avancar(&mut self, placa: &Placa) -> Option<usize> {
        match self.pendentes.pop_front()? {
            Passo::Textura {
                pilha,
                camada,
                imagem,
            } => Some(
                self.pilhas
                    .get(pilha)
                    .map_or(0, |(p, _)| p.enviar(&placa.queue, camada, &imagem)),
            ),
            Passo::Celula(conteudo) => {
                let c = preparo::montar(&self.modelos, &self.vagas, &conteudo);
                Some(self.enviar(placa, c))
            }
        }
    }

    fn enviar(&mut self, placa: &Placa, c: Celula) -> usize {
        if c.indices.is_empty() {
            return 0;
        }
        let buffer = |dados: &[u8], uso| placa.buffer_com("objetos", dados, uso);
        let v: &[u8] = bytemuck::cast_slice(&c.vertices);
        let i: &[u8] = bytemuck::cast_slice(&c.indices);
        let n: &[u8] = bytemuck::cast_slice(&c.instancias);
        let bytes = v.len() + i.len() + n.len();
        self.bytes_geometria += bytes;
        self.celulas.push(CelulaNaPlaca {
            vertices: buffer(v, wgpu::BufferUsages::VERTEX).into(),
            indices: buffer(i, wgpu::BufferUsages::INDEX).into(),
            instancias: buffer(n, wgpu::BufferUsages::VERTEX).into(),
            desenhos: c.desenhos,
            caixa: c.caixa,
            centro: c.centro,
            visivel: false,
            distancia: 0.0,
            ordem: self.celulas.len() as u32,
        });
        bytes
    }

    /// Corte por tela e por distância (pelo centro da célula, como no cliente anterior); perto primeiro.
    pub fn preparar(&mut self, visao: &Visao, olho: Vec3, alcance: f32) {
        for c in &mut self.celulas {
            c.distancia = c.centro.distance(olho);
            c.visivel = c.distancia < alcance && visao.ve(&c.caixa);
        }
        self.celulas
            .sort_unstable_by(|a, b| a.distancia.total_cmp(&b.distancia));
    }

    pub fn desenhar(
        &self,
        desenho: &DesenhoDeObjetos,
        fase: Fase,
        passe: &mut wgpu::RenderPass<'_>,
    ) {
        for classe in CLASSES {
            if receita(classe, false).fase != fase {
                continue;
            }
            let Some(pipeline) = desenho.pipeline(classe) else {
                continue;
            };
            let mut ligado = false;
            let mut pilha = usize::MAX;
            for c in self.celulas.iter().filter(|c| c.visivel) {
                let mut buffers = false;
                for d in c.desenhos.iter().filter(|d| d.classe == classe) {
                    if !ligado {
                        passe.set_pipeline(pipeline);
                        ligado = true;
                    }
                    if !buffers {
                        passe.set_vertex_buffer(0, c.vertices.slice(..));
                        passe.set_vertex_buffer(1, c.instancias.slice(..));
                        passe.set_index_buffer(c.indices.slice(..), wgpu::IndexFormat::Uint32);
                        buffers = true;
                    }
                    if pilha != d.pilha {
                        pilha = d.pilha;
                        let proprio = desenho.queda.as_ref().filter(|_| classe == Classe::Queda);
                        let (_, g) = proprio.unwrap_or(&self.pilhas[d.pilha]);
                        passe.set_bind_group(2, g, &[]);
                    }
                    passe.draw_indexed(d.indices.clone(), 0, d.instancias.clone());
                }
            }
        }
    }

    /// Células já na placa.
    #[must_use]
    pub fn celulas(&self) -> usize {
        self.celulas.len()
    }

    /// Só a profundidade, da vista da luz; o grupo 0 já está ligado.
    pub(crate) fn projetar(
        &mut self,
        placa: &Placa,
        desenho: &DesenhoDaSombra,
        visao: &Visao,
        (fatia, de): (u32, u32),
        passe: &mut wgpu::RenderPass<'_>,
    ) -> u32 {
        let mut desenhos = 0;
        if self.grupos_da_sombra.len() != self.pilhas.len() {
            self.grupos_da_sombra = self
                .pilhas
                .iter()
                .filter_map(|(p, _)| desenho.grupo(placa, &p.vista))
                .collect();
        }
        for (classe, caster) in [
            (Classe::Solido, Caster::Solido),
            (Classe::Recorte, Caster::Recorte),
            (Classe::Folhagem, Caster::Folha),
        ] {
            let Some(pipeline) = desenho.pipeline(caster) else {
                return desenhos;
            };
            passe.set_pipeline(pipeline);
            let mut pilha = usize::MAX;
            for c in self
                .celulas
                .iter()
                .filter(|c| c.ordem % de == fatia && visao.ve(&c.caixa))
            {
                let mut buffers = false;
                let que_fazem = |d: &&preparo::Desenho| d.classe == classe && d.faz_sombra;
                for d in c.desenhos.iter().filter(que_fazem) {
                    if !buffers {
                        passe.set_vertex_buffer(0, c.vertices.slice(..));
                        passe.set_vertex_buffer(1, c.instancias.slice(..));
                        passe.set_index_buffer(c.indices.slice(..), wgpu::IndexFormat::Uint32);
                        buffers = true;
                    }
                    if pilha != d.pilha {
                        pilha = d.pilha;
                        if let Some(g) = self.grupos_da_sombra.get(pilha) {
                            passe.set_bind_group(1, g, &[]);
                        }
                    }
                    passe.draw_indexed(d.indices.clone(), 0, d.instancias.clone());
                    desenhos += 1;
                }
            }
        }
        desenhos
    }

    pub(crate) fn vertices_da_sombra() -> [wgpu::VertexBufferLayout<'static>; 2] {
        [VERTICES, INSTANCIAS]
    }

    #[must_use]
    pub fn contagem(&self) -> (u32, u64) {
        self.celulas
            .iter()
            .filter(|c| c.visivel)
            .flat_map(|c| &c.desenhos)
            .fold((0, 0), |(d, t), x| {
                (
                    d + 1,
                    t + u64::from(x.indices.len() as u32 / 3) * x.instancias.len() as u64,
                )
            })
    }
}
