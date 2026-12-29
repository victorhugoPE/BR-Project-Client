//! `contratos::modelo::Modelo` em blocos.
use super::{ErroFio, Escritor, Leitor, campo};
use contratos::modelo::{Alfa, Animacao, Canal, Material, Modelo, No, Pele, Primitiva, Valores};
use serde_json::{Value, json};

pub(super) fn escrever(e: &mut Escritor, m: &Modelo) -> Value {
    let materiais: Vec<Value> = m
        .materiais
        .iter()
        .map(|m| {
            let (alfa, corte) = match m.alfa {
                Alfa::Opaco => (0, 0.0),
                Alfa::Recortado(c) => (1, c),
                Alfa::Mistura => (2, 0.0),
                Alfa::Soma => (3, 0.0),
            };
            json!({"nome": m.nome, "textura": m.textura, "alfa": alfa, "corte": corte,
                   "doisLados": m.dois_lados, "cor": m.cor, "extras": m.extras})
        })
        .collect();
    let primitivas: Vec<Value> = m
        .primitivas
        .iter()
        .map(|p| {
            json!({
                "pos": e.fatia(&p.posicoes), "nor": e.fatia(&p.normais), "uv": e.fatia(&p.uvs),
                "uvLuz": e.fatia(&p.uvs_luz), "cor": e.fatia(&p.cores), "ossos": e.fatia(&p.ossos),
                "pesos": e.fatia(&p.pesos), "ind": e.fatia(&p.indices), "material": p.material,
            })
        })
        .collect();
    let nos: Vec<Value> = m
        .nos
        .iter()
        .map(|n| {
            json!({"nome": n.nome, "pai": n.pai, "posicao": n.posicao.to_array(),
                   "giro": n.giro.to_array(), "escala": n.escala.to_array(),
                   "primitivas": n.primitivas, "pele": n.pele})
        })
        .collect();
    let peles: Vec<Value> = m
        .peles
        .iter()
        .map(|p| json!({"juntas": p.juntas, "inversas": e.fatia(&p.inversas)}))
        .collect();
    let animacoes: Vec<Value> = m
        .animacoes
        .iter()
        .map(|a| {
            let canais: Vec<Value> = a
                .canais
                .iter()
                .map(|c| {
                    let (tipo, valores) = match &c.valores {
                        Valores::Posicao(v) => (0, e.fatia(v)),
                        Valores::Giro(v) => (1, e.fatia(v)),
                        Valores::Escala(v) => (2, e.fatia(v)),
                    };
                    json!({"no": c.no, "tempos": e.fatia(&c.tempos), "tipo": tipo, "valores": valores})
                })
                .collect();
            json!({"nome": a.nome, "duracao": a.duracao, "canais": canais})
        })
        .collect();
    json!({"materiais": materiais, "primitivas": primitivas, "nos": nos,
           "peles": peles, "animacoes": animacoes})
}

fn lista<'a>(v: &'a Value, nome: &'static str) -> Result<&'a [Value], ErroFio> {
    v.get(nome)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .ok_or(ErroFio::Falta(nome))
}

fn parte<'a>(v: &'a Value, nome: &'static str) -> Result<&'a Value, ErroFio> {
    v.get(nome).ok_or(ErroFio::Falta(nome))
}

pub(super) fn ler(l: &Leitor, v: &Value) -> Result<Modelo, ErroFio> {
    let mut m = Modelo::default();
    for x in lista(v, "materiais")? {
        let corte: f32 = campo(x, "corte")?;
        m.materiais.push(Material {
            nome: campo(x, "nome")?,
            textura: campo(x, "textura")?,
            alfa: match campo::<u8>(x, "alfa")? {
                0 => Alfa::Opaco,
                1 => Alfa::Recortado(corte),
                2 => Alfa::Mistura,
                _ => Alfa::Soma,
            },
            dois_lados: campo(x, "doisLados")?,
            cor: campo(x, "cor")?,
            extras: parte(x, "extras")?.clone(),
        });
    }
    for x in lista(v, "primitivas")? {
        m.primitivas.push(Primitiva {
            posicoes: l.fatia(parte(x, "pos")?)?,
            normais: l.fatia(parte(x, "nor")?)?,
            uvs: l.fatia(parte(x, "uv")?)?,
            uvs_luz: l.fatia(parte(x, "uvLuz")?)?,
            cores: l.fatia(parte(x, "cor")?)?,
            ossos: l.fatia(parte(x, "ossos")?)?,
            pesos: l.fatia(parte(x, "pesos")?)?,
            indices: l.fatia(parte(x, "ind")?)?,
            material: campo(x, "material")?,
        });
    }
    for x in lista(v, "nos")? {
        m.nos.push(No {
            nome: campo(x, "nome")?,
            pai: campo(x, "pai")?,
            posicao: campo::<[f32; 3]>(x, "posicao")?.into(),
            giro: glam::Quat::from_array(campo(x, "giro")?),
            escala: campo::<[f32; 3]>(x, "escala")?.into(),
            primitivas: campo(x, "primitivas")?,
            pele: campo(x, "pele")?,
        });
    }
    for x in lista(v, "peles")? {
        m.peles.push(Pele {
            juntas: campo(x, "juntas")?,
            inversas: l.fatia(parte(x, "inversas")?)?,
        });
    }
    for x in lista(v, "animacoes")? {
        let mut a = Animacao {
            nome: campo(x, "nome")?,
            duracao: campo(x, "duracao")?,
            canais: Vec::new(),
        };
        for c in lista(x, "canais")? {
            let valores = parte(c, "valores")?;
            a.canais.push(Canal {
                no: campo(c, "no")?,
                tempos: l.fatia(parte(c, "tempos")?)?,
                valores: match campo::<u8>(c, "tipo")? {
                    0 => Valores::Posicao(l.fatia(valores)?),
                    1 => Valores::Giro(l.fatia(valores)?),
                    _ => Valores::Escala(l.fatia(valores)?),
                },
            });
        }
        m.animacoes.push(a);
    }
    Ok(m)
}
