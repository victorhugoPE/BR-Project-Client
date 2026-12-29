//! `skillmesh.json` + `skillmesh.bin`: as malhas dos MeshEmitter, já em metros da cena.
use crate::erro::ErroEfeitos;
use crate::tabelas::nome_de_textura;
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::ops::Range;

pub const MALHA_DA_FLECHA: &str = "flecha";
/// Nome pedido em `texturas_faltando`: o KTX2 é o de `characters/ktx2/weapons/models/`.
pub const TEXTURA_DA_FLECHA: &str = "weapons/models/wooden_arrow_m00_et";
/// Onde o jogo a serve, com as variantes por aparelho das texturas de personagem.
pub const CAMINHO_DA_TEXTURA_DA_FLECHA: &str = "/characters/weapons/models/wooden_arrow_m00_et.png";

#[derive(Debug, Clone, PartialEq)]
pub struct Secao {
    pub indices: Range<u32>,
    pub base: i32,
    pub textura: String,
    /// A textura tem alfa: no material próprio da malha, mistura em vez de opaco.
    pub com_alfa: bool,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct VerticeDeMalha {
    pub pos: [f32; 3],
    pub uv: [f32; 2],
}

#[derive(Default)]
pub struct Malhas {
    pub vertices: Vec<VerticeDeMalha>,
    pub indices: Vec<u32>,
    pub secoes: Vec<Secao>,
    por_nome: HashMap<String, Range<usize>>,
}

#[derive(Deserialize)]
struct Sub {
    i0: u32,
    n: u32,
    t: Option<usize>,
}
#[derive(Deserialize)]
struct Registro {
    v0: usize,
    nv: usize,
    s: Vec<Sub>,
}
#[derive(Deserialize)]
struct Indice {
    nv: usize,
    ni: usize,
    tex: Vec<String>,
    texa: Vec<u8>,
    mesh: HashMap<String, Registro>,
}

impl Malhas {
    pub fn carregar(json: &[u8], bin: &[u8]) -> Result<Self, ErroEfeitos> {
        let j: Indice =
            serde_json::from_slice(json).map_err(|e| ErroEfeitos::Json("skillmesh.json", e))?;
        let curto = || ErroEfeitos::Formato("skillmesh.bin");
        let (pos, resto) = bin.split_at_checked(j.nv * 12).ok_or_else(curto)?;
        let (uv, resto) = resto.split_at_checked(j.nv * 8).ok_or_else(curto)?;
        let idx = resto.get(..j.ni * 2).ok_or_else(curto)?;
        let f = |b: &[u8], i: usize| {
            f32::from_le_bytes([b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3]])
        };
        let vertices = (0..j.nv)
            .map(|v| VerticeDeMalha {
                pos: [f(pos, v * 3), f(pos, v * 3 + 1), f(pos, v * 3 + 2)],
                uv: [f(uv, v * 2), f(uv, v * 2 + 1)],
            })
            .collect();
        let indices = idx
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u32::from(u16::from_le_bytes(*c)))
            .collect();
        let mut m = Self {
            vertices,
            indices,
            secoes: Vec::new(),
            por_nome: HashMap::new(),
        };
        let mut nomes: Vec<_> = j.mesh.iter().collect();
        nomes.sort_by(|a, b| a.0.cmp(b.0));
        for (nome, r) in nomes {
            if r.v0 + r.nv > j.nv {
                return Err(curto());
            }
            let inicio = m.secoes.len();
            for s in &r.s {
                let Some(t) = s.t.filter(|&t| t < j.tex.len()) else {
                    continue;
                };
                if (s.i0 + s.n) as usize > j.ni {
                    return Err(curto());
                }
                m.secoes.push(Secao {
                    indices: s.i0..s.i0 + s.n,
                    base: r.v0 as i32,
                    textura: nome_de_textura(&j.tex[t]),
                    com_alfa: j.texa.get(t).is_some_and(|&a| a != 0),
                });
            }
            m.por_nome.insert(nome.clone(), inicio..m.secoes.len());
        }
        Ok(m)
    }

    /// Junta às malhas a flecha do arco (`wooden_arrow_m00_et.gltf` + `.bin`, um só primitivo).
    pub fn acrescentar_flecha(&mut self, gltf: &[u8], bin: &[u8]) -> Result<(), ErroEfeitos> {
        let j: Value =
            serde_json::from_slice(gltf).map_err(|e| ErroEfeitos::Json("flecha.gltf", e))?;
        let erro = || ErroEfeitos::Formato("flecha.gltf");
        let prim = &j["meshes"][0]["primitives"][0];
        // (bytes, quantidade, tipo do componente) de um acessor sem intercalação.
        let acessor = |n: &Value, componentes: usize| {
            let a = &j["accessors"][n.as_u64().ok_or_else(erro)? as usize];
            let v = &j["bufferViews"][a["bufferView"].as_u64().ok_or_else(erro)? as usize];
            let tipo = a["componentType"].as_u64().ok_or_else(erro)?;
            let largura = if tipo == 5123 { 2 } else { 4 };
            let n = a["count"].as_u64().ok_or_else(erro)? as usize;
            let de = (v["byteOffset"].as_u64().unwrap_or(0) + a["byteOffset"].as_u64().unwrap_or(0))
                as usize;
            let dados = bin
                .get(de..de + n * componentes * largura)
                .ok_or_else(erro)?;
            Ok::<_, ErroEfeitos>((dados, n, tipo))
        };
        let reais = |b: &[u8]| -> Vec<f32> {
            b.as_chunks::<4>()
                .0
                .iter()
                .map(|c| f32::from_le_bytes(*c))
                .collect()
        };
        let (pos, n, _) = acessor(&prim["attributes"]["POSITION"], 3)?;
        let (uv, n_uv, _) = acessor(&prim["attributes"]["TEXCOORD_0"], 2)?;
        let (idx, _, tipo) = acessor(&prim["indices"], 1)?;
        if n != n_uv {
            return Err(erro());
        }
        let base = self.vertices.len() as i32;
        for (p, t) in reais(pos)
            .as_chunks::<3>()
            .0
            .iter()
            .zip(reais(uv).as_chunks::<2>().0)
        {
            self.vertices.push(VerticeDeMalha {
                pos: [p[0], p[1], p[2]],
                // O sombreador inverte V (texturas de efeito de baixo para cima); a do glTF não.
                uv: [t[0], 1.0 - t[1]],
            });
        }
        let inicio = self.indices.len() as u32;
        if tipo == 5123 {
            self.indices.extend(
                idx.as_chunks::<2>()
                    .0
                    .iter()
                    .map(|c| u32::from(u16::from_le_bytes(*c))),
            );
        } else {
            self.indices.extend(
                idx.as_chunks::<4>()
                    .0
                    .iter()
                    .map(|c| u32::from_le_bytes(*c)),
            );
        }
        let secao = self.secoes.len();
        self.secoes.push(Secao {
            indices: inicio..self.indices.len() as u32,
            base,
            textura: TEXTURA_DA_FLECHA.to_owned(),
            com_alfa: false,
        });
        self.por_nome
            .insert(MALHA_DA_FLECHA.to_owned(), secao..secao + 1);
        Ok(())
    }

    /// Acrescenta as malhas de `outra` cujo nome ainda não existe.
    pub fn juntar(&mut self, outra: &Malhas) {
        let (base_v, base_i) = (self.vertices.len() as i32, self.indices.len() as u32);
        let mut nomes: Vec<_> = outra
            .por_nome
            .iter()
            .filter(|(n, _)| !self.por_nome.contains_key(*n))
            .collect();
        if nomes.is_empty() {
            return;
        }
        nomes.sort_by(|a, b| a.0.cmp(b.0));
        self.vertices.extend_from_slice(&outra.vertices);
        self.indices.extend_from_slice(&outra.indices);
        for (nome, secoes) in nomes {
            let inicio = self.secoes.len();
            for s in &outra.secoes[secoes.clone()] {
                self.secoes.push(Secao {
                    indices: s.indices.start + base_i..s.indices.end + base_i,
                    base: s.base + base_v,
                    ..s.clone()
                });
            }
            self.por_nome
                .insert(nome.clone(), inicio..self.secoes.len());
        }
    }

    /// Distância, da origem, do vértice mais afastado da malha; 0 se não há.
    #[must_use]
    pub fn raio(&self, nome: &str) -> f32 {
        let mut raio = 0.0f32;
        for s in &self.secoes[self.secoes_de(nome)] {
            for &i in &self.indices[s.indices.start as usize..s.indices.end as usize] {
                if let Some(v) = self.vertices.get((s.base as u32 + i) as usize) {
                    raio = raio.max(glam::Vec3::from_array(v.pos).length());
                }
            }
        }
        raio
    }

    /// Índices em `secoes` das partes desenháveis de uma malha.
    #[must_use]
    pub fn secoes_de(&self, nome: &str) -> Range<usize> {
        self.por_nome.get(nome).cloned().unwrap_or(0..0)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    /// Um triângulo cujo terceiro vértice fica a `longe` metros.
    fn triangulo(nome: &str, longe: f32) -> Malhas {
        let json = format!(
            r#"{{"nv":3,"ni":3,"tex":["P/{nome}.png"],"texa":[0],
            "mesh":{{"{nome}":{{"v0":0,"nv":3,"s":[{{"i0":0,"n":3,"t":0}}]}}}}}}"#
        );
        let mut bin = Vec::new();
        for v in [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, longe, 0.0f32] {
            bin.extend(v.to_le_bytes());
        }
        bin.extend([0; 24]);
        for i in [0u16, 1, 2] {
            bin.extend(i.to_le_bytes());
        }
        Malhas::carregar(json.as_bytes(), &bin).unwrap()
    }

    #[test]
    fn um_segundo_conjunto_se_junta_sem_trocar_o_que_ja_existe() {
        let mut m = triangulo("a", 2.0);
        m.juntar(&triangulo("b", 5.0));
        m.juntar(&triangulo("a", 9.0));
        assert_eq!((m.raio("a"), m.raio("b"), m.raio("c")), (2.0, 5.0, 0.0));
        assert_eq!((m.vertices.len(), m.secoes.len()), (6, 2));
        let s = &m.secoes[m.secoes_de("b").start];
        assert_eq!((s.base, s.indices.clone()), (3, 3..6));
    }
}
