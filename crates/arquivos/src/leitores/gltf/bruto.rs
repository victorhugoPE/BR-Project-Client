//! O JSON como vem, e a conferência de cada índice e limite.
use crate::erro::Erro;
use crate::pacote::juntar;
use bytes::Bytes;
use contratos::modelo::{Alfa, Animacao, Canal, Material, Modelo, No, Pele, Primitiva, Valores};
use glam::{Mat4, Quat, Vec3};
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Deserialize)]
pub struct Buffer {
    pub uri: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Vista {
    buffer: usize,
    #[serde(default)]
    byte_offset: usize,
    byte_length: usize,
    byte_stride: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Acessor {
    buffer_view: Option<usize>,
    #[serde(default)]
    byte_offset: usize,
    component_type: u32,
    count: usize,
    #[serde(rename = "type")]
    tipo: String,
    #[serde(default)]
    normalized: bool,
    sparse: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct Prim {
    attributes: HashMap<String, usize>,
    indices: Option<usize>,
    material: Option<usize>,
    mode: Option<u32>,
}

#[derive(Deserialize)]
struct Malha {
    primitives: Vec<Prim>,
}

#[derive(Deserialize)]
struct RefTextura {
    index: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pbr {
    base_color_texture: Option<RefTextura>,
    base_color_factor: Option<[f32; 4]>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MaterialBruto {
    #[serde(default)]
    name: String,
    pbr_metallic_roughness: Option<Pbr>,
    alpha_mode: Option<String>,
    alpha_cutoff: Option<f32>,
    #[serde(default)]
    double_sided: bool,
    #[serde(default)]
    extras: serde_json::Value,
}

#[derive(Deserialize)]
struct Basisu {
    source: usize,
}

#[derive(Deserialize)]
struct Extensoes {
    #[serde(rename = "KHR_texture_basisu")]
    basisu: Option<Basisu>,
}

#[derive(Deserialize)]
struct Textura {
    source: Option<usize>,
    extensions: Option<Extensoes>,
}

#[derive(Deserialize)]
struct Imagem {
    uri: Option<String>,
}

#[derive(Deserialize)]
struct NoBruto {
    #[serde(default)]
    name: String,
    #[serde(default)]
    children: Vec<usize>,
    translation: Option<[f32; 3]>,
    rotation: Option<[f32; 4]>,
    scale: Option<[f32; 3]>,
    matrix: Option<serde_json::Value>,
    mesh: Option<usize>,
    skin: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PeleBruta {
    joints: Vec<usize>,
    inverse_bind_matrices: usize,
}

#[derive(Deserialize)]
struct Amostrador {
    input: usize,
    output: usize,
    interpolation: Option<String>,
}

#[derive(Deserialize)]
struct Alvo {
    node: Option<usize>,
    path: String,
}

#[derive(Deserialize)]
struct CanalBruto {
    sampler: usize,
    target: Alvo,
}

#[derive(Deserialize)]
struct AnimacaoBruta {
    #[serde(default)]
    name: String,
    channels: Vec<CanalBruto>,
    samplers: Vec<Amostrador>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Documento {
    #[serde(default)]
    pub buffers: Vec<Buffer>,
    #[serde(default)]
    buffer_views: Vec<Vista>,
    #[serde(default)]
    accessors: Vec<Acessor>,
    #[serde(default)]
    meshes: Vec<Malha>,
    #[serde(default)]
    materials: Vec<MaterialBruto>,
    #[serde(default)]
    textures: Vec<Textura>,
    #[serde(default)]
    images: Vec<Imagem>,
    #[serde(default)]
    nodes: Vec<NoBruto>,
    #[serde(default)]
    skins: Vec<PeleBruta>,
    #[serde(default)]
    animations: Vec<AnimacaoBruta>,
}

/// Um accessor conferido: itens colados um no outro.
struct Vetor {
    dados: Bytes,
    componente: usize,
    itens: usize,
}

impl Vetor {
    fn quantos(&self) -> usize {
        self.dados.len() / (self.componente * self.itens)
    }

    fn floats<const N: usize>(&self) -> Vec<[f32; N]> {
        let (floats, _) = self.dados.as_chunks::<4>();
        floats
            .as_chunks::<N>()
            .0
            .iter()
            .map(|c| c.map(f32::from_le_bytes))
            .collect()
    }

    fn inteiros(&self) -> impl Iterator<Item = u32> + '_ {
        self.dados.chunks_exact(self.componente).map(|b| {
            let mut q = [0; 4];
            q[..b.len()].copy_from_slice(b);
            u32::from_le_bytes(q)
        })
    }
}

/// 5121 u8, 5123 u16, 5125 u32, 5126 f32.
const F32: u32 = 5126;

pub struct Leitura<'a> {
    pub onde: &'a str,
    pub d: Documento,
    pub buffers: &'a [Bytes],
    pub pasta: &'a str,
}

impl Leitura<'_> {
    fn ruim(&self, m: &str) -> Erro {
        Erro::formato(self.onde, m)
    }

    /// Accessor `i`, que deve ter `itens` componentes de um dos `tipos`.
    fn vetor(&self, i: usize, itens: usize, tipos: &[u32]) -> Result<Vetor, Erro> {
        let a = self
            .d
            .accessors
            .get(i)
            .ok_or_else(|| self.ruim("accessor inexistente"))?;
        let nome = match itens {
            1 => "SCALAR",
            2 => "VEC2",
            3 => "VEC3",
            4 => "VEC4",
            _ => "MAT4",
        };
        if a.sparse.is_some()
            || a.normalized
            || a.tipo != nome
            || !tipos.contains(&a.component_type)
        {
            return Err(self.ruim("accessor com formato não suportado"));
        }
        let componente = match a.component_type {
            5121 => 1,
            5123 => 2,
            _ => 4,
        };
        let vista = a
            .buffer_view
            .and_then(|v| self.d.buffer_views.get(v))
            .ok_or_else(|| self.ruim("bufferView inexistente"))?;
        let buffer = self
            .buffers
            .get(vista.buffer)
            .ok_or_else(|| self.ruim("buffer inexistente"))?;
        let item = componente * itens;
        let passo = vista.byte_stride.unwrap_or(item);
        let fora = || self.ruim("accessor fora do buffer");
        if passo < item || a.count > buffer.len() / item {
            return Err(fora());
        }
        let extensao = match a.count {
            0 => 0,
            n => (n - 1)
                .checked_mul(passo)
                .and_then(|v| v.checked_add(item))
                .ok_or_else(fora)?,
        };
        let inicio = vista
            .byte_offset
            .checked_add(a.byte_offset)
            .ok_or_else(fora)?;
        let cabe = a
            .byte_offset
            .checked_add(extensao)
            .is_some_and(|f| f <= vista.byte_length);
        let fim = inicio.checked_add(extensao).ok_or_else(fora)?;
        if !cabe || fim > buffer.len() {
            return Err(fora());
        }
        let dados = if passo == item {
            buffer.slice(inicio..fim)
        } else {
            let mut v = Vec::with_capacity(a.count * item);
            for n in 0..a.count {
                v.extend_from_slice(&buffer[inicio + n * passo..inicio + n * passo + item]);
            }
            v.into()
        };
        Ok(Vetor {
            dados,
            componente,
            itens,
        })
    }

    fn atributo(
        &self,
        p: &Prim,
        nome: &str,
        itens: usize,
        tipos: &[u32],
        quantos: usize,
    ) -> Result<Option<Vetor>, Erro> {
        let Some(&i) = p.attributes.get(nome) else {
            return Ok(None);
        };
        let v = self.vetor(i, itens, tipos)?;
        if v.quantos() != quantos {
            return Err(self.ruim("atributos com contagens diferentes"));
        }
        Ok(Some(v))
    }

    fn primitiva(&self, p: &Prim) -> Result<Primitiva, Erro> {
        if p.mode.unwrap_or(4) != 4 {
            return Err(self.ruim("só triângulos"));
        }
        let pos = p
            .attributes
            .get("POSITION")
            .ok_or_else(|| self.ruim("sem POSITION"))?;
        let posicoes = self.vetor(*pos, 3, &[F32])?.floats::<3>();
        let n = posicoes.len();
        let indices: Vec<u32> = match p.indices {
            Some(i) => self.vetor(i, 1, &[5121, 5123, 5125])?.inteiros().collect(),
            None => (0..u32::try_from(n).map_err(|_| self.ruim("grande demais"))?).collect(),
        };
        if indices.iter().any(|&v| v as usize >= n) {
            return Err(self.ruim("índice fora dos vértices"));
        }
        if p.material.is_some_and(|m| m >= self.d.materials.len()) {
            return Err(self.ruim("material inexistente"));
        }
        let vec2 = |nome| {
            self.atributo(p, nome, 2, &[F32], n)
                .map(|v| v.map(|v| v.floats::<2>()).unwrap_or_default())
        };
        Ok(Primitiva {
            normais: self
                .atributo(p, "NORMAL", 3, &[F32], n)?
                .map(|v| v.floats::<3>())
                .unwrap_or_default(),
            uvs: vec2("TEXCOORD_0")?,
            uvs_luz: vec2("TEXCOORD_1")?,
            cores: Vec::new(),
            ossos: self
                .atributo(p, "JOINTS_0", 4, &[5121, 5123], n)?
                .map(|v| {
                    let j: Vec<u16> = v.inteiros().map(|j| j as u16).collect();
                    j.as_chunks::<4>().0.to_vec()
                })
                .unwrap_or_default(),
            pesos: self
                .atributo(p, "WEIGHTS_0", 4, &[F32], n)?
                .map(|v| v.floats::<4>())
                .unwrap_or_default(),
            posicoes,
            indices,
            material: p.material,
        })
    }

    /// Nome da textura do material; o PNG é o nome, o KTX2 se acha por ele.
    fn textura(&self, indice: usize) -> Result<String, Erro> {
        let t = self
            .d
            .textures
            .get(indice)
            .ok_or_else(|| self.ruim("textura inexistente"))?;
        let basisu = t.extensions.as_ref().and_then(|e| e.basisu.as_ref());
        t.source
            .or(basisu.map(|b| b.source))
            .and_then(|i| self.d.images.get(i))
            .and_then(|i| i.uri.as_deref())
            .map(|u| juntar(self.pasta, u))
            .ok_or_else(|| self.ruim("imagem sem arquivo"))
    }

    fn material(&self, m: &MaterialBruto) -> Result<Material, Erro> {
        let pbr = m.pbr_metallic_roughness.as_ref();
        Ok(Material {
            nome: m.name.clone(),
            textura: pbr
                .and_then(|p| p.base_color_texture.as_ref())
                .map(|r| self.textura(r.index))
                .transpose()?,
            cor: pbr.and_then(|p| p.base_color_factor).unwrap_or([1.0; 4]),
            alfa: match m.alpha_mode.as_deref() {
                Some("MASK") => Alfa::Recortado(m.alpha_cutoff.unwrap_or(0.5)),
                Some("BLEND") => Alfa::Mistura,
                _ => Alfa::Opaco,
            },
            dois_lados: m.double_sided,
            extras: m.extras.clone(),
        })
    }

    /// Ordem em que o pai vem antes do filho: `ordem[novo] = antigo`, e os pais antigos.
    fn ordem(&self) -> Result<(Vec<usize>, Vec<Option<usize>>), Erro> {
        let total = self.d.nodes.len();
        let mut pais = vec![None; total];
        for (i, n) in self.d.nodes.iter().enumerate() {
            for &f in &n.children {
                if f >= total || pais[f].replace(i).is_some() {
                    return Err(self.ruim("árvore de nós inválida"));
                }
            }
        }
        let mut ordem: Vec<usize> = (0..total).filter(|&i| pais[i].is_none()).collect();
        let mut i = 0;
        while let Some(&n) = ordem.get(i) {
            ordem.extend_from_slice(&self.d.nodes[n].children);
            i += 1;
        }
        // Quem ficou de fora está num ciclo.
        if ordem.len() != total {
            return Err(self.ruim("ciclo nos nós"));
        }
        Ok((ordem, pais))
    }

    fn animacao(&self, a: &AnimacaoBruta, novo: &[usize]) -> Result<Animacao, Erro> {
        let mut duracao = 0f32;
        let mut canais = Vec::with_capacity(a.channels.len());
        for c in &a.channels {
            let Some(antigo) = c.target.node else {
                continue;
            };
            let s = a
                .samplers
                .get(c.sampler)
                .ok_or_else(|| self.ruim("amostrador inexistente"))?;
            if s.interpolation.as_deref().is_some_and(|i| i != "LINEAR") {
                return Err(self.ruim("interpolação não suportada"));
            }
            let tempos: Vec<f32> = self
                .vetor(s.input, 1, &[F32])?
                .floats::<1>()
                .into_iter()
                .map(|[t]| t)
                .collect();
            let vec3 = || {
                self.vetor(s.output, 3, &[F32])
                    .map(|v| v.floats::<3>().into_iter().map(Vec3::from).collect())
            };
            let (valores, quantos) = match c.target.path.as_str() {
                "rotation" => {
                    let v: Vec<Quat> = self
                        .vetor(s.output, 4, &[F32])?
                        .floats::<4>()
                        .into_iter()
                        .map(Quat::from_array)
                        .collect();
                    let n = v.len();
                    (Valores::Giro(v), n)
                }
                "translation" => {
                    let v: Vec<Vec3> = vec3()?;
                    let n = v.len();
                    (Valores::Posicao(v), n)
                }
                "scale" => {
                    let v: Vec<Vec3> = vec3()?;
                    let n = v.len();
                    (Valores::Escala(v), n)
                }
                _ => continue,
            };
            let no = *novo
                .get(antigo)
                .ok_or_else(|| self.ruim("canal de um nó inexistente"))?;
            if quantos != tempos.len() {
                return Err(self.ruim("canal de animação inválido"));
            }
            duracao = duracao.max(tempos.last().copied().unwrap_or(0.0));
            canais.push(Canal {
                no,
                tempos,
                valores,
            });
        }
        Ok(Animacao {
            nome: a.name.clone(),
            duracao,
            canais,
        })
    }

    pub fn montar(self) -> Result<Modelo, Erro> {
        let mut primitivas = Vec::new();
        let mut por_malha = Vec::with_capacity(self.d.meshes.len());
        for m in &self.d.meshes {
            let antes = primitivas.len();
            for p in &m.primitives {
                primitivas.push(self.primitiva(p)?);
            }
            por_malha.push(antes..primitivas.len());
        }
        let (ordem, pais) = self.ordem()?;
        let mut novo = vec![0; ordem.len()];
        for (n, &a) in ordem.iter().enumerate() {
            novo[a] = n;
        }
        let nos = ordem
            .iter()
            .map(|&a| {
                let n = &self.d.nodes[a];
                if n.matrix.is_some() || n.skin.is_some_and(|s| s >= self.d.skins.len()) {
                    return Err(self.ruim("nó inválido"));
                }
                let primitivas = match n.mesh {
                    Some(m) => por_malha
                        .get(m)
                        .ok_or_else(|| self.ruim("malha inexistente"))?
                        .clone()
                        .collect(),
                    None => Vec::new(),
                };
                Ok(No {
                    nome: n.name.clone(),
                    pai: pais[a].map(|p| novo[p]),
                    posicao: n.translation.map(Vec3::from).unwrap_or(Vec3::ZERO),
                    giro: n.rotation.map(Quat::from_array).unwrap_or(Quat::IDENTITY),
                    escala: n.scale.map(Vec3::from).unwrap_or(Vec3::ONE),
                    primitivas,
                    pele: n.skin,
                })
            })
            .collect::<Result<_, _>>()?;
        let peles = self
            .d
            .skins
            .iter()
            .map(|s| {
                let inversas = self.vetor(s.inverse_bind_matrices, 16, &[F32])?;
                let juntas = s
                    .joints
                    .iter()
                    .map(|&j| novo.get(j).copied())
                    .collect::<Option<Vec<_>>>()
                    .filter(|j| j.len() == inversas.quantos())
                    .ok_or_else(|| self.ruim("esqueleto inválido"))?;
                Ok(Pele {
                    juntas,
                    inversas: inversas
                        .floats::<16>()
                        .iter()
                        .map(Mat4::from_cols_array)
                        .collect(),
                })
            })
            .collect::<Result<Vec<_>, Erro>>()?;
        // Junta de vértice tem de caber no esqueleto que o usa.
        for no in &ordem {
            let Some(pele) = self.d.nodes[*no].skin.and_then(|s| peles.get(s)) else {
                continue;
            };
            let malha = self.d.nodes[*no].mesh.and_then(|m| por_malha.get(m));
            let fora = malha.is_some_and(|r| {
                primitivas[r.clone()]
                    .iter()
                    .flat_map(|p| &p.ossos)
                    .flatten()
                    .any(|&j| usize::from(j) >= pele.juntas.len())
            });
            if fora {
                return Err(self.ruim("junta fora do esqueleto"));
            }
        }
        Ok(Modelo {
            materiais: self
                .d
                .materials
                .iter()
                .map(|m| self.material(m))
                .collect::<Result<_, _>>()?,
            primitivas,
            nos,
            peles,
            animacoes: self
                .d
                .animations
                .iter()
                .map(|a| self.animacao(a, &novo))
                .collect::<Result<_, _>>()?,
        })
    }
}
