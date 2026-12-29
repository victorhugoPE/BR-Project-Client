use super::*;
use contratos::modelo::{Alfa, Animacao, Canal, Material, Modelo, No, Pele, Primitiva, Valores};
use criaturas::Preso;
use glam::Quat;
use std::sync::Arc;

fn no(nome: &str, pai: Option<usize>, y: f32) -> No {
    No {
        nome: nome.into(),
        pai,
        posicao: Vec3::new(0.0, y, 0.0),
        giro: Quat::IDENTITY,
        escala: Vec3::ONE,
        primitivas: Vec::new(),
        pele: None,
    }
}

/// Dois ossos (raiz e cabeça a 1 m) e um triângulo de 1 a 2 m preso à cabeça.
fn corpo() -> Modelo {
    let mut malha = no("Corpo_u", None, 0.0);
    malha.primitivas = vec![0];
    malha.pele = Some(0);
    Modelo {
        nos: vec![
            no("Bip01", None, 0.0),
            no("Bip01 Head", Some(0), 1.0),
            malha,
        ],
        peles: vec![Pele {
            juntas: vec![0, 1],
            inversas: vec![Mat4::IDENTITY, Mat4::from_translation(-Vec3::Y)],
        }],
        primitivas: vec![Primitiva {
            posicoes: vec![[2.0, 1.0, 0.0], [3.0, 1.0, 0.0], [2.0, 2.0, 0.0]],
            ossos: vec![[1, 0, 0, 0]; 3],
            pesos: vec![[1.0, 0.0, 0.0, 0.0]; 3],
            material: Some(0),
            ..Primitiva::default()
        }],
        animacoes: vec![Animacao {
            nome: "idle".into(),
            duracao: 1.0,
            canais: vec![Canal {
                no: 1,
                tempos: vec![0.0, 1.0],
                valores: Valores::Posicao(vec![Vec3::Y, Vec3::Y * 3.0]),
            }],
        }],
        materiais: vec![Material {
            nome: "m".into(),
            textura: Some("pele".into()),
            alfa: Alfa::Recortado(0.5),
            dois_lados: true,
            cor: [1.0; 4],
            extras: Default::default(),
        }],
    }
}

fn aparencia(esconder: &[&str], presos: Vec<Preso>) -> Aparencia {
    let corpo = Arc::new(corpo());
    Aparencia {
        clipes: None,
        especie: Especie::Jogador {
            sociais: Default::default(),
            id_modelo: "x".into(),
            postura: "1hs".into(),
        },
        pecas: Vec::new(),
        corpo,
        escala: Vec3::splat(2.0),
        esconder: esconder.iter().map(|s| (*s).to_owned()).collect(),
        presos,
    }
}

#[test]
fn medida_e_centro_como_o_set_from_object_do_referencia() {
    let p = Preparada::de(&aparencia(&[], Vec::new()));
    // 1 m de corpo, escala 2 contada duas vezes; desenhado com a escala uma vez só.
    assert!((p.altura_m - 4.0).abs() < 1e-5);
    let pe = p.raiz.transform_point3(Vec3::new(2.5, 1.0, 0.0));
    assert!(pe.abs_diff_eq(Vec3::new(-5.0, -2.0, 0.0), 1e-5));
}

#[test]
fn o_coberto_nao_desenha_mas_conta_na_altura() {
    let p = Preparada::de(&aparencia(&["Corpo_u"], Vec::new()));
    assert!(p.malhas[0].indices.is_empty());
    assert!((p.altura_m - 4.0).abs() < 1e-5);
}

#[test]
fn arma_vira_um_osso_a_mais_e_segue_o_clipe() {
    let mut arma = corpo();
    arma.peles.clear();
    arma.nos = vec![no("arma", None, 0.0)];
    arma.nos[0].primitivas = vec![0];
    let preso = Preso {
        osso: "Bip01 Head".into(),
        posicao: Vec3::ZERO,
        giro: Quat::IDENTITY,
        modelo: Arc::new(arma),
    };
    let p = Preparada::de(&aparencia(&[], vec![preso]));
    assert_eq!(p.ossos_no_total(), 3);
    assert_eq!(p.malhas[1].vertices[0].ossos, [2, 0, 0, 0]);
    let mut pose = Pose::default();
    p.posar(Some(0.5), &mut pose);
    // No meio do clipe a cabeça está a 2 m no esqueleto; a raiz do palco dobra e desce 4.
    assert!((pose.ossos[2][1][3] - 2.0).abs() < 1e-5);
    assert!((p.cabeca(&pose).y - 0.0).abs() < 1e-5);
    p.posar(None, &mut pose);
    assert!((p.cabeca(&pose).y + 2.0).abs() < 1e-5);
}
