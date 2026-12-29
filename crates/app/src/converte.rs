//! De `arquivos` para `mundo` e `criaturas`: só cópia de campos (os tipos se espelham).
use arquivos::mapa::tipos as de;
use arquivos::{Formato, Textura};
use contratos::modelo::Modelo;
use mundo::entrada as para;
use std::sync::Arc;

#[must_use]
pub fn imagem(t: &Textura) -> para::Imagem {
    para::Imagem {
        formato: match t.formato {
            Formato::Astc4x4 => para::Formato::Astc4x4,
            Formato::Bc7 => para::Formato::Bc7,
            Formato::Rgba8 => para::Formato::Rgba8,
            Formato::R8 => para::Formato::R8,
        },
        srgb: t.srgb,
        largura: t.largura,
        altura: t.altura,
        niveis: t.niveis.clone(),
    }
}

fn texturas(t: &de::Texturas) -> para::Texturas {
    t.iter()
        .map(|(nome, t)| (nome.clone(), Arc::new(imagem(t))))
        .collect()
}

#[must_use]
pub fn terreno(t: &arquivos::leitores::terreno::Terreno) -> para::Terreno {
    para::Terreno {
        lado: t.lado,
        origem: t.origem,
        espacamento: t.espacamento,
        escala_altura: t.escala_altura,
        alturas: t.alturas.clone(),
        bordas: para::Bordas {
            leste: t.bordas.leste.clone(),
            sul: t.bordas.sul.clone(),
            sudeste: t.bordas.sudeste,
        },
        visivel: t.visivel.clone(),
        diagonal_bc: t.diagonal_bc.clone(),
        transformacao: t.transformacao.map(|x| para::Transformacao {
            origem_z: x.origem_z,
            escala_z: x.escala_z,
        }),
    }
}

#[must_use]
pub fn chao(c: &de::Chao) -> para::Chao {
    para::Chao {
        terreno: terreno(&c.terreno),
        camadas: c
            .camadas
            .iter()
            .map(|x| para::Camada {
                difusa: x.difusa.clone(),
                mistura: x.mistura.clone(),
                uescala: x.uescala,
                vescala: x.vescala,
            })
            .collect(),
        texturas: texturas(&c.texturas),
        assado: None,
    }
}

/// Vizinho sem o chão já misturado não aparece.
#[must_use]
pub fn anel(a: &de::Anel) -> Option<para::Anel> {
    Some(para::Anel {
        terreno: terreno(&a.terreno),
        assado: Arc::new(imagem(a.chao.as_ref()?)),
    })
}

#[must_use]
pub fn luz_gravada(l: &de::LuzGravada) -> para::LuzGravada {
    para::LuzGravada {
        folha: l.folha,
        variante: l.variante,
        imagem: Arc::new(imagem(&l.textura)),
    }
}

/// Folha de luz gravada que não veio (a de página única fora da hora dela): o cliente anterior mostra a face
/// com a textura cheia; o `mundo` a desenharia preta (masmorra 25_21).
fn sem_folhas_ausentes(modelo: &Arc<Modelo>, luzes: &[de::LuzGravada]) -> Arc<Modelo> {
    let falta = |m: &contratos::modelo::Material| {
        m.extras["lightmapSheet"]
            .as_u64()
            .is_some_and(|f| !luzes.iter().any(|l| u64::from(l.folha) == f))
    };
    if !modelo.materiais.iter().any(falta) {
        return Arc::clone(modelo);
    }
    let mut novo = Modelo::clone(modelo);
    for m in &mut novo.materiais {
        if falta(m)
            && let Some(extras) = m.extras.as_object_mut()
        {
            extras.remove("lightmapSheet");
        }
    }
    Arc::new(novo)
}

#[must_use]
pub fn predios(p: &de::Predios) -> para::Predios {
    para::Predios {
        modelo: sem_folhas_ausentes(&p.modelo, &p.luzes),
        luzes: p.luzes.iter().map(luz_gravada).collect(),
        texturas: texturas(&p.texturas),
    }
}

#[must_use]
pub fn objetos(o: &de::Objetos) -> para::Objetos {
    para::Objetos {
        lotes: o
            .lotes
            .iter()
            .map(|l| para::Lote {
                modelo: Arc::clone(&l.modelo),
                instancias: l
                    .instancias
                    .iter()
                    .map(|i| para::Instancia {
                        posicao: i.posicao,
                        giro: i.giro,
                        escala: i.escala,
                    })
                    .collect(),
            })
            .collect(),
        texturas: texturas(&o.texturas),
    }
}

#[must_use]
pub fn grama(g: &de::Grama) -> para::Grama {
    para::Grama {
        lado: g.grade,
        densidade: g.densidade.clone(),
        posicao: g.terreno.location,
        escala: g.terreno.scale,
        camadas: g
            .camadas
            .iter()
            .enumerate()
            .map(|(indice, c)| {
                let f = &c.ficha;
                para::CamadaGrama {
                    indice,
                    modelo: Arc::clone(&c.modelo),
                    deslocamento: f.density_offset,
                    multiplicador: f.density_multiplier,
                    max_por_quadrado: f.max_per_quad,
                    escala: f.scale_multiplier,
                    some: f.fadeout_radius,
                    semente: f.seed,
                    giro_sorteado: f.random_yaw,
                    em_chao_invisivel: f.show_on_invisible_terrain,
                }
            })
            .collect(),
        texturas: texturas(&g.texturas),
    }
}

#[must_use]
pub fn agua(a: &de::Agua) -> (Vec<para::Agua>, para::Texturas) {
    let laminas = a
        .laminas
        .iter()
        .map(|l| para::Agua {
            altura: l.altura,
            min: l.min,
            max: l.max,
            repeticoes: l.repeticoes,
            textura: l.textura.clone(),
        })
        .collect();
    (laminas, texturas(&a.texturas))
}

#[must_use]
pub fn lampadas(l: &[arquivos::leitores::luzes::Lampada]) -> Vec<para::Lampada> {
    l.iter()
        .map(|l| para::Lampada {
            posicao: l.pos,
            matiz: l.hue,
            saturacao: l.sat,
            brilho: l.brightness,
            raio: l.radius,
            acende: l.on,
            apaga: l.off,
        })
        .collect()
}

#[must_use]
pub fn luz(l: mundo::LuzDaCena) -> criaturas::Luz {
    criaturas::Luz {
        ambiente: l.ambiente,
        ceu: l.ceu,
        solo: l.solo,
        sol: l.sol,
        direcao_do_sol: l.direcao_do_sol,
        cor_da_nevoa: l.cor_da_nevoa,
        nevoa: l.nevoa,
        atmosfera: l.atmosfera.map(|a| criaturas::NevoaAtmosferica {
            densidade: a.densidade,
            queda: a.queda,
            base: a.base,
            direcao_do_sol: a.direcao_do_sol,
            forca_do_sol: a.forca_do_sol,
            cor_do_sol: a.cor_do_sol,
            opacidade_maxima: a.opacidade_maxima,
            borda: a.borda,
            limpo: a.limpo,
        }),
        exposicao: l.exposicao,
        nevoa_em_srgb: l.nevoa_em_srgb,
    }
}

/// Luzes pontuais do mundo para os seres, sem alocar: `(vagas, quantas valem)`.
#[must_use]
pub fn pontuais(
    luzes: &[mundo::LuzPontual],
) -> (
    [criaturas::LuzPontual; criaturas::MAXIMO_DE_PONTUAIS],
    usize,
) {
    let mut vagas = [criaturas::LuzPontual {
        posicao: glam::Vec3::ZERO,
        cor: glam::Vec3::ZERO,
        alcance: 0.0,
        queda: 0.0,
    }; criaturas::MAXIMO_DE_PONTUAIS];
    for (vaga, l) in vagas.iter_mut().zip(luzes) {
        *vaga = criaturas::LuzPontual {
            posicao: l.posicao,
            cor: l.cor,
            alcance: l.alcance,
            queda: l.queda,
        };
    }
    (vagas, luzes.len().min(criaturas::MAXIMO_DE_PONTUAIS))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use contratos::modelo::{Alfa, Material};

    #[test]
    fn folha_que_nao_veio_nao_escurece_a_face() {
        let material = |folha: u32| Material {
            nome: String::new(),
            textura: None,
            alfa: Alfa::Opaco,
            dois_lados: false,
            cor: [1.0; 4],
            extras: serde_json::json!({ "lightmapSheet": folha }),
        };
        let modelo = Arc::new(Modelo {
            materiais: vec![material(0)],
            ..Modelo::default()
        });
        let saida = sem_folhas_ausentes(&modelo, &[]);
        assert!(saida.materiais[0].extras.get("lightmapSheet").is_none());
    }
}
