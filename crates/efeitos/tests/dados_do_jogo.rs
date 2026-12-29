//! Com os arquivos de verdade do cliente anterior: `cargo test -p efeitos --test do_jogo -- --ignored --nocapture`.
#![allow(clippy::unwrap_used)]
use efeitos::emissor::Emissor;
use efeitos::empacotar::empacotar;
use efeitos::malhas::Malhas;
use efeitos::tabelas::Tabelas;
use serde_json::Value;

const GAMEDATA: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../dados-do-jogo/assets/gamedata"
);

fn ler(n: &str) -> Vec<u8> {
    std::fs::read(format!("{GAMEDATA}/{n}")).unwrap()
}

/// O registro compacto que o motor faz de uma classe é o mesmo que está no `skillvfx.json`.
#[test]
#[ignore = "lê os dados do cliente anterior"]
fn empacota_como_o_referencia() {
    let vfx: Value = serde_json::from_slice(&ler("skillvfx.json")).unwrap();
    let classes: Value = serde_json::from_slice(&ler("lineageeffect.json")).unwrap();
    let (mut conferidos, mut diferentes) = (0, 0);
    for (i, fx) in vfx["fx"].as_array().unwrap().iter().enumerate() {
        let nome = vfx["fxn"][i].as_str().unwrap();
        let Some(lista) = classes[nome]["emitters"].as_array() else {
            continue;
        };
        let meus: Vec<Emissor> = lista
            .iter()
            .filter_map(|e| empacotar(e, 1.0))
            .filter(|e| !matches!(e.k, Some(2 | 3)))
            .collect();
        let deles: Vec<Emissor> = serde_json::from_value(fx["e"].clone()).unwrap();
        if meus.len() != deles.len() {
            println!("{nome}: {} emissores contra {}", meus.len(), deles.len());
            diferentes += 1;
            continue;
        }
        for (mut meu, mut dele) in meus.into_iter().zip(deles) {
            conferidos += 1;
            meu.textura = None;
            meu.malha = None;
            (dele.t, dele.g) = (None, None);
            if meu != dele {
                diferentes += 1;
                if diferentes <= 5 {
                    println!("{nome}:\n  meu  {meu:?}\n  dele {dele:?}");
                }
            }
        }
    }
    println!("{conferidos} emissores conferidos, {diferentes} diferentes");
    assert!(conferidos > 300);
    assert_eq!(diferentes, 0);
}

#[test]
#[ignore = "lê os dados do cliente anterior"]
fn carrega_todas_as_tabelas() {
    let mut t = Tabelas::default();
    t.classes(&ler("effectclasses.json")).unwrap();
    t.magias(&ler("skillvfx.json")).unwrap();
    t.nativas(
        &ler("skillfx-native.json"),
        &ler("soulshot.json"),
        &ler("skillanim.json"),
    )
    .unwrap();
    for c in [
        "e_u004_a",
        "p_u002_a",
        "p_u004_a",
        "e_u505_c",
        "e_u510_e",
        "e_u093_a",
        "e_u093_b",
        "a_u002_a",
        "it_scroll_of_escape_ta",
        "e_u091_aura",
    ] {
        assert!(t.classe(c).is_some(), "{c}");
    }
    let m = Malhas::carregar(&ler("skillmesh.json"), &ler("skillmesh.bin")).unwrap();
    assert!(!m.secoes_de("shockwave00").is_empty());
}
