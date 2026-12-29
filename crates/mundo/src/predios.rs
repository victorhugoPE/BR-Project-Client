//! Prédios (BSP): pedaços de 48 m, textura com a luz gravada por hora, mais as luzes do quadro, por ponto.
use crate::corte::{Caixa, Visao};
use crate::entrada::{LuzGravada, Predios};
use crate::globais::{entrada_textura, grupo, layout};
use crate::objetos::preparo::matrizes_dos_nos;
use crate::sombra::{Caster, DesenhoDaSombra};
use crate::textura::{Molde, Pilha, lisa};
use bytemuck::{Pod, Zeroable};
use contratos::medidas::l2_para_cena;
use contratos::modelo::{Alfa, Modelo};
use glam::Vec3;
use placa::{Dono, Fase, Placa, Receita};
use std::collections::{BTreeMap, HashMap};
use std::ops::Range;

pub const SEM_LUZ: u16 = u16::MAX;

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct Vertice {
    pub posicao: [f32; 3],
    pub uv: [f32; 2],
    pub uv_luz: [f32; 2],
    /// Camada da textura, folha de luz (65535 sem), corte do alfa x1000, 1 se o desenho pode deslizar.
    pub dados: [u16; 4],
}

const VERTICES: wgpu::VertexBufferLayout<'static> = wgpu::VertexBufferLayout {
    array_stride: size_of::<Vertice>() as u64,
    step_mode: wgpu::VertexStepMode::Vertex,
    attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x2, 2 => Float32x2, 3 => Uint16x4],
};

/// Quanto a luz gravada pesa. `Atual` é o do cliente anterior: o three divide o "2x" dele por PI e a tela
/// recebe 1,19x. `Forte` é o 2x do cliente original e o padrão daqui (decisão do dono, 25/12).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Clareamento {
    Atual,
    Leve,
    Medio,
    #[default]
    Forte,
}

/// Pisos construídos de pedra irregular, grama e terra, vistos um a um nas 18 cidades (28/12): o
/// desenho desliza de trecho em trecho sem que se note o corte. Tijolo, laje e mosaico ficam fora.
const PEDRA_SOLTA: &[&str] = &[
    "Aden_V_lawn",
    "Giran_floor03",
    "Gl_CV_floor",
    "Gl_CV_floor01",
    "Gl_CV_wall04",
    "elf_vi_201",
    "interior_A_d_wall05",
    "sp_v_wall12c",
];

/// `/scenes/19_21/bsp/Gl_CV_floor.png` -> desliza?
fn desliza(textura: Option<&str>) -> bool {
    let nome = textura.and_then(|t| t.rsplit('/').next());
    let nome = nome.and_then(|n| n.split('.').next());
    nome.is_some_and(|n| PEDRA_SOLTA.iter().any(|p| p.eq_ignore_ascii_case(n)))
}

macro_rules! codigo {
    ($ganho:literal, $tempo:literal) => {
        concat!(
            placa::sombra_wgsl!(),
            include_str!("comum.wgsl"),
            include_str!($tempo),
            include_str!("hexagonos.wgsl"),
            "const GANHO_DA_LUZ: f32 = ",
            $ganho,
            ";\n",
            include_str!("predios.wgsl")
        )
    };
}

impl Clareamento {
    pub const TODOS: [Self; 4] = [Self::Atual, Self::Leve, Self::Medio, Self::Forte];

    /// Multiplicador em linear: `m.powf(2.2)`, com `m` = 2/PI^(1/2,2), 1,4, 1,65 e 2.
    #[must_use]
    pub const fn ganho(self) -> f32 {
        match self {
            Self::Atual => 1.462_568,
            Self::Leve => 2.096_398,
            Self::Medio => 3.009_3,
            Self::Forte => 4.594_793,
        }
    }

    const fn codigo(self, molhado: bool) -> &'static str {
        match (self, molhado) {
            (Self::Atual, false) => codigo!("1.462568", "seco.wgsl"),
            (Self::Leve, false) => codigo!("2.096398", "seco.wgsl"),
            (Self::Medio, false) => codigo!("3.009300", "seco.wgsl"),
            (Self::Forte, false) => codigo!("4.594793", "seco.wgsl"),
            (Self::Atual, true) => codigo!("1.462568", "molhado.wgsl"),
            (Self::Leve, true) => codigo!("2.096398", "molhado.wgsl"),
            (Self::Medio, true) => codigo!("3.009300", "molhado.wgsl"),
            (Self::Forte, true) => codigo!("4.594793", "molhado.wgsl"),
        }
    }
}

struct Pedaco {
    caixa: Caixa,
    centro: Vec3,
    desenhos: Vec<(usize, Range<u32>)>,
}

/// Geometria de um pedaço já separada por pilha de textura.
pub struct Geometria {
    pub vertices: Vec<Vertice>,
    pub indices: Vec<u32>,
    pedacos: Vec<Pedaco>,
    /// Para o raio: triângulos em cena.
    pub triangulos: Vec<[Vec3; 3]>,
}

/// `vagas[material]` = (pilha, camada).
#[must_use]
pub fn geometria(m: &Modelo, vagas: &[(usize, u16)]) -> Geometria {
    let mut g = Geometria {
        vertices: Vec::new(),
        indices: Vec::new(),
        pedacos: Vec::new(),
        triangulos: Vec::new(),
    };
    for (no, matriz) in m.nos.iter().zip(matrizes_dos_nos(m)) {
        let mut por_pilha: BTreeMap<usize, Vec<u32>> = BTreeMap::new();
        let mut caixa = Caixa::VAZIA;
        let mut soma = Vec3::ZERO;
        let mut primitivas = 0.0;
        for p in no.primitivas.iter().filter_map(|&i| m.primitivas.get(i)) {
            let n = p.posicoes.len();
            if n == 0 || p.indices.iter().any(|&i| i as usize >= n) {
                continue;
            }
            let material = p.material.unwrap_or(0);
            let (pilha, camada) = vagas.get(material).copied().unwrap_or((0, 0));
            let mat = m.materiais.get(material);
            let folha = mat
                .and_then(|m| m.extras.get("lightmapSheet"))
                .and_then(serde_json::Value::as_u64)
                .map_or(SEM_LUZ, |f| f as u16);
            let corte = mat.map_or(0.0, |m| match m.alfa {
                Alfa::Recortado(c) => c,
                _ => 0.0,
            });
            let solta = u16::from(desliza(mat.and_then(|m| m.textura.as_deref())));
            let base = g.vertices.len() as u32;
            let pontos: Vec<Vec3> = p
                .posicoes
                .iter()
                .map(|&v| {
                    let l2 = matriz.transform_point3(v.into());
                    l2_para_cena(l2.x, l2.y, l2.z)
                })
                .collect();
            let mut local = Caixa::VAZIA;
            for (i, &pos) in pontos.iter().enumerate() {
                local.crescer(pos);
                g.vertices.push(Vertice {
                    posicao: pos.to_array(),
                    uv: p.uvs.get(i).copied().unwrap_or_default(),
                    uv_luz: p.uvs_luz.get(i).copied().unwrap_or_default(),
                    dados: [camada, folha, (corte * 1000.0) as u16, solta],
                });
            }
            caixa.juntar(&local);
            soma += local.centro();
            primitivas += 1.0;
            por_pilha
                .entry(pilha)
                .or_default()
                .extend(p.indices.iter().map(|i| i + base));
            g.triangulos.extend(
                p.indices
                    .as_chunks::<3>()
                    .0
                    .iter()
                    .map(|t| [0, 1, 2].map(|k| pontos[t[k] as usize])),
            );
        }
        if por_pilha.is_empty() {
            continue;
        }
        let desenhos = por_pilha
            .into_iter()
            .map(|(pilha, ind)| {
                let i0 = g.indices.len() as u32;
                g.indices.extend(ind);
                (pilha, i0..g.indices.len() as u32)
            })
            .collect();
        g.pedacos.push(Pedaco {
            caixa,
            centro: soma / f32::max(primitivas, 1.0),
            desenhos,
        });
    }
    g
}

/// Prédios de um mapa na placa.
pub struct PrediosNaPlaca {
    vertices: Dono<wgpu::Buffer>,
    indices: Dono<wgpu::Buffer>,
    pilhas: Vec<Pilha>,
    pedacos: Vec<Pedaco>,
    visiveis: Vec<bool>,
    grupos: Vec<wgpu::BindGroup>,
    grupos_da_sombra: Vec<wgpu::BindGroup>,
    luzes: Pilha,
    /// Variantes de luz que já chegaram (bit por variante).
    variantes: u8,
    pub triangulos: Vec<[Vec3; 3]>,
    pub bytes_textura: usize,
    pub bytes_geometria: usize,
}

#[derive(Default)]
pub struct DesenhoDePredios {
    /// Vale para os prédios criados depois de mudado.
    pub clarear: Clareamento,
    pub(crate) molhado: bool,
    layout: Option<wgpu::BindGroupLayout>,
    /// O do tempo seco e o do molhado.
    pipelines: [Option<wgpu::RenderPipeline>; 2],
}

impl DesenhoDePredios {
    /// Cria o pipeline de um dos tempos; `false` se não havia o que criar.
    pub(crate) fn garantir(
        &mut self,
        placa: &Placa,
        comum: &wgpu::BindGroupLayout,
        molhado: bool,
    ) -> bool {
        let pipeline = &mut self.pipelines[usize::from(molhado)];
        let (Some(l), None) = (&self.layout, &pipeline) else {
            return false;
        };
        *pipeline = Some(placa.pipeline(
            &Receita {
                rotulo: "predios",
                codigo: self.clarear.codigo(molhado),
                vertices: &[VERTICES],
                fase: Fase::Opaco,
                mistura: None,
                dois_lados: true,
            },
            &[comum, l],
        ));
        true
    }
}

impl PrediosNaPlaca {
    pub fn novo(
        placa: &Placa,
        desenho: &mut DesenhoDePredios,
        comum: &wgpu::BindGroupLayout,
        predios: &Predios,
    ) -> Option<Self> {
        let branco = std::sync::Arc::new(lisa([255; 4]));
        let mut moldes: Vec<(Molde, Vec<_>)> = Vec::new();
        let mut por_nome: HashMap<&str, (usize, u16)> = HashMap::new();
        let vagas: Vec<(usize, u16)> = predios
            .modelo
            .materiais
            .iter()
            .map(|m| {
                let nome = m.textura.as_deref().unwrap_or("");
                *por_nome.entry(nome).or_insert_with(|| {
                    let imagem = predios.texturas.get(nome).unwrap_or(&branco).clone();
                    let molde = Molde::de(&imagem);
                    let pilha = moldes
                        .iter()
                        .position(|(m, _)| *m == molde)
                        .unwrap_or_else(|| {
                            moldes.push((molde, Vec::new()));
                            moldes.len() - 1
                        });
                    moldes[pilha].1.push(imagem);
                    (pilha, (moldes[pilha].1.len() - 1) as u16)
                })
            })
            .collect();
        let g = geometria(&predios.modelo, &vagas);
        if g.indices.is_empty() {
            return None;
        }

        let folhas = predios.luzes.iter().map(|l| l.folha + 1).max().unwrap_or(1);
        let molde_luz = predios
            .luzes
            .first()
            .map_or_else(|| Molde::de(&branco), |l| Molde::de(&l.imagem));
        let luzes = Pilha::nova(&placa.device, molde_luz, folhas * 8);

        let l = desenho
            .layout
            .get_or_insert_with(|| {
                use wgpu::TextureViewDimension::D2Array;
                layout(
                    &placa.device,
                    &[entrada_textura(0, D2Array), entrada_textura(1, D2Array)],
                )
            })
            .clone();
        desenho.garantir(placa, comum, desenho.molhado);
        let mut bytes_textura = luzes.bytes;
        let mut pilhas = Vec::new();
        let grupos = moldes
            .into_iter()
            .map(|(molde, imagens)| {
                let pilha = Pilha::nova(&placa.device, molde, imagens.len() as u32);
                for (i, imagem) in (0..).zip(&imagens) {
                    pilha.enviar(&placa.queue, i, imagem);
                }
                bytes_textura += pilha.bytes;
                let g = grupo(
                    &placa.device,
                    &l,
                    &[
                        wgpu::BindingResource::TextureView(&pilha.vista),
                        wgpu::BindingResource::TextureView(&luzes.vista),
                    ],
                );
                pilhas.push(pilha);
                g
            })
            .collect();
        let buffer = |dados: &[u8], uso| Dono::from(placa.buffer_com("predios", dados, uso));
        let v: &[u8] = bytemuck::cast_slice(&g.vertices);
        let i: &[u8] = bytemuck::cast_slice(&g.indices);
        let mut p = Self {
            vertices: buffer(v, wgpu::BufferUsages::VERTEX),
            indices: buffer(i, wgpu::BufferUsages::INDEX),
            visiveis: vec![false; g.pedacos.len()],
            pedacos: g.pedacos,
            pilhas,
            grupos_da_sombra: Vec::new(),
            grupos,
            luzes,
            variantes: 0,
            triangulos: g.triangulos,
            bytes_textura,
            bytes_geometria: v.len() + i.len(),
        };
        // Variante que ainda não chegou mostra a primeira que veio, nunca preto.
        for luz in &predios.luzes {
            if p.variantes == 0 {
                for variante in 0..8 {
                    p.luz(
                        placa,
                        &LuzGravada {
                            variante,
                            ..luz.clone()
                        },
                    );
                }
                p.variantes = 0;
            }
            p.luz(placa, luz);
        }
        Some(p)
    }

    /// Uma variante de luz que chegou (no começo ou quando a hora muda).
    pub fn luz(&mut self, placa: &Placa, l: &LuzGravada) {
        let camada = l.folha * 8 + u32::from(l.variante & 7);
        if camada < self.luzes.textura.depth_or_array_layers()
            && Molde::de(&l.imagem) == self.luzes.molde
        {
            self.luzes.enviar(&placa.queue, camada, &l.imagem);
            self.variantes |= 1 << (l.variante & 7);
        }
    }

    #[must_use]
    pub fn variantes(&self) -> u8 {
        self.variantes
    }

    pub fn preparar(&mut self, visao: &Visao, olho: Vec3, alcance: f32) {
        for (v, p) in self.visiveis.iter_mut().zip(&self.pedacos) {
            *v = p.centro.distance(olho) < alcance && visao.ve(&p.caixa);
        }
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
        let Some(pipeline) = desenho.pipeline(Caster::Predio) else {
            return 0;
        };
        if self.grupos_da_sombra.len() != self.pilhas.len() {
            self.grupos_da_sombra = self
                .pilhas
                .iter()
                .filter_map(|p| desenho.grupo(placa, &p.vista))
                .collect();
        }
        passe.set_pipeline(pipeline);
        passe.set_vertex_buffer(0, self.vertices.slice(..));
        passe.set_index_buffer(self.indices.slice(..), wgpu::IndexFormat::Uint32);
        for (pilha, grupo) in self.grupos_da_sombra.iter().enumerate() {
            let mut ligado = false;
            let pedacos = self
                .pedacos
                .iter()
                .skip(fatia as usize)
                .step_by(de as usize);
            for p in pedacos.filter(|p| visao.ve(&p.caixa)) {
                for (_, faixa) in p.desenhos.iter().filter(|d| d.0 == pilha) {
                    if !ligado {
                        passe.set_bind_group(1, grupo, &[]);
                        ligado = true;
                    }
                    passe.draw_indexed(faixa.clone(), 0, 0..1);
                    desenhos += 1;
                }
            }
        }
        desenhos
    }

    pub(crate) fn vertices_da_sombra() -> wgpu::VertexBufferLayout<'static> {
        VERTICES
    }

    pub fn desenhar(&self, desenho: &DesenhoDePredios, passe: &mut wgpu::RenderPass<'_>) {
        let Some(pipeline) = &desenho.pipelines[usize::from(desenho.molhado)] else {
            return;
        };
        passe.set_pipeline(pipeline);
        passe.set_vertex_buffer(0, self.vertices.slice(..));
        passe.set_index_buffer(self.indices.slice(..), wgpu::IndexFormat::Uint32);
        for (pilha, grupo) in self.grupos.iter().enumerate() {
            let mut ligado = false;
            for (p, _) in self.pedacos.iter().zip(&self.visiveis).filter(|(_, v)| **v) {
                for (_, faixa) in p.desenhos.iter().filter(|d| d.0 == pilha) {
                    if !ligado {
                        passe.set_bind_group(2, grupo, &[]);
                        ligado = true;
                    }
                    passe.draw_indexed(faixa.clone(), 0, 0..1);
                }
            }
        }
    }

    #[must_use]
    pub fn contagem(&self) -> (u32, u64) {
        self.pedacos
            .iter()
            .zip(&self.visiveis)
            .filter(|(_, v)| **v)
            .flat_map(|(p, _)| &p.desenhos)
            .fold((0, 0), |(d, t), (_, f)| (d + 1, t + f.len() as u64 / 3))
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    /// Quanto a luz gravada multiplica o texel, medido na tela (gama 2,2).
    fn na_tela(c: Clareamento) -> f32 {
        c.ganho().powf(1.0 / 2.2)
    }

    #[test]
    fn so_a_pedra_irregular_desliza() {
        assert!(desliza(Some("/scenes/19_21/bsp/Gl_CV_floor01.png")));
        assert!(desliza(Some("gl_cv_wall04")));
        // Mosaico, tijolo e quem não tem textura ficam como são.
        assert!(!desliza(Some("/scenes/24_18/bsp/Aden_V_ifloor010.png")));
        assert!(!desliza(Some("/scenes/21_23/bsp/Giran_port_floor4.png")));
        assert!(!desliza(None));
    }

    #[test]
    fn padrao_e_o_do_original_e_atual_e_o_do_referencia() {
        assert_eq!(Clareamento::default(), Clareamento::Forte);
        let atual = 2f32.powf(2.2) / std::f32::consts::PI;
        assert!((Clareamento::Atual.ganho() - atual).abs() < 1e-4);
    }

    #[test]
    fn forte_e_o_modulate_2x_do_original() {
        assert!((na_tela(Clareamento::Forte) - 2.0).abs() < 1e-4);
    }

    #[test]
    fn niveis_em_ordem() {
        assert!((na_tela(Clareamento::Leve) - 1.4).abs() < 1e-4);
        assert!((na_tela(Clareamento::Medio) - 1.65).abs() < 1e-4);
    }

    #[test]
    fn o_shader_recebe_o_mesmo_ganho() {
        for c in Clareamento::TODOS {
            let texto = format!("const GANHO_DA_LUZ: f32 = {:.6};", c.ganho());
            for molhado in [false, true] {
                assert!(c.codigo(molhado).contains(&texto), "{c:?}: falta {texto}");
            }
        }
    }
}
