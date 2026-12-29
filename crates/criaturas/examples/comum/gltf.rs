//! Leitor mínimo de glTF do disco, só para fotos e testes (no jogo quem lê é `arquivos`).
use contratos::modelo::{Alfa, Animacao, Canal, Material, Modelo, No, Pele, Primitiva, Valores};
use glam::{Mat4, Quat, Vec3};
use std::error::Error;
use std::path::Path;

/// `caminho` a partir da pasta `characters`; as texturas saem no mesmo formato.
pub fn ler(raiz: &Path, caminho: &str) -> Result<Modelo, Box<dyn Error>> {
    let arquivo = raiz.join(caminho);
    let pasta = caminho.rsplit_once('/').map_or("", |(p, _)| p);
    let g = gltf::Gltf::from_slice_without_validation(&std::fs::read(&arquivo)?)?;
    let base = arquivo.parent().ok_or("sem pasta")?;
    let buffers = g
        .buffers()
        .map(|b| match b.source() {
            gltf::buffer::Source::Uri(u) => std::fs::read(base.join(u)),
            gltf::buffer::Source::Bin => Ok(g.blob.clone().unwrap_or_default()),
        })
        .collect::<Result<Vec<_>, _>>()?;
    let dados = |b: gltf::Buffer<'_>| buffers.get(b.index()).map(Vec::as_slice);

    // Pai antes do filho.
    let mut ordem = Vec::new();
    let mut pais = vec![None; g.nodes().count()];
    for n in g.nodes() {
        for f in n.children() {
            pais[f.index()] = Some(n.index());
        }
    }
    let mut pilha: Vec<usize> = (0..pais.len())
        .rev()
        .filter(|&i| pais[i].is_none())
        .collect();
    let nos: Vec<gltf::Node<'_>> = g.nodes().collect();
    while let Some(i) = pilha.pop() {
        ordem.push(i);
        pilha.extend(
            nos[i]
                .children()
                .map(|f| f.index())
                .collect::<Vec<_>>()
                .into_iter()
                .rev(),
        );
    }
    let mut novo = vec![0; nos.len()];
    for (posicao, &velho) in ordem.iter().enumerate() {
        novo[velho] = posicao;
    }

    let mut modelo = Modelo::default();
    for m in g.materials() {
        let pbr = m.pbr_metallic_roughness();
        let textura = pbr
            .base_color_texture()
            .and_then(|t| match t.texture().source().source() {
                gltf::image::Source::Uri { uri, .. } => Some(format!("{pasta}/{uri}")),
                gltf::image::Source::View { .. } => None,
            });
        modelo.materiais.push(Material {
            nome: m.name().unwrap_or_default().into(),
            textura,
            alfa: match m.alpha_mode() {
                gltf::material::AlphaMode::Opaque => Alfa::Opaco,
                gltf::material::AlphaMode::Mask => Alfa::Recortado(m.alpha_cutoff().unwrap_or(0.5)),
                gltf::material::AlphaMode::Blend => Alfa::Mistura,
            },
            dois_lados: m.double_sided(),
            cor: pbr.base_color_factor(),
            extras: serde_json::Value::Null,
        });
    }
    let mut primeiras = Vec::new();
    for malha in g.meshes() {
        let de = modelo.primitivas.len();
        for p in malha.primitives() {
            let r = p.reader(dados);
            modelo.primitivas.push(Primitiva {
                posicoes: r
                    .read_positions()
                    .map(Iterator::collect)
                    .unwrap_or_default(),
                normais: r.read_normals().map(Iterator::collect).unwrap_or_default(),
                uvs: r
                    .read_tex_coords(0)
                    .map(|t| t.into_f32().collect())
                    .unwrap_or_default(),
                ossos: r
                    .read_joints(0)
                    .map(|j| j.into_u16().collect())
                    .unwrap_or_default(),
                pesos: r
                    .read_weights(0)
                    .map(|w| w.into_f32().collect())
                    .unwrap_or_default(),
                indices: r
                    .read_indices()
                    .map(|i| i.into_u32().collect())
                    .unwrap_or_default(),
                material: p.material().index(),
                ..Primitiva::default()
            });
        }
        primeiras.push(de..modelo.primitivas.len());
    }
    for skin in g.skins() {
        let r = skin.reader(dados);
        modelo.peles.push(Pele {
            juntas: skin.joints().map(|j| novo[j.index()]).collect(),
            inversas: r
                .read_inverse_bind_matrices()
                .map(|m| m.map(|m| Mat4::from_cols_array_2d(&m)).collect())
                .unwrap_or_default(),
        });
    }
    for &velho in &ordem {
        let n = &nos[velho];
        let (t, r, s) = n.transform().decomposed();
        modelo.nos.push(No {
            nome: n.name().unwrap_or_default().into(),
            pai: pais[velho].map(|p| novo[p]),
            posicao: Vec3::from(t),
            giro: Quat::from_array(r),
            escala: Vec3::from(s),
            primitivas: n
                .mesh()
                .map(|m| primeiras[m.index()].clone().collect())
                .unwrap_or_default(),
            pele: n.skin().map(|s| s.index()),
        });
    }
    for a in g.animations() {
        let mut anim = Animacao {
            nome: a.name().unwrap_or_default().into(),
            ..Animacao::default()
        };
        for c in a.channels() {
            let r = c.reader(dados);
            let tempos: Vec<f32> = r.read_inputs().map(Iterator::collect).unwrap_or_default();
            anim.duracao = anim.duracao.max(tempos.last().copied().unwrap_or(0.0));
            let valores = match r.read_outputs() {
                Some(gltf::animation::util::ReadOutputs::Translations(v)) => {
                    Valores::Posicao(v.map(Vec3::from).collect())
                }
                Some(gltf::animation::util::ReadOutputs::Scales(v)) => {
                    Valores::Escala(v.map(Vec3::from).collect())
                }
                Some(gltf::animation::util::ReadOutputs::Rotations(v)) => {
                    Valores::Giro(v.into_f32().map(Quat::from_array).collect())
                }
                _ => continue,
            };
            anim.canais.push(Canal {
                no: novo[c.target().node().index()],
                tempos,
                valores,
            });
        }
        modelo.animacoes.push(anim);
    }
    Ok(modelo)
}
