//! Um `Modelo` de `contratos` arrumado para animar e desenhar: esqueleto, clipes e vértices.
use crate::anim::pose::{Chaves, Clipe, Trilha, Trs, globais};
use contratos::modelo::{Material, Modelo, Valores};
use glam::{Affine3A, Mat4, Vec3};

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Vertice {
    pub posicao: [f32; 3],
    pub normal: [i8; 4],
    pub uv: [f32; 2],
    pub ossos: [u16; 4],
    pub pesos: [u8; 4],
}

#[derive(Debug, Clone, Default)]
pub struct MalhaPreparada {
    /// Nome do nó (`MFighter_m001_u`): o sufixo diz que parte do corpo é.
    pub no: String,
    pub vertices: Vec<Vertice>,
    pub indices: Vec<u32>,
    pub material: Option<usize>,
    pub com_pele: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ModeloPreparado {
    pub nomes: Vec<String>,
    pub pais: Vec<Option<usize>>,
    pub repouso: Vec<Trs>,
    /// Nó de cada osso, e a inversa da pose de ligação.
    pub juntas: Vec<usize>,
    pub inversas: Vec<Affine3A>,
    pub nomes_dos_clipes: Vec<String>,
    pub clipes: Vec<Clipe>,
    pub malhas: Vec<MalhaPreparada>,
    pub materiais: Vec<Material>,
    pub cabeca: Option<usize>,
    pub tronco: Option<usize>,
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
    let mut saida = p.map(|v| (v / soma * 255.0).round() as u8);
    let total: i32 = saida.iter().map(|&v| i32::from(v)).sum();
    let maior = (0..4).max_by_key(|&i| saida[i]).unwrap_or(0);
    saida[maior] = (i32::from(saida[maior]) + 255 - total).clamp(0, 255) as u8;
    saida
}

fn chaves(v: &Valores) -> Chaves {
    match v {
        Valores::Posicao(v) => Chaves::Posicao(v.clone()),
        Valores::Giro(v) => Chaves::Giro(v.clone()),
        Valores::Escala(v) => Chaves::Escala(v.clone()),
    }
}

fn quantas(c: &Chaves) -> usize {
    match c {
        Chaves::Posicao(v) | Chaves::Escala(v) => v.len(),
        Chaves::Giro(v) => v.len(),
    }
}

impl ModeloPreparado {
    #[must_use]
    pub fn de(modelo: &Modelo) -> Self {
        let repouso: Vec<Trs> = modelo
            .nos
            .iter()
            .map(|n| Trs {
                posicao: n.posicao,
                giro: n.giro,
                escala: n.escala,
            })
            .collect();
        let pais: Vec<_> = modelo.nos.iter().map(|n| n.pai).collect();
        let mut mundo = Vec::new();
        globais(&pais, &repouso, &mut mundo);

        let mut saida = Self {
            nomes: modelo.nos.iter().map(|n| n.nome.clone()).collect(),
            pais,
            repouso,
            materiais: modelo.materiais.clone(),
            ..Self::default()
        };
        // Os ossos que a reação ao golpe e o cabeção procuram, achados uma vez.
        saida.cabeca = saida.no_solto("Bip01 Head");
        saida.tronco = saida.no_solto("Bip01 Spine2");
        for (i, no) in modelo.nos.iter().enumerate() {
            let pele = no.pele.and_then(|p| modelo.peles.get(p));
            let ossos: Vec<u16> = pele.map_or_else(Vec::new, |p| {
                p.juntas
                    .iter()
                    .enumerate()
                    .map(|(j, &nodo)| {
                        let inversa = p.inversas.get(j).copied().unwrap_or(Mat4::IDENTITY);
                        saida.osso(nodo, Affine3A::from_mat4(inversa))
                    })
                    .collect()
            });
            // Malha sem pele anda com o nó dela, em repouso.
            let fixa = if pele.is_some() {
                Affine3A::IDENTITY
            } else {
                mundo[i]
            };
            for &p in &no.primitivas {
                let Some(prim) = modelo.primitivas.get(p) else {
                    continue;
                };
                let normal_de = fixa.matrix3.inverse().transpose();
                let vertices = (0..prim.posicoes.len())
                    .map(|v| {
                        let posicao = fixa.transform_point3(Vec3::from(prim.posicoes[v]));
                        let n = prim.normais.get(v).map_or(Vec3::Y, |&n| Vec3::from(n));
                        let n = Vec3::from(normal_de * glam::Vec3A::from(n)).normalize_or_zero();
                        let (indices, pesos) = if pele.is_some() {
                            (
                                prim.ossos.get(v).map_or([0; 4], |j| {
                                    j.map(|j| ossos.get(usize::from(j)).copied().unwrap_or(0))
                                }),
                                pesos_em_bytes(prim.pesos.get(v).copied().unwrap_or_default()),
                            )
                        } else {
                            ([0; 4], [255, 0, 0, 0])
                        };
                        Vertice {
                            posicao: posicao.to_array(),
                            normal: [snorm(n.x), snorm(n.y), snorm(n.z), 0],
                            uv: prim.uvs.get(v).copied().unwrap_or_default(),
                            ossos: indices,
                            pesos,
                        }
                    })
                    .collect::<Vec<_>>();
                let indices = if prim.indices.is_empty() {
                    (0..vertices.len() as u32).collect()
                } else {
                    prim.indices.clone()
                };
                saida.malhas.push(MalhaPreparada {
                    no: no.nome.clone(),
                    vertices,
                    indices,
                    material: prim.material,
                    com_pele: pele.is_some(),
                });
            }
        }
        for anim in &modelo.animacoes {
            saida.nomes_dos_clipes.push(anim.nome.clone());
            saida.clipes.push(Clipe {
                duracao: anim.duracao,
                trilhas: anim
                    .canais
                    .iter()
                    .map(|c| Trilha {
                        no: c.no,
                        tempos: c.tempos.clone(),
                        chaves: chaves(&c.valores),
                    })
                    .filter(|t| t.no < saida.repouso.len() && quantas(&t.chaves) == t.tempos.len())
                    .collect(),
            });
        }
        saida
    }

    /// Animações de um arquivo à parte (`monsters/clips/`): os canais casam pelo nome do nó.
    pub fn juntar_clipes(&mut self, extra: &Modelo) {
        for anim in &extra.animacoes {
            if self.nomes_dos_clipes.contains(&anim.nome) {
                continue;
            }
            let trilhas = anim
                .canais
                .iter()
                .filter_map(|c| {
                    let no = self.no(&extra.nos.get(c.no)?.nome)?;
                    Some(Trilha {
                        no,
                        tempos: c.tempos.clone(),
                        chaves: chaves(&c.valores),
                    })
                })
                .filter(|t| quantas(&t.chaves) == t.tempos.len())
                .collect();
            self.nomes_dos_clipes.push(anim.nome.clone());
            self.clipes.push(Clipe {
                duracao: anim.duracao,
                trilhas,
            });
        }
    }

    /// Nó pelo nome sem caixa, espaços e sublinhados (`Bip01 Head` = `bip01_head`).
    #[must_use]
    pub fn no_solto(&self, nome: &str) -> Option<usize> {
        let limpo = |n: &str| {
            n.chars()
                .filter(|c| !matches!(c, ' ' | '_'))
                .map(|c| c.to_ascii_lowercase())
                .collect::<String>()
        };
        let querido = limpo(nome);
        self.nomes.iter().position(|n| limpo(n) == querido)
    }

    /// Osso do par (nó, inversa); criado se não existir.
    fn osso(&mut self, no: usize, inversa: Affine3A) -> u16 {
        let achado = self
            .juntas
            .iter()
            .zip(&self.inversas)
            .position(|(&n, i)| n == no && i.abs_diff_eq(inversa, 1e-4));
        let i = achado.unwrap_or_else(|| {
            self.juntas.push(no);
            self.inversas.push(inversa);
            self.juntas.len() - 1
        });
        u16::try_from(i).unwrap_or(0)
    }

    #[must_use]
    pub fn no(&self, nome: &str) -> Option<usize> {
        self.nomes.iter().position(|n| n == nome)
    }

    /// Troca os ossos de uma malha de outro esqueleto pelos deste, pelo nome do nó.
    #[must_use]
    pub fn vestir(&self, peca: &Self, malha: usize) -> Option<MalhaPreparada> {
        let origem = peca.malhas.get(malha)?;
        let troca: Vec<u16> = peca
            .juntas
            .iter()
            .map(|&n| {
                let nome = &peca.nomes[n];
                self.juntas
                    .iter()
                    .position(|&j| self.nomes[j].eq_ignore_ascii_case(nome))
                    .and_then(|i| u16::try_from(i).ok())
                    .unwrap_or(0)
            })
            .collect();
        let mut saida = origem.clone();
        for v in &mut saida.vertices {
            v.ossos = v
                .ossos
                .map(|o| troca.get(usize::from(o)).copied().unwrap_or(0));
        }
        Some(saida)
    }

    /// Caixa do corpo na pose de repouso, como o `Box3` do cliente anterior: `(mínimo, máximo)`.
    #[must_use]
    pub fn caixa(&self) -> (Vec3, Vec3) {
        let mut mundo = Vec::new();
        globais(&self.pais, &self.repouso, &mut mundo);
        let ossos: Vec<Affine3A> = self
            .juntas
            .iter()
            .zip(&self.inversas)
            .map(|(&n, &i)| mundo[n] * i)
            .collect();
        let mut min = Vec3::splat(f32::MAX);
        let mut max = Vec3::splat(f32::MIN);
        for malha in &self.malhas {
            for v in &malha.vertices {
                let p = Vec3::from(v.posicao);
                let p = if malha.com_pele {
                    (0..4)
                        .filter(|&i| v.pesos[i] > 0)
                        .map(|i| {
                            ossos
                                .get(usize::from(v.ossos[i]))
                                .map_or(p, |m| m.transform_point3(p))
                                * (f32::from(v.pesos[i]) / 255.0)
                        })
                        .sum()
                } else {
                    p
                };
                min = min.min(p);
                max = max.max(p);
            }
        }
        if min.x > max.x {
            (Vec3::ZERO, Vec3::ZERO)
        } else {
            (min, max)
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
pub(crate) mod testes {
    use super::*;
    use contratos::modelo::{Animacao, Canal, No, Pele, Primitiva};
    use glam::Quat;

    /// Haste de dois ossos (raiz e "Weapon_R_Bone") com um triângulo preso ao segundo.
    pub(crate) fn modelo_de_teste() -> Modelo {
        let no = |nome: &str, pai, y: f32| No {
            nome: nome.into(),
            pai,
            posicao: Vec3::new(0.0, y, 0.0),
            giro: Quat::IDENTITY,
            escala: Vec3::ONE,
            primitivas: Vec::new(),
            pele: None,
        };
        let mut corpo = no("Corpo_u", None, 0.0);
        corpo.primitivas = vec![0];
        corpo.pele = Some(0);
        Modelo {
            nos: vec![
                no("Raiz", None, 0.0),
                no("Weapon_R_Bone", Some(0), 1.0),
                corpo,
            ],
            peles: vec![Pele {
                juntas: vec![0, 1],
                inversas: vec![Mat4::IDENTITY, Mat4::from_translation(-Vec3::Y)],
            }],
            primitivas: vec![Primitiva {
                posicoes: vec![[0.0, 1.0, 0.0], [1.0, 1.0, 0.0], [0.0, 2.0, 0.0]],
                ossos: vec![[1, 0, 0, 0]; 3],
                pesos: vec![[1.0, 0.0, 0.0, 0.0]; 3],
                ..Primitiva::default()
            }],
            animacoes: vec![Animacao {
                nome: "idle".into(),
                duracao: 1.0,
                canais: vec![Canal {
                    no: 1,
                    tempos: vec![0.0, 1.0],
                    valores: Valores::Posicao(vec![Vec3::Y, Vec3::Y * 2.0]),
                }],
            }],
            materiais: Vec::new(),
        }
    }

    #[test]
    fn caixa_em_repouso_e_vestir() {
        let p = ModeloPreparado::de(&modelo_de_teste());
        assert_eq!((p.juntas.len(), p.malhas.len()), (2, 1));
        let (min, max) = p.caixa();
        assert!(min.abs_diff_eq(Vec3::new(0.0, 1.0, 0.0), 1e-5));
        assert!(max.abs_diff_eq(Vec3::new(1.0, 2.0, 0.0), 1e-5));
        let vestida = p.vestir(&p, 0).unwrap();
        assert_eq!(vestida.vertices[0].ossos[0], 1);
        assert_eq!(
            pesos_em_bytes([1.0, 1.0, 1.0, 0.0])
                .iter()
                .map(|&v| u32::from(v))
                .sum::<u32>(),
            255
        );
    }
}
