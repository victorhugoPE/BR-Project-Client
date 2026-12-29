//! Sombras próprias do jogo (o cliente anterior não é a régua aqui): a luz do sol ou da lua vista de cima
//! num mapa de profundidade. O que é parado fica num mapa guardado, refeito em fatias quando o
//! jogador se afasta ou o sol anda; a cada quadro ele é copiado e só os seres entram por cima.
//!
//! Cada parte projeta em [`crate::Parte::projetar`] e lê com `sombra_tira` (`sombra.wgsl`).
mod mapas;
mod passagem;

pub(crate) use mapas::Mapas;
pub use mapas::{Recepcao, VistaDaLuz};

use glam::{Mat4, Vec3};

/// Declarações e funções de quem recebe sombra; quem inclui declara `sombra`, `sombra_mapa`,
/// `sombra_parada` e `sombra_comparar` no grupo que quiser.
pub const SOMBRA_WGSL: &str = crate::sombra_wgsl!();

/// O mesmo trecho como literal, para `concat!`.
#[macro_export]
macro_rules! sombra_wgsl {
    () => {
        // Relativo à pasta de quem chama: todas as crates são vizinhas.
        include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../placa/src/sombra.wgsl"
        ))
    };
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Qualidade {
    #[default]
    Desligada,
    /// Dois mapas de 1024 (perto e longe), uma leitura por ponto (celular).
    ///
    /// Na escala da cena um personagem tem cerca de 0,46 de altura: um mapa só, largo o
    /// bastante para árvores, o deixaria com meia dúzia de texels.
    Simples,
    /// Um mapa só, do cenário em volta do jogador; os seres ficam com a mancha macia no chão
    /// (nível Lite do celular).
    Leve,
    /// Três cascatas de 2048 e borda filtrada (computador).
    Alta,
}

/// Como a sombra do que é parado acompanha o sol.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Tique {
    /// Passa aos poucos de um mapa ao seguinte onde a placa sabe (o computador, em todo nível); no
    /// celular troca de uma vez.
    #[default]
    Padrao,
    /// Teste no celular: `Simples` e `Leve` também passam aos poucos (duas leituras por ponto).
    Passagem,
    /// Teste no celular: `Simples` e `Leve` refazem o mapa o tempo todo, em degraus menores.
    Passos,
}

/// Em `Tique::Passos`: quantas vezes menor é o degrau, e em quantos quadros sai cada mapa.
const PASSOS_POR_DEGRAU: f32 = 10.0;
const FATIAS_DOS_PASSOS: u32 = 6;

impl Qualidade {
    /// O plano com o jeito de acompanhar o sol. `sabe_passar`: `Placa::passagem_da_sombra`.
    #[must_use]
    pub(crate) fn plano_com(self, tique: Tique, sabe_passar: bool) -> Option<Plano> {
        let p = self.plano()?;
        Some(if self != Self::Alta && tique == Tique::Passos {
            Plano {
                passos: PASSOS_POR_DEGRAU,
                fatias: FATIAS_DOS_PASSOS,
                ..p
            }
        } else {
            Plano {
                passagem: sabe_passar,
                ..p
            }
        })
    }

    #[must_use]
    fn plano(self) -> Option<Plano> {
        match self {
            Self::Desligada => None,
            Self::Leve => Some(Plano {
                lado_do_mapa: 1024,
                cascatas: &[Cascata {
                    lado_m: 32.0,
                    folga_m: 3.0,
                    giro: GIRO_LARGO,
                    passa: O_PASSO_TODO,
                }],
                fatias: 4,
                com_seres: 0,
                sumico_m: [9.0, 13.0],
                amostras: 1,
                passagem: false,
                passos: 1.0,
            }),
            Self::Simples => Some(Plano {
                lado_do_mapa: 1024,
                cascatas: &[
                    Cascata {
                        lado_m: 16.0,
                        folga_m: 2.0,
                        giro: GIRO_FINO,
                        passa: PRIMEIRA_METADE,
                    },
                    Cascata {
                        lado_m: 70.0,
                        folga_m: 8.0,
                        giro: GIRO_LARGO,
                        passa: SEGUNDA_METADE,
                    },
                ],
                fatias: 4,
                com_seres: 2,
                sumico_m: [20.0, 27.0],
                amostras: 1,
                passagem: false,
                passos: 1.0,
            }),
            Self::Alta => Some(Plano {
                lado_do_mapa: 2048,
                cascatas: &[
                    Cascata {
                        lado_m: 14.0,
                        folga_m: 1.5,
                        giro: GIRO_FINO,
                        passa: PRIMEIRA_METADE,
                    },
                    Cascata {
                        lado_m: 48.0,
                        folga_m: 4.0,
                        giro: GIRO_FINO,
                        passa: SEGUNDA_METADE,
                    },
                    Cascata {
                        lado_m: 200.0,
                        folga_m: 20.0,
                        giro: GIRO_LARGO,
                        passa: O_PASSO_TODO,
                    },
                ],
                fatias: 3,
                com_seres: 2,
                sumico_m: [65.0, 80.0],
                amostras: 9,
                passagem: false,
                passos: 1.0,
            }),
        }
    }
}

/// 0,02 e 0,05 grau: nas cascatas largas o texel é maior.
const GIRO_FINO: f32 = 0.000_35;
const GIRO_LARGO: f32 = 0.000_87;

/// Quando, dentro do degrau do sol, o mapa novo entra. As duas cascatas com seres se revezam: na
/// passagem eles são desenhados nos dois mapas dela, e assim só numa de cada vez.
const PRIMEIRA_METADE: [f32; 2] = [0.0, 0.5];
const SEGUNDA_METADE: [f32; 2] = [0.5, 1.0];
const O_PASSO_TODO: [f32; 2] = [0.0, 1.0];

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Cascata {
    /// Lado do quadrado coberto.
    pub lado_m: f32,
    /// Quanto o jogador anda antes de o mapa guardado ser refeito.
    pub folga_m: f32,
    /// Quanto o sol anda (seno do ângulo) antes disso. Ele leva 1,2 s para andar 0,02 grau: em passos
    /// menores que um texel a sombra desliza, em vez de dar o pulo de 0,1 grau a cada 6 s.
    pub giro: f32,
    /// Começo e fim da passagem para o mapa novo, em frações desse giro.
    pub passa: [f32; 2],
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Plano {
    pub lado_do_mapa: u32,
    pub cascatas: &'static [Cascata],
    /// Em quantos quadros o mapa parado é refeito.
    pub fatias: u32,
    /// Quantas cascatas (as de perto) recebem os seres.
    pub com_seres: usize,
    /// Começo e fim do sumiço, pela distância ao jogador.
    pub sumico_m: [f32; 2],
    pub amostras: u32,
    /// Dois mapas guardados por cascata, um entrando no lugar do outro.
    pub passagem: bool,
    /// Divide o giro das cascatas.
    pub passos: f32,
}

impl Plano {
    pub(crate) fn cascata(&self, c: usize) -> Cascata {
        let c = self.cascatas[c];
        Cascata {
            giro: c.giro / self.passos,
            ..c
        }
    }
}

/// O que o jogo pede a cada quadro.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sombra {
    pub qualidade: Qualidade,
    /// Para onde está o sol (ou a lua), com a altura já limitada.
    pub direcao: Vec3,
    /// Quanto da luz do céu a sombra tira, por canal (lâmpadas nunca); zero é sem sombra.
    pub forca: Vec3,
    /// Pés do jogador.
    pub foco: Vec3,
}

impl Default for Sombra {
    fn default() -> Self {
        Self {
            qualidade: Qualidade::Desligada,
            direcao: Vec3::Y,
            forca: Vec3::ZERO,
            foco: Vec3::ZERO,
        }
    }
}

impl Sombra {
    #[must_use]
    pub fn ligada(&self) -> bool {
        self.qualidade != Qualidade::Desligada && self.forca.max_element() > 0.001
    }
}

/// Até onde o mapa enxerga para o lado do sol e para o lado oposto.
const FUNDO_M: f32 = 100.0;

/// O centro da vista da luz em volta de `foco`, preso à grade dos texels que passa por `ancora`:
/// andar não faz a borda da sombra tremer.
fn centro_da_vista(f: &Feito, lado_m: f32, lado_do_mapa: u32) -> (Vec3, Vec3, Vec3) {
    let d = f.direcao.normalize_or(Vec3::Y);
    let apoio = if d.y.abs() > 0.99 { Vec3::Z } else { Vec3::Y };
    let direita = apoio.cross(d).normalize();
    let cima = d.cross(direita);
    let texel = lado_m / lado_do_mapa as f32;
    let preso =
        |eixo: Vec3| f.ancora.dot(eixo) + ((f.foco - f.ancora).dot(eixo) / texel).round() * texel;
    let centro = direita * preso(direita) + cima * preso(cima) + d * f.foco.dot(d).round();
    (centro, cima, d)
}

/// Vista ortográfica da luz sobre um quadrado em volta do foco.
#[must_use]
pub(crate) fn vista_da_luz(f: &Feito, lado_m: f32, lado_do_mapa: u32) -> Mat4 {
    let (centro, cima, d) = centro_da_vista(f, lado_m, lado_do_mapa);
    let m = lado_m * 0.5;
    glam::camera::rh::proj::directx::orthographic(-m, m, -m, m, 0.0, 2.0 * FUNDO_M)
        * glam::camera::rh::view::look_at_mat4(centro + d * FUNDO_M, centro, cima)
}

/// Com que o mapa guardado foi feito.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Feito {
    pub foco: Vec3,
    pub direcao: Vec3,
    pub revisao: u64,
    /// Ponto por onde a grade dos texels passa.
    pub ancora: Vec3,
}

impl Feito {
    /// O pedido de agora para o mapa que tinha `self`. A grade nova passa pelo centro da antiga:
    /// quando o sol anda, a sombra desliza com ele em vez de a borda inteira pular de fase.
    #[must_use]
    pub(crate) fn seguinte(&self, agora: &Self, c: &Cascata, lado_do_mapa: u32) -> Self {
        Self {
            ancora: centro_da_vista(self, c.lado_m, lado_do_mapa).0,
            ..*agora
        }
    }
}

/// Seno do ângulo entre duas direções vizinhas (graus de sobra: 1).
fn desvio(a: Vec3, b: Vec3) -> f32 {
    if a.dot(b) < 0.99 {
        1.0
    } else {
        a.cross(b).length()
    }
}

#[must_use]
pub(crate) fn velho(f: &Feito, agora: &Feito, c: &Cascata) -> bool {
    let d = agora.foco - f.foco;
    d.x.hypot(d.z) > c.folga_m
        || d.y.abs() > c.folga_m
        || desvio(f.direcao, agora.direcao) > c.giro
        || f.revisao != agora.revisao
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    /// Posição, em texels, de um ponto fixo do mundo.
    fn no_texel(m: Mat4, p: Vec3) -> (f32, f32) {
        let q = m.project_point3(p);
        ((q.x * 0.5 + 0.5) * 1024.0, (0.5 - q.y * 0.5) * 1024.0)
    }

    #[test]
    fn no_computador_todo_nivel_passa_aos_poucos_e_no_celular_so_no_teste() {
        for q in [Qualidade::Alta, Qualidade::Simples, Qualidade::Leve] {
            assert!(q.plano_com(Tique::Padrao, true).unwrap().passagem, "{q:?}");
            assert!(
                !q.plano_com(Tique::Padrao, false).unwrap().passagem,
                "{q:?}"
            );
        }
        assert!(
            !Qualidade::Leve
                .plano_com(Tique::Passos, false)
                .unwrap()
                .passagem
        );
    }

    #[test]
    fn andar_nao_muda_a_fase_dos_texels() {
        let sol = Vec3::new(0.5, 0.75, -0.43).normalize();
        let p = Vec3::new(465.3, -35.0, -605.7);
        let vista = |foco| {
            let f = Feito {
                foco,
                direcao: sol,
                revisao: 0,
                ancora: Vec3::ZERO,
            };
            vista_da_luz(&f, 72.0, 1024)
        };
        let a = no_texel(vista(p), p);
        for passo in [0.013, 0.4, 3.7, 11.03] {
            let foco = p + Vec3::new(passo, passo * 0.1, -passo * 0.6);
            let b = no_texel(vista(foco), p);
            for d in [a.0 - b.0, a.1 - b.1] {
                assert!((d - d.round()).abs() < 0.02, "{passo}: {d}");
            }
        }
    }

    #[test]
    fn o_foco_fica_no_meio_e_o_alto_fica_mais_perto_da_luz() {
        let sol = Vec3::new(0.3, 0.8, 0.2).normalize();
        let p = Vec3::new(10.0, 5.0, -20.0);
        let f = Feito {
            foco: p,
            direcao: sol,
            revisao: 0,
            ancora: p,
        };
        let m = vista_da_luz(&f, 64.0, 1024);
        let q = m.project_point3(p);
        assert!(q.x.abs() < 0.01 && q.y.abs() < 0.01 && (q.z - 0.5).abs() < 0.01);
        assert!(m.project_point3(p + sol * 10.0).z < q.z);
    }

    #[test]
    fn o_sol_andando_desliza_a_sombra_sem_pulo_de_fase() {
        let c = Cascata {
            lado_m: 48.0,
            folga_m: 4.0,
            giro: GIRO_FINO,
            passa: O_PASSO_TODO,
        };
        let sol = |graus: f32| Vec3::new(graus.to_radians().cos(), 1.0, 0.4).normalize();
        let no_chao = Vec3::new(465.3, -35.0, -605.7);
        let mut f = Feito {
            foco: no_chao,
            direcao: sol(40.0),
            revisao: 0,
            ancora: Vec3::ZERO,
        };
        let mut antes = no_texel(vista_da_luz(&f, c.lado_m, 1024), no_chao);
        for i in 1..200 {
            // O jogador vai andando enquanto o sol gira de 0,02 em 0,02 grau.
            let agora = Feito {
                foco: no_chao + Vec3::X * (i as f32 * 0.01),
                direcao: sol(40.0 + i as f32 * 0.02),
                ..f
            };
            f = f.seguinte(&agora, &c, 1024);
            let depois = no_texel(vista_da_luz(&f, c.lado_m, 1024), no_chao);
            // Só passos inteiros da grade (o jogador andou) e um resto que não se vê.
            for d in [depois.0 - antes.0, depois.1 - antes.1] {
                assert!((d - d.round()).abs() < 0.1, "{i}: {d}");
            }
            antes = depois;
        }
    }

    #[test]
    fn refaz_so_quando_precisa() {
        let c = Cascata {
            lado_m: 70.0,
            folga_m: 8.0,
            giro: GIRO_LARGO,
            passa: O_PASSO_TODO,
        };
        let f = Feito {
            foco: Vec3::ZERO,
            direcao: Vec3::Y,
            revisao: 3,
            ancora: Vec3::ZERO,
        };
        let mut g = f;
        g.foco = Vec3::new(5.0, 0.0, 5.0);
        assert!(!velho(&f, &g, &c));
        g.foco.x = 9.0;
        assert!(velho(&f, &g, &c));
        g = f;
        g.direcao = Vec3::new(0.0005, 1.0, 0.0).normalize();
        assert!(!velho(&f, &g, &c), "o sol andou menos que um degrau");
        g.direcao = Vec3::new(0.001, 1.0, 0.0).normalize();
        assert!(velho(&f, &g, &c));
        g.direcao = -Vec3::Y;
        assert!(velho(&f, &g, &c), "do sol para a lua");
        g = f;
        g.revisao = 4;
        assert!(velho(&f, &g, &c));
    }
}
