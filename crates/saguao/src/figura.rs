//! O personagem arrumado para desenhar: uma malha por peça, uma paleta de ossos só (os rígidos
//! entram como ossos a mais) e a transformação de `Character.load` (escala, centro, pés no chão).
use criaturas::anim::escolha::{Postura, clipe_na_postura};
use criaturas::anim::pose::{Chaves, Clipe, Osso, Trilha, Trs, globais, linhas};
use criaturas::{Aparencia, Especie};
use glam::{Affine3A, Mat4, Vec3};

mod malhas;
pub use malhas::{Malha, Material, Vertice};

#[derive(Debug, Clone)]
pub struct Preparada {
    pais: Vec<Option<usize>>,
    repouso: Vec<Trs>,
    /// Nó e inversa de cada osso de pele.
    juntas: Vec<(usize, Affine3A)>,
    /// Nó e posição local de cada peça rígida; vêm depois das juntas na paleta.
    rigidos: Vec<(usize, Affine3A)>,
    parado: Option<Clipe>,
    cabeca: Option<usize>,
    pub malhas: Vec<Malha>,
    pub materiais: Vec<Material>,
    /// `root` do cliente anterior: escala e deslocamento que põem os pés na origem.
    pub raiz: Mat4,
    pub altura_m: f32,
}

/// Espaço de trabalho reaproveitado entre quadros.
#[derive(Debug, Default)]
pub struct Pose {
    locais: Vec<Trs>,
    mundo: Vec<Affine3A>,
    pub ossos: Vec<Osso>,
}

fn e_cabeca(nome: &str) -> bool {
    nome.eq_ignore_ascii_case("bip01 head") || nome.eq_ignore_ascii_case("bip01_head")
}

impl Preparada {
    #[must_use]
    pub fn de(a: &Aparencia) -> Self {
        let corpo = &a.corpo;
        let pais: Vec<_> = corpo.nos.iter().map(|n| n.pai).collect();
        let repouso: Vec<Trs> = corpo
            .nos
            .iter()
            .map(|n| Trs {
                posicao: n.posicao,
                giro: n.giro,
                escala: n.escala,
            })
            .collect();
        let postura = match &a.especie {
            Especie::Jogador { postura, .. } => Postura::de_nome(postura),
            Especie::Npc(_) => Postura::Mao,
        };
        let nomes: Vec<String> = corpo.animacoes.iter().map(|c| c.nome.clone()).collect();
        let parado = clipe_na_postura(&nomes, "idle", postura)
            .and_then(|i| corpo.animacoes.get(i))
            .map(|anim| Clipe {
                duracao: anim.duracao,
                trilhas: anim
                    .canais
                    .iter()
                    .filter_map(|c| {
                        let (chaves, quantas) = match &c.valores {
                            contratos::modelo::Valores::Posicao(v) => {
                                (Chaves::Posicao(v.clone()), v.len())
                            }
                            contratos::modelo::Valores::Giro(v) => {
                                (Chaves::Giro(v.clone()), v.len())
                            }
                            contratos::modelo::Valores::Escala(v) => {
                                (Chaves::Escala(v.clone()), v.len())
                            }
                        };
                        (c.no < repouso.len() && quantas == c.tempos.len()).then(|| Trilha {
                            no: c.no,
                            tempos: c.tempos.clone(),
                            chaves,
                        })
                    })
                    .collect(),
            });
        let cabeca = corpo.nos.iter().position(|n| e_cabeca(&n.nome));
        let montadas = malhas::montar(a, &pais, &repouso);
        let mut saida = Self {
            pais,
            repouso,
            juntas: montadas.juntas,
            rigidos: montadas.rigidos,
            parado,
            cabeca,
            malhas: montadas.malhas,
            materiais: montadas.materiais,
            raiz: Mat4::IDENTITY,
            altura_m: 0.0,
        };
        // `setFromObject` sobre malha com pele aplica a escala da raiz duas vezes (os ossos já a
        // trazem): no humano guerreiro (1,03) o cliente anterior mede 3% a mais, e a câmera segue essa medida.
        let (min, max) = saida.caixa_do_corpo(montadas.malhas_do_corpo, a.escala * a.escala);
        // `ch.heightM || 0.42`: modelo sem altura não pode pôr a câmera dentro do alvo.
        saida.altura_m = max.y - min.y;
        if !saida.altura_m.is_normal() {
            saida.altura_m = 0.42;
        }
        let meio = (min + max) * 0.5;
        saida.raiz = Mat4::from_translation(Vec3::new(-meio.x, -min.y, -meio.z))
            * Mat4::from_scale(a.escala);
        saida
    }

    /// `Box3.setFromObject` no carregamento: o corpo base em repouso, sem roupa nem arma.
    fn caixa_do_corpo(&self, quantas: usize, escala: Vec3) -> (Vec3, Vec3) {
        let mut pose = Pose::default();
        self.posar(None, &mut pose);
        let mut min = Vec3::splat(f32::MAX);
        let mut max = Vec3::splat(f32::MIN);
        for malha in self.malhas.iter().take(quantas) {
            for v in &malha.vertices {
                let p = Vec3::from(v.posicao);
                let mut s = Vec3::ZERO;
                for i in 0..4 {
                    let peso = f32::from(v.pesos[i]) / 255.0;
                    let Some(o) = pose.ossos.get(usize::from(v.ossos[i])) else {
                        continue;
                    };
                    let linha = |l: [f32; 4]| l[0] * p.x + l[1] * p.y + l[2] * p.z + l[3];
                    s += Vec3::new(linha(o[0]), linha(o[1]), linha(o[2])) * peso;
                }
                let s = s * escala;
                min = min.min(s);
                max = max.max(s);
            }
        }
        if min.x > max.x {
            (Vec3::ZERO, Vec3::ZERO)
        } else {
            (min, max)
        }
    }

    /// Paleta de ossos no instante `t` do clipe parado; `None` é o repouso do glTF.
    pub fn posar(&self, t: Option<f32>, pose: &mut Pose) {
        pose.locais.clear();
        pose.locais.extend_from_slice(&self.repouso);
        if let (Some(t), Some(c)) = (t, &self.parado) {
            let t = if c.duracao > 0.0 {
                t.rem_euclid(c.duracao)
            } else {
                0.0
            };
            c.amostrar(t, &mut pose.locais);
        }
        globais(&self.pais, &pose.locais, &mut pose.mundo);
        let mundo = &pose.mundo;
        pose.ossos.clear();
        pose.ossos.extend(
            self.juntas
                .iter()
                .chain(&self.rigidos)
                .map(|&(no, local)| linhas(&(mundo[no] * local))),
        );
    }

    /// Onde está o osso da cabeça na última pose, já no chão do palco.
    #[must_use]
    pub fn cabeca(&self, pose: &Pose) -> Vec3 {
        self.cabeca.and_then(|i| pose.mundo.get(i)).map_or_else(
            || Vec3::Y * (self.altura_m * 0.9),
            |m| self.raiz.transform_point3(Vec3::from(m.translation)),
        )
    }

    #[cfg(test)]
    pub(crate) fn ossos_no_total(&self) -> usize {
        self.juntas.len() + self.rigidos.len()
    }
}

#[cfg(test)]
#[path = "figura_testes.rs"]
mod testes;
