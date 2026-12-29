//! Os postes e lanternas de rua. O original quase não os liga a uma luz (na Elven Village as 25 do
//! mapa são de dentro das lojas), e de noite ficavam apagados: aqui todo poste conhecido acende
//! (dono, 26/12). O ponto é o do vidro da malha, em metros, com Y para cima.
use crate::ambiente::lampadas::Lampiao;
use crate::ambiente::linear;
use crate::entrada::Objetos;
use glam::{Mat4, Vec3};

const ACENDE: f32 = 22.5;
const APAGA: f32 = 6.5;
const ALCANCE_M: f32 = 11.0;
const FORCA: f32 = 0.9;
/// As lanternas dos elfos ficam a um palmo da parede clara, numa cidade que já tem luz própria.
const FORCA_ELFICA: f32 = 0.45;
/// Lâmpada do mapa mais perto que isto de um poste é a mesma: vale a do poste.
const A_MESMA_M: f32 = 2.5;

const VELA: u32 = 0x00ff_b45e;
const ELFICA: u32 = 0x00b4_ecff;
const ELFICA_DOURADA: u32 = 0x00ff_dc9a;
const NEGRA: u32 = 0x00b0_8cff;

struct Poste {
    malha: &'static str,
    vidros: &'static [[f32; 3]],
    cor: u32,
    /// Tamanho do brilho, em metros.
    halo: f32,
}

const fn poste(malha: &'static str, vidros: &'static [[f32; 3]], cor: u32, halo: f32) -> Poste {
    Poste {
        malha,
        vidros,
        cor,
        halo,
    }
}

/// Medidos nas malhas: o centro do material do vidro.
const POSTES: [Poste; 27] = [
    // Aldeia dos elfos: postes de quatro lanternas, lanternas de corrente, portais e coreto.
    poste(
        "o_e_acc_top",
        &[
            [0.58, 3.62, 0.0],
            [-0.58, 3.62, 0.0],
            [0.0, 3.62, 0.58],
            [0.0, 3.62, -0.58],
        ],
        ELFICA_DOURADA,
        0.55,
    ),
    poste("o_e_lamp", &[[0.0, -0.45, 0.0]], ELFICA_DOURADA, 0.6),
    poste(
        "o_e_lamp_01_top",
        &[
            [0.33, 0.45, 0.0],
            [-0.33, 0.45, 0.0],
            [0.0, 0.45, 0.33],
            [0.0, 0.45, -0.33],
        ],
        ELFICA_DOURADA,
        0.5,
    ),
    poste("o_e_brg_gate", &[[-9.39, 4.7, 0.0]], ELFICA, 1.0),
    poste("o_e_d1", &[[0.0, 1.7, 0.0]], ELFICA, 0.9),
    poste("o_e_found", &[[0.0, 0.5, 0.0]], ELFICA, 0.8),
    poste("hed_lamp", &[[0.0, -0.16, 0.0]], ELFICA_DOURADA, 0.4),
    // Elfos negros.
    poste("o_de_lamp01", &[[0.0, 0.13, 0.0]], NEGRA, 0.6),
    poste("o_de_lamp02", &[[0.0, 0.65, 0.0]], NEGRA, 0.6),
    // Giran, Gludio, Gludin, Dion e a Ilha Falante.
    poste(
        "giran_stlight01",
        &[[-0.4, 0.65, 0.0], [0.4, 0.65, 0.0]],
        VELA,
        0.5,
    ),
    poste(
        "giran_stlight02",
        &[[-0.39, 0.66, 0.0], [0.23, 0.66, 0.0]],
        VELA,
        0.5,
    ),
    poste("giran_port_loadlamp", &[[0.0, 1.13, 0.0]], VELA, 0.55),
    poste("gl_p_lamp02", &[[0.0, 0.01, 0.01]], VELA, 0.5),
    poste("o_loadlamp01", &[[0.1, 0.14, 0.01]], VELA, 0.5),
    poste("o_loadlamp02", &[[0.1, 0.14, 0.01]], VELA, 0.5),
    poste("o_homelamp01", &[[-0.02, -0.09, 0.02]], VELA, 0.45),
    // Aden, Innadril, Rune, Schuttgart e os anões.
    poste(
        "aden_village_stlight",
        &[[-0.42, 0.72, 0.0], [0.42, 0.72, 0.0]],
        VELA,
        0.5,
    ),
    poste(
        "innadrile_slight",
        &[[-0.2, 0.42, 0.0], [0.2, 0.42, 0.0], [0.0, 0.72, 0.0]],
        VELA,
        0.45,
    ),
    poste("rune_light02", &[[0.0, 0.11, 0.05]], VELA, 0.5),
    poste("rune_streetlight", &[[0.0, 1.91, 0.0]], VELA, 0.55),
    poste("rune_c_lamp", &[[0.0, -0.04, 0.0]], VELA, 0.45),
    poste("rune_port_lamp", &[[0.0, 0.82, 0.0]], VELA, 0.55),
    poste("sch_castle_light01", &[[0.0, 0.1, 0.0]], VELA, 0.5),
    poste("dwarf_light01", &[[-0.72, 0.96, 0.0]], VELA, 0.5),
    poste("dwarf_light02", &[[-0.63, 1.0, 0.0]], VELA, 0.5),
    poste("dwarf_lair_lamplight", &[[0.0, 0.0, 0.0]], VELA, 0.5),
    // Acampamentos dos silenos.
    poste("silenos_light", &[[0.0, 0.52, 0.0]], VELA, 0.55),
];

/// Um ponto aceso; só o primeiro de cada poste ilumina em volta, pelo meio dos vidros.
#[derive(Debug, Clone, Copy)]
pub struct Aceso {
    pub posicao: Vec3,
    pub cor: Vec3,
    pub tamanho: f32,
}

#[derive(Debug, Default)]
pub struct Postes {
    pub luzes: Vec<Lampiao>,
    pub brilhos: Vec<Aceso>,
}

impl Postes {
    /// Soma os postes de uma leva de objetos.
    pub fn somar(&mut self, objetos: &Objetos) {
        for lote in &objetos.lotes {
            let nomes = lote.modelo.nos.iter().map(|n| n.nome.as_str());
            let Some(p) = nomes
                .filter_map(|n| POSTES.iter().find(|p| p.malha.eq_ignore_ascii_case(n)))
                .next()
            else {
                continue;
            };
            let cor = linear(p.cor);
            let forca = if p.cor == ELFICA_DOURADA {
                FORCA_ELFICA
            } else {
                FORCA
            };
            let meio = p.vidros.iter().map(|&v| Vec3::from(v)).sum::<Vec3>()
                / p.vidros.len().max(1) as f32;
            for i in &lote.instancias {
                let m = Mat4::from_scale_rotation_translation(i.escala, i.giro, i.posicao);
                self.luzes.push(Lampiao {
                    posicao: m.transform_point3(meio),
                    cor: cor * forca,
                    alcance: ALCANCE_M,
                    acende: ACENDE,
                    apaga: APAGA,
                });
                self.brilhos.extend(p.vidros.iter().map(|&v| Aceso {
                    posicao: m.transform_point3(v.into()),
                    cor,
                    tamanho: p.halo,
                }));
            }
        }
    }

    #[must_use]
    pub fn ja_tem(&self, l: &Lampiao) -> bool {
        self.luzes
            .iter()
            .any(|p| p.posicao.distance_squared(l.posicao) < A_MESMA_M * A_MESMA_M)
    }
}

/// O brilho dos postes acompanha as luzes deles.
#[must_use]
pub fn nivel(hora: f32) -> f32 {
    let sobe = ((hora - ACENDE) / 0.25).clamp(0.0, 1.0);
    let desce = ((APAGA - hora) / 0.25).clamp(0.0, 1.0);
    if hora >= 12.0 { sobe } else { desce }
}

#[cfg(test)]
mod testes {
    use super::*;
    use crate::entrada::{Instancia, Lote};
    use contratos::modelo::{Modelo, No};
    use glam::Quat;
    use std::sync::Arc;

    fn objetos(malha: &str) -> Objetos {
        Objetos {
            lotes: vec![Lote {
                modelo: Arc::new(Modelo {
                    nos: vec![No {
                        nome: malha.into(),
                        pai: None,
                        posicao: Vec3::ZERO,
                        giro: Quat::IDENTITY,
                        escala: Vec3::ONE,
                        primitivas: vec![],
                        pele: None,
                    }],
                    ..Default::default()
                }),
                instancias: vec![Instancia {
                    posicao: Vec3::new(10.0, 0.0, 0.0),
                    giro: Quat::from_rotation_y(std::f32::consts::PI),
                    escala: Vec3::splat(2.0),
                }],
            }],
            texturas: Default::default(),
        }
    }

    #[test]
    fn o_poste_acende_no_vidro_e_uma_luz_so() {
        let mut p = Postes::default();
        p.somar(&objetos("Giran_StLight02"));
        assert_eq!((p.luzes.len(), p.brilhos.len()), (1, 2));
        // Girado meia volta e o dobro do tamanho.
        assert!((p.brilhos[0].posicao - Vec3::new(10.78, 1.32, 0.0)).length() < 1e-3);
        assert!(p.ja_tem(&Lampiao {
            posicao: Vec3::new(11.0, 0.0, 0.0),
            ..p.luzes[0]
        }));
        p.somar(&objetos("Giran_Floor"));
        assert_eq!(p.luzes.len(), 1);
    }

    #[test]
    fn so_de_noite() {
        assert_eq!((nivel(12.0), nivel(2.0), nivel(23.0)), (0.0, 1.0, 1.0));
        assert!(nivel(6.4) < 1.0 && nivel(7.0) == 0.0);
    }
}
