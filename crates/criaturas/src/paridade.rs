//! A pose daqui contra a do `AnimationMixer` do cliente anterior, no mesmo clipe e instante.
//! Precisa de `node crates/criaturas/fotos/do_jogo.mjs` antes (gera `saida/criaturas/*.json`).
#![allow(clippy::unwrap_used)]
use crate::anim::pose::globais;
use crate::preparado::ModeloPreparado;
use glam::{Mat4, Vec3};

#[path = "../examples/comum/gltf.rs"]
mod gltf_de_teste;

#[test]
#[ignore = "lê arquivos do jogo e as cenas geradas"]
fn ossos_iguais_aos_do_referencia() {
    let projeto = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let do_jogo = std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into());
    let raiz = std::path::Path::new(&do_jogo).join("editor/characters");
    let (mut comparados, mut fora, mut pior) = (0, 0, 0.0_f32);
    for cena in [
        "parado",
        "correndo",
        "atacando",
        "sentado",
        "criaturas",
        "sessenta",
        "corpos-inicial-1",
        "corpos-inicial-2",
        "corpos-inicial-3",
    ] {
        let texto = std::fs::read(projeto.join(format!("saida/criaturas/{cena}.json"))).unwrap();
        let dados: serde_json::Value = serde_json::from_slice(&texto).unwrap();
        for s in dados["seres"].as_array().unwrap() {
            let m = gltf_de_teste::ler(&raiz, s["gltf"].as_str().unwrap()).unwrap();
            let p = ModeloPreparado::de(&m);
            let nome = s["clipe"].as_str().unwrap();
            let clipe = p.nomes_dos_clipes.iter().position(|n| n == nome).unwrap();
            let mut locais = p.repouso.clone();
            let t = s["tempo"].as_f64().unwrap() as f32;
            // O mixer repete o clipe em laço.
            p.clipes[clipe].amostrar(t % p.clipes[clipe].duracao, &mut locais);
            let mut mundo = Vec::new();
            globais(&p.pais, &locais, &mut mundo);
            // O three troca espaços por `_` e tira `[]./:` dos nomes.
            let limpo: Vec<String> = p
                .nomes
                .iter()
                .map(|n| {
                    n.replace(char::is_whitespace, "_")
                        .replace(['[', ']', '.', ':', '/'], "")
                })
                .collect();
            for (osso, matriz) in s["ossos"].as_object().unwrap() {
                let Some(no) = limpo.iter().position(|n| n == osso) else {
                    fora += 1;
                    continue;
                };
                let valores: Vec<f32> = matriz
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|v| v.as_f64().unwrap() as f32)
                    .collect();
                let deles = Mat4::from_cols_slice(&valores);
                let meu = Mat4::from(mundo[no]);
                for ponto in [Vec3::ZERO, Vec3::X * 0.05, Vec3::Y * 0.05] {
                    let d = meu
                        .transform_point3(ponto)
                        .distance(deles.transform_point3(ponto));
                    pior = pior.max(d);
                }
                comparados += 1;
                let d = meu
                    .transform_point3(Vec3::Y * 0.05)
                    .distance(deles.transform_point3(Vec3::Y * 0.05));
                if d >= 2e-3 && std::env::var("MOSTRAR").is_ok() {
                    println!("{cena} {} {osso} {d}", s["modelo"]);
                }
            }
        }
    }
    println!("{comparados} ossos ({fora} sem par), maior diferença {pior:.6} m");
    assert!(comparados > 1000 && pior < 2e-3, "{comparados} {pior}");
}
