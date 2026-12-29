//! Cada `ParteMapa` de `arquivos` para o fio e de volta.
use super::{ErroFio, Escritor, Leitor, campo, modelo};
use arquivos::Formato;
use arquivos::leitores::bspfloor::PisoBsp;
use arquivos::leitores::cena::{Cena, Instancia};
use arquivos::leitores::decos::Terreno as TerrenoDeco;
use arquivos::leitores::geodados::Geodados;
use arquivos::leitores::luzes::{Lampada, LuzDoMapa};
use arquivos::leitores::terreno::{Bordas, Terreno, Transformacao};
use arquivos::mapa::tipos::{
    Agua, CamadaChao, CamadaGrama, Chao, Grama, InfoMapa, Lamina, Lote, LuzGravada, Objetos,
    ParteMapa, Predios,
};
use glam::{Quat, Vec3};
use serde_json::{Value, json};
use std::sync::Arc;

pub(super) fn formato_para_numero(f: Formato) -> u8 {
    match f {
        Formato::Astc4x4 => 0,
        Formato::Bc7 => 1,
        Formato::Rgba8 => 2,
        Formato::R8 => 3,
    }
}

pub(super) fn formato_de_numero(n: u8) -> Formato {
    match n {
        0 => Formato::Astc4x4,
        1 => Formato::Bc7,
        2 => Formato::Rgba8,
        _ => Formato::R8,
    }
}

fn parte<'a>(v: &'a Value, nome: &'static str) -> Result<&'a Value, ErroFio> {
    v.get(nome).ok_or(ErroFio::Falta(nome))
}

fn lista<'a>(v: &'a Value, nome: &'static str) -> Result<&'a [Value], ErroFio> {
    parte(v, nome)?
        .as_array()
        .map(Vec::as_slice)
        .ok_or(ErroFio::Falta(nome))
}

pub(super) fn terreno(e: &mut Escritor, t: &Terreno) -> Value {
    json!({
        "lado": t.lado, "origem": t.origem, "espacamento": t.espacamento,
        "escalaAltura": t.escala_altura, "alturas": e.bloco(t.alturas.clone()),
        "leste": t.bordas.leste, "sul": t.bordas.sul, "sudeste": t.bordas.sudeste,
        "visivel": t.visivel.as_deref().map(|v| e.fatia(v)),
        "diagonal": t.diagonal_bc.as_deref().map(|v| e.fatia(v)),
        "transformacao": t.transformacao.map(|x| [x.origem_z, x.escala_z]),
    })
}

pub(super) fn ler_terreno(l: &Leitor, v: &Value) -> Result<Terreno, ErroFio> {
    let bits = |nome| -> Result<Option<Vec<u32>>, ErroFio> {
        match parte(v, nome)? {
            Value::Null => Ok(None),
            b => l.fatia(b).map(Some),
        }
    };
    Ok(Terreno {
        lado: campo(v, "lado")?,
        origem: campo(v, "origem")?,
        espacamento: campo(v, "espacamento")?,
        escala_altura: campo(v, "escalaAltura")?,
        alturas: l.bloco(parte(v, "alturas")?)?,
        bordas: Bordas {
            leste: campo(v, "leste")?,
            sul: campo(v, "sul")?,
            sudeste: campo(v, "sudeste")?,
        },
        visivel: bits("visivel")?,
        diagonal_bc: bits("diagonal")?,
        transformacao: campo::<Option<[f32; 2]>>(v, "transformacao")?
            .map(|[origem_z, escala_z]| Transformacao { origem_z, escala_z }),
    })
}

fn cena(c: &Cena) -> Value {
    json!({
        "tile": c.tile, "origin": c.origin, "gridSize": c.grid_size, "spacing": c.spacing,
        "heightScale": c.height_scale, "heightmap": c.heightmap, "topology": c.topology,
        "terrainEdges": c.terrain_edges, "geodata": c.geodata, "interior": c.interior,
        "layers": c.layers.iter().map(|x| json!({"name": x.name, "diffuse": x.diffuse,
            "splat": x.splat, "uscale": x.uscale, "vscale": x.vscale})).collect::<Vec<_>>(),
        "water": c.water.iter().map(|x| json!({"height": x.height, "rect": x.rect,
            "texture": x.texture})).collect::<Vec<_>>(),
        "props": c.props.iter().map(|x| json!({"mesh": x.mesh, "gltf": x.gltf,
            "position": x.position, "rotation": x.rotation, "scale": x.scale})).collect::<Vec<_>>(),
    })
}

fn luz(l: &LuzDoMapa) -> Value {
    json!({
        "sun": l.sun.as_ref().map(|s| json!({"brightness": s.brightness, "direction_l2": s.direction_l2})),
        "ambient": l.ambient.as_ref().map(|a| json!({"brightness": a.brightness, "vector": a.vector})),
        "fog": l.fog.as_ref().map(|f| json!({"enabled": f.enabled, "color": f.color,
            "start": f.start, "end": f.end})),
    })
}

fn lote(e: &mut Escritor, l: &Lote) -> Value {
    let instancias: Vec<f32> = l
        .instancias
        .iter()
        .flat_map(|i| {
            let mut v = [0.0; 13];
            v[..3].copy_from_slice(&i.posicao.to_array());
            v[3..7].copy_from_slice(&i.giro.to_array());
            v[7..10].copy_from_slice(&i.escala.to_array());
            v[10..].copy_from_slice(&i.l2);
            v
        })
        .collect();
    json!({"nome": l.nome, "modelo": modelo::escrever(e, &l.modelo), "instancias": e.fatia(&instancias)})
}

fn ler_lote(l: &Leitor, v: &Value) -> Result<Lote, ErroFio> {
    let n: Vec<f32> = l.fatia(parte(v, "instancias")?)?;
    Ok(Lote {
        nome: campo(v, "nome")?,
        modelo: Arc::new(modelo::ler(l, parte(v, "modelo")?)?),
        instancias: n
            .as_chunks::<13>()
            .0
            .iter()
            .map(|c| Instancia {
                posicao: Vec3::new(c[0], c[1], c[2]),
                giro: Quat::from_xyzw(c[3], c[4], c[5], c[6]),
                escala: Vec3::new(c[7], c[8], c[9]),
                l2: [c[10], c[11], c[12]],
            })
            .collect(),
    })
}

pub(super) fn escrever(e: &mut Escritor, id: u32, p: &ParteMapa) -> Value {
    match p {
        ParteMapa::Info(i) => json!({"k": "info", "tile": i.tile, "cena": cena(&i.cena),
            "luz": i.luz.as_ref().map(luz)}),
        ParteMapa::Chao(c) => {
            let camadas: Vec<Value> = c
                .camadas
                .iter()
                .map(|x| {
                    json!({"nome": x.nome, "difusa": x.difusa, "mistura": x.mistura,
                    "u": x.uescala, "v": x.vescala})
                })
                .collect();
            json!({"k": "chao", "terreno": terreno(e, &c.terreno), "camadas": camadas,
                "texturas": e.texturas(id, &c.texturas)})
        }
        ParteMapa::Geodados(g) => json!({"k": "geodados", "origem": g.origem,
            "celula": g.lado_celula, "celulas": g.celulas, "dados": e.bloco(g.dados.clone()),
            "blocos": e.fatia(&g.blocos)}),
        ParteMapa::Predios(p) => {
            let luzes: Vec<Value> = p
                .luzes
                .iter()
                .map(|x| json!({"folha": x.folha, "variante": x.variante, "textura": e.textura(&x.textura)}))
                .collect();
            let piso = p.piso.as_ref().map(|x| {
                json!({"grade": x.grade, "camadas": x.camadas_max, "origem": x.origem,
                    "espacamento": x.espacamento, "dados": e.bloco(x.dados.clone())})
            });
            json!({"k": "predios", "modelo": modelo::escrever(e, &p.modelo), "luzes": luzes,
                "piso": piso, "texturas": e.texturas(id, &p.texturas)})
        }
        ParteMapa::Objetos { perto, objetos } => {
            let lotes: Vec<Value> = objetos.lotes.iter().map(|l| lote(e, l)).collect();
            json!({"k": "objetos", "perto": perto, "lotes": lotes,
                "texturas": e.texturas(id, &objetos.texturas)})
        }
        ParteMapa::Grama(g) => {
            let camadas: Vec<Value> = g
                .camadas
                .iter()
                .map(|c| {
                    let f = &c.ficha;
                    let ficha = json!({"staticMesh": f.static_mesh, "gltf": f.gltf,
                        "densityOffset": f.density_offset, "densityMultiplier": f.density_multiplier,
                        "maxPerQuad": f.max_per_quad, "scaleMultiplier": f.scale_multiplier,
                        "fadeoutRadius": f.fadeout_radius, "seed": f.seed, "randomYaw": f.random_yaw,
                        "alignToTerrain": f.align_to_terrain,
                        "showOnInvisibleTerrain": f.show_on_invisible_terrain,
                        "drawOrder": f.draw_order});
                    json!({"ficha": ficha, "modelo": modelo::escrever(e, &c.modelo)})
                })
                .collect();
            json!({"k": "grama", "grade": g.grade, "location": g.terreno.location,
                "scale": g.terreno.scale, "densidade": e.bloco(g.densidade.clone()),
                "camadas": camadas, "texturas": e.texturas(id, &g.texturas)})
        }
        ParteMapa::Agua(a) => {
            let laminas: Vec<Value> = a
                .laminas
                .iter()
                .map(|x| {
                    json!({"altura": x.altura, "min": x.min, "max": x.max,
                    "repeticoes": x.repeticoes, "textura": x.textura})
                })
                .collect();
            json!({"k": "agua", "laminas": laminas, "texturas": e.texturas(id, &a.texturas)})
        }
        ParteMapa::Lampadas(l) => {
            let lista: Vec<Value> = l
                .iter()
                .map(|x| {
                    json!({"pos": x.pos, "hue": x.hue, "sat": x.sat, "brightness": x.brightness,
                    "radius": x.radius, "on": x.on, "off": x.off, "corona": x.corona})
                })
                .collect();
            json!({"k": "lampadas", "lista": lista})
        }
    }
}

pub(super) fn ler(l: &mut Leitor, id: u32, v: &Value) -> Result<ParteMapa, ErroFio> {
    let k: String = campo(v, "k")?;
    Ok(match k.as_str() {
        "info" => ParteMapa::Info(Box::new(InfoMapa {
            tile: campo(v, "tile")?,
            cena: Arc::new(campo::<Cena>(v, "cena")?),
            luz: campo::<Option<LuzDoMapa>>(v, "luz")?,
        })),
        "chao" => {
            let camadas = lista(v, "camadas")?
                .iter()
                .map(|x| {
                    Ok(CamadaChao {
                        nome: campo(x, "nome")?,
                        difusa: campo(x, "difusa")?,
                        mistura: campo(x, "mistura")?,
                        uescala: campo(x, "u")?,
                        vescala: campo(x, "v")?,
                    })
                })
                .collect::<Result<_, ErroFio>>()?;
            ParteMapa::Chao(Box::new(Chao {
                terreno: ler_terreno(l, parte(v, "terreno")?)?,
                camadas,
                texturas: l.texturas(id, parte(v, "texturas")?)?,
            }))
        }
        "geodados" => ParteMapa::Geodados(Arc::new(Geodados {
            origem: campo(v, "origem")?,
            lado_celula: campo(v, "celula")?,
            celulas: campo(v, "celulas")?,
            dados: l.bloco(parte(v, "dados")?)?,
            blocos: l.fatia(parte(v, "blocos")?)?,
        })),
        "predios" => {
            let luzes = lista(v, "luzes")?
                .iter()
                .map(|x| {
                    Ok(LuzGravada {
                        folha: campo(x, "folha")?,
                        variante: campo(x, "variante")?,
                        textura: Arc::new(l.textura(parte(x, "textura")?)?),
                    })
                })
                .collect::<Result<_, ErroFio>>()?;
            let piso = match parte(v, "piso")? {
                Value::Null => None,
                x => Some(PisoBsp {
                    grade: campo(x, "grade")?,
                    camadas_max: campo(x, "camadas")?,
                    origem: campo(x, "origem")?,
                    espacamento: campo(x, "espacamento")?,
                    dados: l.bloco(parte(x, "dados")?)?,
                }),
            };
            ParteMapa::Predios(Box::new(Predios {
                modelo: Arc::new(modelo::ler(l, parte(v, "modelo")?)?),
                luzes,
                piso,
                texturas: l.texturas(id, parte(v, "texturas")?)?,
            }))
        }
        "objetos" => {
            let lotes = lista(v, "lotes")?
                .iter()
                .map(|x| ler_lote(l, x))
                .collect::<Result<_, _>>()?;
            ParteMapa::Objetos {
                perto: campo(v, "perto")?,
                objetos: Objetos {
                    lotes,
                    texturas: l.texturas(id, parte(v, "texturas")?)?,
                },
            }
        }
        "grama" => {
            let camadas = lista(v, "camadas")?
                .iter()
                .map(|x| {
                    Ok(CamadaGrama {
                        ficha: campo(x, "ficha")?,
                        modelo: Arc::new(modelo::ler(l, parte(x, "modelo")?)?),
                    })
                })
                .collect::<Result<_, ErroFio>>()?;
            ParteMapa::Grama(Box::new(Grama {
                grade: campo(v, "grade")?,
                terreno: TerrenoDeco {
                    location: campo(v, "location")?,
                    scale: campo(v, "scale")?,
                },
                densidade: l.bloco(parte(v, "densidade")?)?,
                camadas,
                texturas: l.texturas(id, parte(v, "texturas")?)?,
            }))
        }
        "agua" => {
            let laminas = lista(v, "laminas")?
                .iter()
                .map(|x| {
                    Ok(Lamina {
                        altura: campo(x, "altura")?,
                        min: campo(x, "min")?,
                        max: campo(x, "max")?,
                        repeticoes: campo(x, "repeticoes")?,
                        textura: campo(x, "textura")?,
                    })
                })
                .collect::<Result<_, ErroFio>>()?;
            ParteMapa::Agua(Agua {
                laminas,
                texturas: l.texturas(id, parte(v, "texturas")?)?,
            })
        }
        _ => ParteMapa::Lampadas(campo::<Vec<Lampada>>(v, "lista")?),
    })
}
