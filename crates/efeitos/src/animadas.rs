//! `vertmesh.json` + `vertmesh.bin` (VertMeshEmitter): quadros por vértice em metros da cena.
//! Porta de `vertmesh.js`; o vértice mistura dois quadros no sombreador, um relógio por partícula.
use crate::erro::ErroEfeitos;
use crate::particulas::UU;
use crate::tabelas::nome_de_textura;
use serde::Deserialize;
use std::collections::HashMap;
use std::ops::Range;

pub const QUADROS_POR_SEGUNDO: f32 = 30.0;

#[repr(C)]
#[derive(Debug, Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct VerticeAnimado {
    pub vertice: u32,
    pub uv: [f32; 2],
}

#[derive(Debug, Clone, PartialEq)]
pub struct SecaoAnimada {
    pub vertices: Range<u32>,
    pub textura: String,
    pub com_alfa: bool,
}

#[derive(Debug, Clone)]
pub struct MalhaAnimada {
    /// Primeiro vértice do primeiro quadro em `quadros`.
    pub base: u32,
    pub vertices_por_quadro: u32,
    /// Quadros do laço da sequência.
    pub sequencia: u32,
    pub secoes: Range<usize>,
}

#[derive(Default)]
pub struct MalhasAnimadas {
    pub quadros: Vec<[f32; 4]>,
    pub cantos: Vec<VerticeAnimado>,
    pub secoes: Vec<SecaoAnimada>,
    malhas: HashMap<String, MalhaAnimada>,
}

#[derive(Deserialize)]
struct Contagens {
    frames: usize,
    corners: usize,
    uv: usize,
    texnum: usize,
}
#[derive(Deserialize)]
struct Registro {
    co: usize,
    fo: usize,
    nf: usize,
    np: usize,
    nv: usize,
    seq: u32,
    tex: Vec<Option<usize>>,
    to: usize,
    uo: usize,
}
#[derive(Deserialize)]
struct Indice {
    counts: Contagens,
    mesh: HashMap<String, Registro>,
    tex: Vec<String>,
    texa: Vec<u8>,
}

/// Par de quadros e a mistura para uma partícula com `idade` segundos (`writeFrames`).
#[must_use]
pub fn quadros_na_idade(idade: f32, taxa: f32, sequencia: u32) -> (u32, u32, f32) {
    let n = sequencia.max(1);
    let taxa = if taxa > 0.0 { taxa } else { 1.0 };
    let w = (idade.max(0.0) * QUADROS_POR_SEGUNDO * taxa) % n as f32;
    let f0 = (w.floor() as u32).min(n - 1);
    (f0, (f0 + 1) % n, w - f0 as f32)
}

impl MalhasAnimadas {
    pub fn carregar(json: &[u8], bin: &[u8]) -> Result<Self, ErroEfeitos> {
        let j: Indice =
            serde_json::from_slice(json).map_err(|e| ErroEfeitos::Json("vertmesh.json", e))?;
        let curto = || ErroEfeitos::Formato("vertmesh.bin");
        let alinhado = |n: usize| (n + 3) & !3;
        let c = &j.counts;
        let inicios = [
            0,
            alinhado(c.frames * 2),
            alinhado(c.frames * 2) + alinhado(c.corners * 2),
            alinhado(c.frames * 2) + alinhado(c.corners * 2) + alinhado(c.uv),
        ];
        let fatia = |i: usize, n: usize| bin.get(inicios[i]..inicios[i] + n).ok_or_else(curto);
        let (quadros, cantos, uv, texnum) = (
            fatia(0, c.frames * 2)?,
            fatia(1, c.corners * 2)?,
            fatia(2, c.uv)?,
            fatia(3, c.texnum)?,
        );
        let q = |i: usize| {
            quadros
                .get(i * 2..i * 2 + 2)
                .map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) * UU)
                .ok_or_else(curto)
        };
        let mut m = Self::default();
        let mut nomes: Vec<_> = j.mesh.iter().collect();
        nomes.sort_by(|a, b| a.0.cmp(b.0));
        for (nome, r) in nomes {
            let base = m.quadros.len() as u32;
            for v in 0..r.nv * r.nf {
                let i = r.fo + v * 3;
                // UE (x, y, z) para a cena (x, z, -y).
                m.quadros.push([q(i)?, q(i + 2)?, -q(i + 1)?, 0.0]);
            }
            let inicio = m.secoes.len();
            let mut por_textura: Vec<(usize, Vec<usize>)> = Vec::new();
            for p in 0..r.np {
                let slot = usize::from(*texnum.get(r.to + p).ok_or_else(curto)?);
                let Some(&Some(t)) = r.tex.get(slot.min(r.tex.len().saturating_sub(1))) else {
                    continue;
                };
                match por_textura.iter_mut().find(|x| x.0 == t) {
                    Some(x) => x.1.push(p),
                    None => por_textura.push((t, vec![p])),
                }
            }
            for (t, poligonos) in por_textura {
                let comeco = m.cantos.len() as u32;
                for p in poligonos {
                    for k in 0..3 {
                        let o = (r.co + p * 3 + k) * 2;
                        let v = cantos.get(o..o + 2).ok_or_else(curto)?;
                        let v = u16::from_le_bytes([v[0], v[1]]);
                        if usize::from(v) >= r.nv {
                            return Err(curto());
                        }
                        let u = r.uo + p * 6 + k * 2;
                        let u = uv.get(u..u + 2).ok_or_else(curto)?;
                        m.cantos.push(VerticeAnimado {
                            vertice: u32::from(v),
                            uv: [f32::from(u[0]) / 255.0, f32::from(u[1]) / 255.0],
                        });
                    }
                }
                let Some(nome_tex) = j.tex.get(t) else {
                    return Err(curto());
                };
                m.secoes.push(SecaoAnimada {
                    vertices: comeco..m.cantos.len() as u32,
                    textura: nome_de_textura(nome_tex),
                    com_alfa: j.texa.get(t).is_some_and(|&a| a != 0),
                });
            }
            m.malhas.insert(
                nome.clone(),
                MalhaAnimada {
                    base,
                    vertices_por_quadro: r.nv as u32,
                    sequencia: r.seq.min(r.nf as u32),
                    secoes: inicio..m.secoes.len(),
                },
            );
        }
        Ok(m)
    }

    /// Distância, da origem, do vértice mais afastado em qualquer quadro do laço; 0 se não há.
    #[must_use]
    pub fn raio(&self, nome: &str) -> f32 {
        let Some(m) = self.malha(nome) else {
            return 0.0;
        };
        let n = (m.vertices_por_quadro * m.sequencia.max(1)) as usize;
        self.quadros
            .iter()
            .skip(m.base as usize)
            .take(n)
            .map(|q| glam::Vec3::new(q[0], q[1], q[2]).length())
            .fold(0.0, f32::max)
    }

    /// Acrescenta as malhas de `outra` cujo nome ainda não existe.
    pub fn juntar(&mut self, outra: &MalhasAnimadas) {
        let (base_q, base_c) = (self.quadros.len() as u32, self.cantos.len() as u32);
        let mut nomes: Vec<_> = outra
            .malhas
            .iter()
            .filter(|(n, _)| !self.malhas.contains_key(*n))
            .collect();
        if nomes.is_empty() {
            return;
        }
        nomes.sort_by(|a, b| a.0.cmp(b.0));
        self.quadros.extend_from_slice(&outra.quadros);
        self.cantos.extend_from_slice(&outra.cantos);
        for (nome, m) in nomes {
            let inicio = self.secoes.len();
            for s in &outra.secoes[m.secoes.clone()] {
                self.secoes.push(SecaoAnimada {
                    vertices: s.vertices.start + base_c..s.vertices.end + base_c,
                    ..s.clone()
                });
            }
            self.malhas.insert(
                nome.clone(),
                MalhaAnimada {
                    base: m.base + base_q,
                    secoes: inicio..self.secoes.len(),
                    ..m.clone()
                },
            );
        }
    }

    #[must_use]
    pub fn malha(&self, nome: &str) -> Option<&MalhaAnimada> {
        self.malhas.get(nome)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn relogio_de_30_quadros_em_laco() {
        assert_eq!(quadros_na_idade(0.0, 1.0, 4), (0, 1, 0.0));
        let (a, b, t) = quadros_na_idade(3.5 / 30.0, 1.0, 4);
        assert_eq!((a, b), (3, 0));
        assert!((t - 0.5).abs() < 1e-3);
        assert_eq!(quadros_na_idade(1.0 / 30.0, 2.0, 4).0, 2);
    }

    #[test]
    fn monta_vertices_por_textura_em_metros() {
        let json = br#"{"counts":{"frames":18,"corners":3,"uv":6,"texnum":1},
          "mesh":{"m":{"co":0,"fo":0,"nf":2,"np":1,"nv":3,"seq":2,"tex":[0],"to":0,"uo":0}},
          "tex":["P/t.png"],"texa":[1]}"#;
        let mut bin = Vec::new();
        for i in 0..18i16 {
            bin.extend((i * 100).to_le_bytes());
        }
        for i in [0u16, 1, 2] {
            bin.extend(i.to_le_bytes());
        }
        bin.extend([0, 0]);
        bin.extend([0, 0, 255, 0, 255, 255, 0, 0]);
        bin.extend([0, 0, 0, 0]);
        let m = MalhasAnimadas::carregar(json, &bin).unwrap();
        let r = m.malha("m").unwrap();
        assert_eq!((r.vertices_por_quadro, r.sequencia), (3, 2));
        assert_eq!(m.quadros.len(), 6);
        assert_eq!(m.quadros[0], [0.0, 2.0, -1.0, 0.0]);
        assert_eq!(m.cantos[1].uv, [1.0, 0.0]);
        assert_eq!(m.secoes[0].textura, "P/t");
        assert!(m.secoes[0].com_alfa);

        let mut todas = MalhasAnimadas {
            quadros: vec![[0.0; 4]; 2],
            ..Default::default()
        };
        todas.juntar(&m);
        todas.juntar(&m);
        let r = todas.malha("m").unwrap();
        assert_eq!((r.base, todas.quadros.len(), todas.secoes.len()), (2, 8, 1));
    }
}
