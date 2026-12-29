//! `ChaoPreparado` em blocos de bytes, para atravessar de uma tarefa (Worker) para outra: um
//! cabeçalho JSON e os blocos grandes, que vão sem cópia.
use super::malha::{Geometria, NIVEIS, Pedaco};
use super::mistura::Conjunto;
use super::preparo::{Azulejo, Camadas, ChaoPreparado};
use super::superficie::Superficie;
use crate::corte::Caixa;
use crate::entrada::{Bordas, Formato, Terreno, Transformacao};
use crate::textura::Molde;
use glam::Vec3;
use serde_json::{Value, json};
use std::sync::Arc;

const FORMATOS: [Formato; 4] = [Formato::Astc4x4, Formato::Bc7, Formato::Rgba8, Formato::R8];

#[derive(Default)]
struct Saida(Vec<Vec<u8>>);

impl Saida {
    fn bloco(&mut self, b: Vec<u8>) -> usize {
        self.0.push(b);
        self.0.len() - 1
    }

    fn camadas(&mut self, c: Camadas) -> Value {
        let m = c.molde;
        let formato = FORMATOS.iter().position(|f| *f == m.formato);
        let camadas: Vec<Vec<usize>> = c
            .camadas
            .into_iter()
            .map(|niveis| niveis.into_iter().map(|n| self.bloco(n)).collect())
            .collect();
        json!({"molde": [formato, Some(usize::from(m.srgb))],
            "tamanho": [m.largura, m.altura, m.niveis],
            "camadas": camadas})
    }
}

#[must_use]
pub fn escrever(c: ChaoPreparado) -> (String, Vec<Vec<u8>>) {
    let mut s = Saida::default();
    let f = &c.superficie;
    let bits = |v: &[bool]| v.iter().map(|&b| u8::from(b)).collect::<Vec<u8>>();
    let superficie = json!({
        "quadrados": f.quadrados, "origem": f.origem, "espacamento": f.espacamento,
        "divisa": f.divisa,
        "alturas": s.bloco(f.alturas.iter().flat_map(|v| v.to_le_bytes()).collect()),
        "visivel": s.bloco(bits(&f.visivel)), "bc": s.bloco(bits(&f.bc)),
    });
    let terreno = c.terreno.map(|t| {
        json!({
            "lado": t.lado, "origem": t.origem, "espacamento": t.espacamento,
            "escalaAltura": t.escala_altura, "alturas": s.bloco(t.alturas.to_vec()),
            "leste": t.bordas.leste, "sul": t.bordas.sul, "sudeste": t.bordas.sudeste,
            "visivel": t.visivel, "diagonal": t.diagonal_bc,
            "transformacao": t.transformacao.map(|x| [x.origem_z, x.escala_z]),
        })
    });
    let pedacos: Vec<Value> = c
        .geometria
        .pedacos
        .iter()
        .map(|p| {
            let i: Vec<[u32; 2]> = p.indices.iter().map(|r| [r.start, r.end]).collect();
            json!([
                p.quadrados,
                p.caixa.min.to_array(),
                p.caixa.max.to_array(),
                i
            ])
        })
        .collect();
    let cabecalho = json!({
        "superficie": superficie,
        "terreno": terreno,
        "vertices": s.bloco(bytemuck::cast_slice(&c.geometria.vertices).to_vec()),
        "indices": s.bloco(bytemuck::cast_slice(&c.geometria.indices).to_vec()),
        "pedacos": pedacos,
        "ordem": c.ordem,
        "conjuntoDe": c.conjunto_de,
        "conjuntos": c.conjuntos.iter().map(|x| &x.0).collect::<Vec<_>>(),
        "azulejo": s.bloco(bytemuck::bytes_of(&c.azulejo).to_vec()),
        "difusas": s.camadas(c.difusas),
        "pesos": s.camadas(c.pesos),
        "longe": s.camadas(c.longe),
        "temAssado": c.tem_assado,
        "temMisturas": c.tem_misturas,
    });
    (cabecalho.to_string(), s.0)
}

struct Entrada(Vec<Vec<u8>>);

impl Entrada {
    fn bloco(&mut self, v: &Value) -> Option<Vec<u8>> {
        let i = usize::try_from(v.as_u64()?).ok()?;
        self.0.get_mut(i).map(std::mem::take)
    }

    fn camadas(&mut self, v: &Value) -> Option<Camadas> {
        let [formato, srgb]: [usize; 2] = campo(v, "molde")?;
        let [largura, altura, niveis]: [u32; 3] = campo(v, "tamanho")?;
        let camadas = v
            .get("camadas")?
            .as_array()?
            .iter()
            .map(|c| c.as_array()?.iter().map(|n| self.bloco(n)).collect())
            .collect::<Option<_>>()?;
        Some(Camadas {
            molde: Molde {
                formato: *FORMATOS.get(formato)?,
                srgb: srgb == 1,
                largura,
                altura,
                niveis,
            },
            camadas,
        })
    }
}

fn campo<T: serde::de::DeserializeOwned>(v: &Value, nome: &str) -> Option<T> {
    T::deserialize(v.get(nome)?).ok()
}

/// `None`: cabeçalho e blocos não batem.
#[must_use]
pub fn ler(cabecalho: &str, blocos: Vec<Vec<u8>>) -> Option<ChaoPreparado> {
    let v: Value = serde_json::from_str(cabecalho).ok()?;
    let mut e = Entrada(blocos);
    let f = v.get("superficie")?;
    let flutuantes = |b: Vec<u8>| {
        b.as_chunks::<4>()
            .0
            .iter()
            .map(|x| f32::from_le_bytes(*x))
            .collect()
    };
    let bits = |b: Vec<u8>| b.into_iter().map(|x| x == 1).collect();
    let superficie = Superficie {
        quadrados: campo(f, "quadrados")?,
        origem: campo(f, "origem")?,
        espacamento: campo(f, "espacamento")?,
        divisa: campo(f, "divisa")?,
        alturas: flutuantes(e.bloco(f.get("alturas")?)?),
        visivel: bits(e.bloco(f.get("visivel")?)?),
        bc: bits(e.bloco(f.get("bc")?)?),
    };
    let terreno = match v.get("terreno")? {
        Value::Null => None,
        t => Some(Terreno {
            lado: campo(t, "lado")?,
            origem: campo(t, "origem")?,
            espacamento: campo(t, "espacamento")?,
            escala_altura: campo(t, "escalaAltura")?,
            alturas: e.bloco(t.get("alturas")?)?.into(),
            bordas: Bordas {
                leste: campo(t, "leste")?,
                sul: campo(t, "sul")?,
                sudeste: campo(t, "sudeste")?,
            },
            visivel: campo(t, "visivel")?,
            diagonal_bc: campo(t, "diagonal")?,
            transformacao: campo::<Option<[f32; 2]>>(t, "transformacao")?
                .map(|[origem_z, escala_z]| Transformacao { origem_z, escala_z }),
        }),
    };
    let pedacos = v
        .get("pedacos")?
        .as_array()?
        .iter()
        .map(|p| {
            type P = ([usize; 4], [f32; 3], [f32; 3], [[u32; 2]; NIVEIS]);
            let (quadrados, min, max, i): P = serde::Deserialize::deserialize(p).ok()?;
            Some(Pedaco {
                quadrados,
                caixa: Caixa {
                    min: Vec3::from_array(min),
                    max: Vec3::from_array(max),
                },
                indices: i.map(|[a, b]| a..b),
            })
        })
        .collect::<Option<_>>()?;
    let vertices = bytemuck::pod_collect_to_vec(&e.bloco(v.get("vertices")?)?);
    let indices = bytemuck::pod_collect_to_vec(&e.bloco(v.get("indices")?)?);
    let azulejo: Azulejo = bytemuck::try_pod_read_unaligned(&e.bloco(v.get("azulejo")?)?).ok()?;
    Some(ChaoPreparado {
        superficie: Arc::new(superficie),
        terreno,
        geometria: Geometria {
            vertices,
            indices,
            pedacos,
        },
        ordem: campo(&v, "ordem")?,
        conjunto_de: campo(&v, "conjuntoDe")?,
        conjuntos: campo::<Vec<Vec<u8>>>(&v, "conjuntos")?
            .into_iter()
            .map(Conjunto)
            .collect(),
        azulejo,
        difusas: e.camadas(v.get("difusas")?)?,
        pesos: e.camadas(v.get("pesos")?)?,
        longe: e.camadas(v.get("longe")?)?,
        tem_assado: campo(&v, "temAssado")?,
        tem_misturas: campo(&v, "temMisturas")?,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::entrada::{Camada, Chao, Texturas};
    use crate::textura::lisa;

    #[test]
    fn vai_e_volta_igual() {
        let lado = 32;
        let terreno = Terreno {
            lado,
            origem: [100.0, 200.0, 5.0],
            espacamento: 128.0,
            escala_altura: 0.5,
            alturas: (0..lado * lado)
                .flat_map(|i| (32_768u16 + (i % 7) as u16).to_le_bytes())
                .collect::<Vec<u8>>()
                .into(),
            bordas: Bordas::default(),
            visivel: None,
            diagonal_bc: None,
            transformacao: None,
        };
        let camada = |nome: &str, mistura: Option<&str>| Camada {
            difusa: nome.into(),
            mistura: mistura.map(Into::into),
            uescala: 2.0,
            vescala: 2.0,
        };
        let mut texturas = Texturas::new();
        for n in ["a", "b", "peso"] {
            texturas.insert(n.into(), Arc::new(lisa([200, 100, 50, 255])));
        }
        let chao = Chao {
            terreno,
            camadas: vec![camada("a", None), camada("b", Some("peso"))],
            texturas,
            assado: None,
        };
        let (cabecalho, blocos) = escrever(super::super::preparar(chao));
        let volta = ler(&cabecalho, blocos.clone()).unwrap();
        assert!(volta.terreno.is_some());
        assert!(!volta.geometria.vertices.is_empty());
        assert_eq!(escrever(volta), (cabecalho.clone(), blocos));
        assert!(ler(&cabecalho, Vec::new()).is_none());
    }
}
