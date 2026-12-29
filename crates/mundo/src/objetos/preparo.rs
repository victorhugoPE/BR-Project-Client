//! Parte sem placa dos objetos: classificar materiais, achatar modelos e juntar por célula de 96 m
//! (`prop-batcher.js`): uma cópia por vértice, ou instâncias quando há 8 ou mais na célula.
use crate::corte::Caixa;
use crate::entrada::Lote;
use crate::vitrais::{MARCA, e_vitral};
use bytemuck::{Pod, Zeroable};
use contratos::modelo::{Alfa, Material, Modelo};
use glam::{Mat3, Mat4, Vec3};
use std::collections::{BTreeMap, HashMap};
use std::ops::Range;

pub const CELULA: f32 = 96.0;
pub const MINIMO_PARA_INSTANCIAR: usize = 8;

/// Ordem em que são desenhadas.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Classe {
    Solido = 0,
    Recorte = 2,
    Folhagem = 1,
    Mistura = 3,
    Soma = 4,
    /// Cachoeira em quadros (`waterfall001_shader`).
    Queda = 5,
}

/// Material da cachoeira em quadros do original (`FX_E_T.waterfall001` a `008`, 20 por segundo).
const CACHOEIRA: &str = "waterfall001_shader";

/// Quanto a textura das outras quedas d'água corre por segundo, em ladrilhos ao longo de U: o
/// `PanRate` do `TexPanner` de cada material (`FX_E_T.utx`, `speaking2f_t.utx`).
#[must_use]
pub fn correnteza(material: &str) -> f32 {
    match material {
        "darkfallwater01_sh" => 1.3,
        "evil_fallwater_sh" | "evil_fallwater01_pan" => 1.1,
        "eva_fallwater_sh" | "eva_fallwater_pan" => 1.0,
        "fairy_fall" | "2f_water_slowpan" => 0.5,
        "watershaderpan01" => 0.2,
        // Nesta a água parada recebe um brilho que corre; aqui corre a própria água.
        "ttt" => 0.1,
        "eva_effect_water00sh" => 0.01,
        _ => 0.0,
    }
}

fn tem(nome: &str, partes: &[&str]) -> bool {
    partes.iter().any(|p| nome.contains(p))
}

#[must_use]
pub fn classe(m: &Material) -> Classe {
    let nome = m.nome.to_ascii_lowercase();
    if nome == CACHOEIRA {
        return Classe::Queda;
    }
    if m.textura.is_some()
        && tem(
            &nome,
            &[
                "flame",
                "fire_glow",
                "fireglow",
                "fire_shader",
                "fireshader",
                "fx_e_under",
                // Feixe de luz das cavernas (`Giran_antaras_cave78`): sem alfa, virava tábua preta.
                "d_vally_light",
            ],
        )
    {
        return Classe::Soma;
    }
    if tem(
        &nome,
        &[
            "tree", "leaf", "leaves", "branch", "grass", "flower", "weed", "bush", "plant",
        ],
    ) {
        return Classe::Folhagem;
    }
    match m.alfa {
        Alfa::Opaco => Classe::Solido,
        Alfa::Recortado(_) => Classe::Recorte,
        Alfa::Mistura => Classe::Mistura,
        Alfa::Soma => Classe::Soma,
    }
}

/// O clique e a câmera passam pelas folhas e pelos efeitos (`picking.js`).
#[must_use]
pub fn bloqueia(m: &Material) -> bool {
    let nome = m.nome.to_ascii_lowercase();
    !matches!(classe(m), Classe::Folhagem | Classe::Soma | Classe::Queda) && !nome.contains("deco")
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct Vertice {
    pub posicao: [f32; 3],
    pub normal: [i8; 4],
    pub uv: [f32; 2],
    /// Camada na pilha e corte do alfa (x1000).
    pub camada: [u16; 2],
}

/// Colocação: três colunas da matriz e a posição.
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct Matriz {
    pub colunas: [[f32; 3]; 4],
}

impl Matriz {
    #[must_use]
    pub fn de(m: &Mat4) -> Self {
        Self {
            colunas: [m.x_axis, m.y_axis, m.z_axis, m.w_axis].map(|c| c.truncate().to_array()),
        }
    }
}

pub const IDENTIDADE: Matriz = Matriz {
    colunas: [
        [1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.0, 0.0, 1.0],
        [0.0, 0.0, 0.0],
    ],
};

/// Um pedaço de modelo já no espaço do objeto.
#[derive(Debug)]
pub struct ParteDoModelo {
    pub posicoes: Vec<Vec3>,
    pub normais: Vec<Vec3>,
    pub uvs: Vec<[f32; 2]>,
    pub indices: Vec<u32>,
    pub classe: Classe,
    pub bloqueia: bool,
    pub textura: Option<String>,
    pub cor: [f32; 4],
    pub corte: f32,
}

/// Transformação de cada nó no espaço do modelo (o pai vem antes).
#[must_use]
pub fn matrizes_dos_nos(m: &Modelo) -> Vec<Mat4> {
    let mut saida: Vec<Mat4> = Vec::with_capacity(m.nos.len());
    for no in &m.nos {
        let local = Mat4::from_scale_rotation_translation(no.escala, no.giro, no.posicao);
        let pai = no
            .pai
            .and_then(|p| saida.get(p))
            .copied()
            .unwrap_or(Mat4::IDENTITY);
        saida.push(pai * local);
    }
    saida
}

#[must_use]
pub fn achatar(m: &Modelo) -> Vec<ParteDoModelo> {
    let mut saida = Vec::new();
    for (no, matriz) in m.nos.iter().zip(matrizes_dos_nos(m)) {
        let normal = Mat3::from_mat4(matriz).inverse().transpose();
        for p in no.primitivas.iter().filter_map(|&i| m.primitivas.get(i)) {
            if p.posicoes.is_empty() || p.indices.is_empty() {
                continue;
            }
            let n = p.posicoes.len();
            if p.indices.iter().any(|&i| i as usize >= n) {
                log::warn!("índice fora da malha em {}", no.nome);
                continue;
            }
            let material = p.material.and_then(|i| m.materiais.get(i));
            saida.push(ParteDoModelo {
                posicoes: p
                    .posicoes
                    .iter()
                    .map(|&v| matriz.transform_point3(v.into()))
                    .collect(),
                normais: (0..n)
                    .map(|i| {
                        p.normais
                            .get(i)
                            .map_or(Vec3::Y, |&v| (normal * Vec3::from(v)).normalize_or(Vec3::Y))
                    })
                    .collect(),
                uvs: (0..n)
                    .map(|i| p.uvs.get(i).copied().unwrap_or_default())
                    .collect(),
                indices: p.indices.clone(),
                classe: material.map_or(Classe::Solido, classe),
                bloqueia: material.is_none_or(bloqueia),
                textura: material.and_then(|m| m.textura.clone()),
                cor: material.map_or([1.0; 4], |m| m.cor),
                corte: material.map_or(0.0, |m| match m.alfa {
                    Alfa::Recortado(c) => c,
                    Alfa::Opaco if m.textura.as_deref().is_some_and(e_vitral) => MARCA,
                    // Feixe de caverna: `objeto.wgsl` soma a luz dele sem a da cena.
                    _ if m.nome.to_ascii_lowercase().contains("d_vally_light") => MARCA,
                    Alfa::Mistura => correnteza(&m.nome.to_ascii_lowercase()),
                    _ => 0.0,
                }),
            });
        }
    }
    saida
}

/// Onde a textura de uma parte mora: pilha e camada.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Vaga {
    pub pilha: usize,
    pub camada: u16,
}

pub struct Desenho {
    pub classe: Classe,
    pub pilha: usize,
    pub indices: Range<u32>,
    pub instancias: Range<u32>,
    pub faz_sombra: bool,
}

/// O que vai para a placa de uma célula. A instância 0 é a identidade (geometria já no lugar).
pub struct Celula {
    pub vertices: Vec<Vertice>,
    pub indices: Vec<u32>,
    pub instancias: Vec<Matriz>,
    pub desenhos: Vec<Desenho>,
    pub caixa: Caixa,
    /// Média das posições das colocações (o corte por distância usa este ponto).
    pub centro: Vec3,
}

/// Modelo (índice do lote) e as matrizes das cópias numa célula.
pub type Conteudo = Vec<(usize, Vec<Mat4>)>;

/// Célula -> (modelo, colocações), na ordem dos lotes.
#[must_use]
pub fn por_celula(lotes: &[Lote]) -> BTreeMap<(i32, i32), Conteudo> {
    let mut mapa: BTreeMap<(i32, i32), BTreeMap<usize, Vec<Mat4>>> = BTreeMap::new();
    for (i, lote) in lotes.iter().enumerate() {
        for c in &lote.instancias {
            let chave = (
                (c.posicao.x / CELULA).floor() as i32,
                (c.posicao.z / CELULA).floor() as i32,
            );
            mapa.entry(chave).or_default().entry(i).or_default().push(
                Mat4::from_scale_rotation_translation(c.escala, c.giro, c.posicao),
            );
        }
    }
    mapa.into_iter()
        .map(|(k, v)| (k, v.into_iter().collect()))
        .collect()
}

fn vertice(p: &ParteDoModelo, i: usize, m: Option<(&Mat4, &Mat3)>, vaga: Vaga) -> Vertice {
    let (pos, n) = match m {
        Some((m, normal)) => (
            m.transform_point3(p.posicoes[i]),
            (*normal * p.normais[i]).normalize_or(Vec3::Y),
        ),
        None => (p.posicoes[i], p.normais[i]),
    };
    Vertice {
        posicao: pos.to_array(),
        normal: crate::chao::malha::snorm(n),
        uv: p.uvs[i],
        camada: [vaga.camada, (p.corte * 1000.0) as u16],
    }
}

/// Espelhamentos (escala negativa) invertem a ordem dos triângulos para a frente continuar fora.
fn triangulos<'a>(
    indices: &'a [u32],
    base: u32,
    espelhado: bool,
) -> impl Iterator<Item = u32> + 'a {
    indices.as_chunks::<3>().0.iter().flat_map(move |t| {
        let (b, c) = if espelhado {
            (t[2], t[1])
        } else {
            (t[1], t[2])
        };
        [t[0] + base, b + base, c + base]
    })
}

/// Copa de árvore mais larga que isto não faz sombra: a árvore-mãe dos elfos (66 m) deixava o campo
/// inteiro escuro, e o cliente anterior nunca a teve (dono, 26/12).
const COPA_SEM_SOMBRA_M: f32 = 40.0;

/// Castelos e torres enormes fazem sombra; só a árvore gigante não.
fn faz_sombra(partes: &[ParteDoModelo], m: &Mat4) -> bool {
    if !partes.iter().any(|p| p.classe == Classe::Folhagem) {
        return true;
    }
    let caixa = partes
        .iter()
        .flat_map(|p| &p.posicoes)
        .fold(Caixa::VAZIA, |mut c, &p| {
            c.crescer(m.transform_point3(p));
            c
        });
    let lado = caixa.max - caixa.min;
    lado.x.max(lado.z) <= COPA_SEM_SOMBRA_M
}

type Juntos = Vec<(usize, usize, Mat4)>;

#[must_use]
pub fn montar(
    modelos: &[Vec<ParteDoModelo>],
    vagas: &[Vec<Vaga>],
    conteudo: &[(usize, Vec<Mat4>)],
) -> Celula {
    let mut vertices = Vec::new();
    let mut indices = Vec::new();
    let mut instancias = vec![IDENTIDADE];
    let mut desenhos = Vec::new();
    let mut caixa = Caixa::VAZIA;
    let mut soma = Vec3::ZERO;
    let mut total = 0.0;
    // (modelo, parte, matriz) por classe e pilha.
    let mut juntos: HashMap<(Classe, usize, bool), Juntos> = HashMap::new();
    for (modelo, matrizes) in conteudo {
        let partes = &modelos[*modelo];
        let sombra = matrizes.first().is_none_or(|m| faz_sombra(partes, m));
        for m in matrizes {
            soma += m.w_axis.truncate();
            total += 1.0;
        }
        for (i, parte) in partes.iter().enumerate() {
            let vaga = vagas[*modelo][i];
            let local = parte.posicoes.iter().fold(Caixa::VAZIA, |mut c, &p| {
                c.crescer(p);
                c
            });
            for m in matrizes {
                for canto in 0..8 {
                    let c = Vec3::new(
                        if canto & 1 == 0 {
                            local.min.x
                        } else {
                            local.max.x
                        },
                        if canto & 2 == 0 {
                            local.min.y
                        } else {
                            local.max.y
                        },
                        if canto & 4 == 0 {
                            local.min.z
                        } else {
                            local.max.z
                        },
                    );
                    caixa.crescer(m.transform_point3(c));
                }
            }
            if matrizes.len() < MINIMO_PARA_INSTANCIAR {
                let fila = juntos
                    .entry((parte.classe, vaga.pilha, sombra))
                    .or_default();
                fila.extend(matrizes.iter().map(|m| (*modelo, i, *m)));
                continue;
            }
            let base = vertices.len() as u32;
            vertices.extend((0..parte.posicoes.len()).map(|v| vertice(parte, v, None, vaga)));
            for espelhado in [false, true] {
                let escolhidas: Vec<&Mat4> = matrizes
                    .iter()
                    .filter(|m| (m.determinant() < 0.0) == espelhado)
                    .collect();
                if escolhidas.is_empty() {
                    continue;
                }
                let i0 = indices.len() as u32;
                indices.extend(triangulos(&parte.indices, base, espelhado));
                let n0 = instancias.len() as u32;
                instancias.extend(escolhidas.iter().map(|m| Matriz::de(m)));
                desenhos.push(Desenho {
                    classe: parte.classe,
                    pilha: vaga.pilha,
                    indices: i0..indices.len() as u32,
                    instancias: n0..instancias.len() as u32,
                    faz_sombra: sombra,
                });
            }
        }
    }
    let mut chaves: Vec<_> = juntos.keys().copied().collect();
    chaves.sort_unstable();
    for chave in chaves {
        let i0 = indices.len() as u32;
        for (modelo, i, m) in &juntos[&chave] {
            let parte = &modelos[*modelo][*i];
            let base = vertices.len() as u32;
            let normal = Mat3::from_mat4(*m).inverse().transpose();
            vertices.extend(
                (0..parte.posicoes.len())
                    .map(|v| vertice(parte, v, Some((m, &normal)), vagas[*modelo][*i])),
            );
            indices.extend(triangulos(&parte.indices, base, m.determinant() < 0.0));
        }
        desenhos.push(Desenho {
            classe: chave.0,
            pilha: chave.1,
            indices: i0..indices.len() as u32,
            instancias: 0..1,
            faz_sombra: chave.2,
        });
    }
    Celula {
        vertices,
        indices,
        instancias,
        desenhos,
        caixa,
        centro: soma / f32::max(total, 1.0),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::entrada::Instancia;
    use contratos::modelo::{No, Primitiva};
    use glam::Quat;
    use std::sync::Arc;

    fn material(nome: &str, alfa: Alfa) -> Material {
        Material {
            nome: nome.into(),
            textura: Some("t".into()),
            alfa,
            dois_lados: false,
            cor: [1.0; 4],
            extras: serde_json::Value::Null,
        }
    }

    fn triangulo() -> Arc<Modelo> {
        Arc::new(Modelo {
            materiais: vec![material("pedra", Alfa::Opaco)],
            primitivas: vec![Primitiva {
                posicoes: vec![[0.0; 3], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
                indices: vec![0, 1, 2],
                material: Some(0),
                ..Default::default()
            }],
            nos: vec![No {
                nome: "n".into(),
                pai: None,
                posicao: Vec3::ZERO,
                giro: Quat::IDENTITY,
                escala: Vec3::ONE,
                primitivas: vec![0],
                pele: None,
            }],
            ..Default::default()
        })
    }

    fn lote(n: usize, escala: f32) -> Lote {
        Lote {
            modelo: triangulo(),
            instancias: (0..n)
                .map(|i| Instancia {
                    posicao: Vec3::new(i as f32, 0.0, 0.0),
                    giro: Quat::IDENTITY,
                    escala: Vec3::new(escala, 1.0, 1.0),
                })
                .collect(),
        }
    }

    fn celula(l: Lote) -> Celula {
        let partes = vec![achatar(&l.modelo)];
        let vagas = vec![vec![Vaga {
            pilha: 0,
            camada: 3,
        }]];
        let mapa = por_celula(std::slice::from_ref(&l));
        montar(&partes, &vagas, &mapa[&(0, 0)])
    }

    #[test]
    fn so_a_arvore_gigante_nao_faz_sombra() {
        let parte = |classe| ParteDoModelo {
            posicoes: vec![Vec3::ZERO, Vec3::new(1.0, 1.0, 0.0), Vec3::Z],
            normais: vec![Vec3::Y; 3],
            uvs: vec![[0.0; 2]; 3],
            indices: vec![0, 1, 2],
            classe,
            bloqueia: true,
            textura: None,
            cor: [1.0; 4],
            corte: 0.0,
        };
        let vezes = |e: f32| Mat4::from_scale(Vec3::splat(e));
        let arvore = [parte(Classe::Solido), parte(Classe::Folhagem)];
        assert!(faz_sombra(&arvore, &vezes(20.0)));
        assert!(!faz_sombra(&arvore, &vezes(66.0)), "árvore-mãe");
        assert!(
            faz_sombra(&[parte(Classe::Solido)], &vezes(120.0)),
            "castelo"
        );
    }

    #[test]
    fn classes_como_no_referencia() {
        assert_eq!(
            classe(&material("elf_tree_leaf", Alfa::Opaco)),
            Classe::Folhagem
        );
        assert_eq!(classe(&material("de_fire_glow", Alfa::Opaco)), Classe::Soma);
        assert_eq!(
            classe(&material("d_vally_light01_shader", Alfa::Mistura)),
            Classe::Soma
        );
        assert_eq!(
            classe(&material("parede", Alfa::Recortado(0.04))),
            Classe::Recorte
        );
        let queda = material("waterfall001_shader", Alfa::Mistura);
        assert_eq!(classe(&queda), Classe::Queda);
        assert!(!bloqueia(&queda));
        assert!(!bloqueia(&material("oak_branch", Alfa::Opaco)));
        assert!(bloqueia(&material("parede", Alfa::Opaco)));
    }

    #[test]
    fn as_quedas_correm_na_velocidade_do_original() {
        let mut m = Arc::unwrap_or_clone(triangulo());
        m.materiais = vec![material("DarkFallWater01_sh", Alfa::Mistura)];
        assert_eq!(achatar(&m)[0].corte, 1.3);
        m.materiais = vec![material("vidro", Alfa::Mistura)];
        assert_eq!(achatar(&m)[0].corte, 0.0);
    }

    #[test]
    fn poucas_copias_viram_uma_malha() {
        let c = celula(lote(3, 1.0));
        assert_eq!(
            (c.vertices.len(), c.indices.len(), c.instancias.len()),
            (9, 9, 1)
        );
        assert_eq!(c.desenhos.len(), 1);
        assert_eq!(c.vertices[3].posicao, [1.0, 0.0, 0.0]);
        assert_eq!(c.vertices[0].camada, [3, 0]);
    }

    #[test]
    fn muitas_copias_ficam_instanciadas_e_espelho_inverte() {
        let c = celula(lote(8, -1.0));
        assert_eq!((c.vertices.len(), c.instancias.len()), (3, 9));
        assert_eq!(c.desenhos[0].instancias, 1..9);
        assert_eq!(c.indices, [0, 2, 1]);
    }
}
