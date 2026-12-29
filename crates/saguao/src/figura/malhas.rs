//! Vértices de corpo, roupa e peças rígidas, todos apontando para a mesma paleta.
use contratos::modelo::{Alfa, Modelo};
use criaturas::Aparencia;
use criaturas::anim::pose::{Trs, globais};
use glam::{Affine3A, Mat4, Vec3, Vec3A};

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Vertice {
    pub posicao: [f32; 3],
    pub normal: [i8; 4],
    pub uv: [f32; 2],
    pub ossos: [u16; 4],
    pub pesos: [u8; 4],
}

#[derive(Debug, Clone, PartialEq)]
pub struct Material {
    pub textura: Option<String>,
    pub cor: [f32; 4],
    /// Alfa abaixo disto é descartado; 0 não recorta.
    pub corte: f32,
    pub transparente: bool,
}

#[derive(Debug, Clone)]
pub struct Malha {
    pub vertices: Vec<Vertice>,
    pub indices: Vec<u32>,
    pub material: usize,
}

pub(super) struct Montadas {
    pub juntas: Vec<(usize, Affine3A)>,
    pub rigidos: Vec<(usize, Affine3A)>,
    pub malhas: Vec<Malha>,
    pub materiais: Vec<Material>,
    /// As primeiras `malhas` são o corpo base inteiro (inclusive o que a roupa esconde).
    pub malhas_do_corpo: usize,
}

fn snorm(v: f32) -> i8 {
    (v.clamp(-1.0, 1.0) * 127.0).round() as i8
}

/// Quatro pesos em 8 bits que somam 255.
fn pesos_em_bytes(p: [f32; 4]) -> [u8; 4] {
    let soma: f32 = p.iter().sum();
    if soma <= 0.0 {
        return [255, 0, 0, 0];
    }
    let mut s = p.map(|v| (v / soma * 255.0).round() as u8);
    let total: i32 = s.iter().map(|&v| i32::from(v)).sum();
    let maior = (0..4).max_by_key(|&i| s[i]).unwrap_or(0);
    s[maior] = (i32::from(s[maior]) + 255 - total).clamp(0, 255) as u8;
    s
}

fn material(m: &Modelo, indice: Option<usize>, lista: &mut Vec<Material>) -> usize {
    let novo = indice.and_then(|i| m.materiais.get(i)).map_or(
        Material {
            textura: None,
            cor: [1.0; 4],
            corte: 0.0,
            transparente: false,
        },
        |m| Material {
            textura: m.textura.clone(),
            cor: m.cor,
            corte: match m.alfa {
                Alfa::Recortado(c) => c,
                _ => 0.0,
            },
            transparente: matches!(m.alfa, Alfa::Mistura | Alfa::Soma),
        },
    );
    lista.iter().position(|m| *m == novo).unwrap_or_else(|| {
        lista.push(novo);
        lista.len() - 1
    })
}

/// Uma primitiva do nó `no`. `fixa` é aplicada às posições; `osso(v)` devolve índices e pesos.
fn vertices(
    m: &Modelo,
    primitiva: usize,
    fixa: Affine3A,
    osso: impl Fn([u16; 4], [f32; 4]) -> ([u16; 4], [u8; 4]),
) -> Option<(Vec<Vertice>, Vec<u32>, Option<usize>)> {
    let p = m.primitivas.get(primitiva)?;
    let normal_de = fixa.matrix3.inverse().transpose();
    let v: Vec<Vertice> = (0..p.posicoes.len())
        .map(|i| {
            let posicao = fixa.transform_point3(Vec3::from(p.posicoes[i]));
            let n = p.normais.get(i).map_or(Vec3::Y, |&n| Vec3::from(n));
            let n = Vec3::from(normal_de * Vec3A::from(n)).normalize_or_zero();
            let (ossos, pesos) = osso(
                p.ossos.get(i).copied().unwrap_or_default(),
                p.pesos.get(i).copied().unwrap_or_default(),
            );
            Vertice {
                posicao: posicao.to_array(),
                normal: [snorm(n.x), snorm(n.y), snorm(n.z), 0],
                uv: p.uvs.get(i).copied().unwrap_or_default(),
                ossos,
                pesos,
            }
        })
        .collect();
    let indices = if p.indices.is_empty() {
        (0..v.len() as u32).collect()
    } else {
        p.indices.clone()
    };
    (!v.is_empty()).then_some((v, indices, p.material))
}

/// Junta `j` de uma pele de `modelo` → índice na paleta do corpo.
fn juntas_do_corpo(corpo: &Modelo, pele: usize, juntas: &mut Vec<(usize, Affine3A)>) -> Vec<u16> {
    let Some(p) = corpo.peles.get(pele) else {
        return Vec::new();
    };
    p.juntas
        .iter()
        .enumerate()
        .map(|(j, &no)| {
            let inversa = Affine3A::from_mat4(p.inversas.get(j).copied().unwrap_or(Mat4::IDENTITY));
            let achado = juntas
                .iter()
                .position(|&(n, i)| n == no && i.abs_diff_eq(inversa, 1e-4));
            let i = achado.unwrap_or_else(|| {
                juntas.push((no, inversa));
                juntas.len() - 1
            });
            u16::try_from(i).unwrap_or(0)
        })
        .collect()
}

pub(super) fn montar(a: &Aparencia, pais: &[Option<usize>], repouso: &[Trs]) -> Montadas {
    let corpo = &a.corpo;
    let mut mundo = Vec::new();
    globais(pais, repouso, &mut mundo);
    let mut juntas = Vec::new();
    let mut materiais = Vec::new();
    let mut base = Vec::new();
    let com_pele = |troca: &[u16], o: [u16; 4], p: [f32; 4]| {
        (
            o.map(|j| troca.get(usize::from(j)).copied().unwrap_or(0)),
            pesos_em_bytes(p),
        )
    };
    let mut escondidas = Vec::new();
    for no in &corpo.nos {
        if no.primitivas.is_empty() {
            continue;
        }
        let escondido = a.esconder.contains(&no.nome);
        let troca = no.pele.map(|p| juntas_do_corpo(corpo, p, &mut juntas));
        for &p in &no.primitivas {
            // Corpo sem pele não existe nos personagens; se vier, fica de fora.
            let Some(troca) = &troca else { continue };
            let Some((v, i, m)) =
                vertices(corpo, p, Affine3A::IDENTITY, |o, w| com_pele(troca, o, w))
            else {
                continue;
            };
            base.push(Malha {
                vertices: v,
                indices: i,
                material: material(corpo, m, &mut materiais),
            });
            escondidas.push(escondido);
        }
    }
    let malhas_do_corpo = base.len();

    // Roupa: as juntas da peça vão para as do corpo pelo nome do nó.
    let mut roupa = Vec::new();
    for peca in &a.pecas {
        for no in &peca.nos {
            let Some(pele) = no.pele.and_then(|p| peca.peles.get(p)) else {
                continue;
            };
            let troca: Vec<u16> = pele
                .juntas
                .iter()
                .map(|&n| {
                    let nome = peca.nos.get(n).map_or("", |n| n.nome.as_str());
                    juntas
                        .iter()
                        .position(|&(j, _)| corpo.nos[j].nome.eq_ignore_ascii_case(nome))
                        .and_then(|i| u16::try_from(i).ok())
                        .unwrap_or(0)
                })
                .collect();
            for &p in &no.primitivas {
                if let Some((v, i, m)) =
                    vertices(peca, p, Affine3A::IDENTITY, |o, w| com_pele(&troca, o, w))
                {
                    roupa.push(Malha {
                        vertices: v,
                        indices: i,
                        material: material(peca, m, &mut materiais),
                    });
                }
            }
        }
    }

    let mut rigidos = Vec::new();
    for preso in &a.presos {
        let Some(no_do_corpo) = corpo.nos.iter().position(|n| n.nome == preso.osso) else {
            continue;
        };
        let m = &preso.modelo;
        let pais: Vec<_> = m.nos.iter().map(|n| n.pai).collect();
        let locais: Vec<Trs> = m
            .nos
            .iter()
            .map(|n| Trs {
                posicao: n.posicao,
                giro: n.giro,
                escala: n.escala,
            })
            .collect();
        let mut do_preso = Vec::new();
        globais(&pais, &locais, &mut do_preso);
        let osso = u16::try_from(juntas.len() + rigidos.len()).unwrap_or(0);
        rigidos.push((
            no_do_corpo,
            Affine3A::from_rotation_translation(preso.giro, preso.posicao),
        ));
        for (i, no) in m.nos.iter().enumerate() {
            for &p in &no.primitivas {
                if let Some((v, ind, mat)) =
                    vertices(m, p, do_preso[i], |_, _| ([osso, 0, 0, 0], [255, 0, 0, 0]))
                {
                    roupa.push(Malha {
                        vertices: v,
                        indices: ind,
                        material: material(m, mat, &mut materiais),
                    });
                }
            }
        }
    }

    // O escondido sai do desenho, mas conta na caixa: vai para uma malha sem índices.
    for (malha, escondida) in base.iter_mut().zip(escondidas) {
        if escondida {
            malha.indices.clear();
        }
    }
    base.extend(roupa);
    Montadas {
        juntas,
        rigidos,
        malhas: base,
        materiais,
        malhas_do_corpo,
    }
}
