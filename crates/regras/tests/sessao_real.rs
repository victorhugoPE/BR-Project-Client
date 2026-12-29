//! Casos tirados de sessões gravadas no servidor de verdade e comparadas com o cliente anterior.
#![allow(clippy::unwrap_used)]
mod comum;

use comum::*;
use regras::{Jogo, SemCena};

fn lugar(j: &Jogo, id: i32) -> (i32, i32) {
    let mut lugares = Vec::new();
    j.lugares(&mut lugares);
    lugares
        .iter()
        .find(|l| l.id == id)
        .map(|l| (l.x, l.y))
        .unwrap_or_default()
}

#[test]
fn magia_para_o_corpo_de_quem_conjura() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 1000, 0);
    receber(
        &mut j,
        r#"{"op":"addPlayer","id":3,"name":"Outro","x":500,"y":0,"z":0,"runSpeed":120,"walkSpeed":80,"speedMul":1,"running":true}"#,
        0.0,
    );
    for id in [2, 3] {
        let t = format!(r#"{{"op":"move","id":{id},"tx":2000,"ty":0,"tz":0}}"#);
        receber(&mut j, &t, 0.0);
    }
    let t = correr(&mut j, 0.0, 1.0);
    for id in [2, 3] {
        let m = format!(
            r#"{{"op":"skillCast","casterId":{id},"targetId":1,"skillId":1175,"hitTime":1500,"level":1}}"#
        );
        receber(&mut j, &m, t);
    }
    let parados = [lugar(&j, 2), lugar(&j, 3)];
    correr(&mut j, t, 1.0);
    assert_eq!([lugar(&j, 2), lugar(&j, 3)], parados);
}

/// Na investida gravada o cliente anterior ignora o `flyTo` e o `validate` do mesmo instante põe no lugar.
#[test]
fn investida_chega_quando_o_servidor_confere() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 1000, 0);
    receber(
        &mut j,
        r#"{"op":"flyTo","id":1,"x":0,"y":0,"z":16,"tx":600,"ty":0,"tz":16,"flyType":3}"#,
        0.0,
    );
    let t = correr(&mut j, 0.0, 0.1);
    assert_eq!(j.eu().map(|l| l.x), Some(0));
    receber(
        &mut j,
        r#"{"op":"validate","id":1,"x":600,"y":0,"z":16}"#,
        t,
    );
    correr(&mut j, t, 0.1);
    assert_eq!(j.eu().map(|l| l.x), Some(600));
}

/// Meia volta exata: o `Character` e o `NpcEntity` do cliente anterior viram para o lado negativo.
#[test]
fn meia_volta_vira_para_o_lado_do_referencia() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 1000, 0);
    for (id, x) in [(1, 0), (2, 1000)] {
        let t =
            format!(r#"{{"op":"move","id":{id},"x":{x},"y":0,"z":0,"tx":-2000,"ty":0,"tz":0}}"#);
        receber(&mut j, &t, 0.0);
    }
    correr(&mut j, 0.0, 0.1);
    let mut lugares = Vec::new();
    j.lugares(&mut lugares);
    lugares.extend(j.eu());
    for l in lugares {
        assert!(l.rumo > 32768, "{} virou para {}", l.id, l.rumo);
    }
}

/// Só o terreno, 9 m abaixo do piso da loja.
struct Embaixo;

impl regras::Cenario for Embaixo {
    fn altura_desenhada(&self, _x: f64, _y: f64, _z: f64) -> Option<f64> {
        Some(-39.59)
    }
}

/// A loja da Herbiel: o passo que entra na célula do balcão, sem camada de piso, não pode
/// derrubar o corpo para o terreno nem mandar ao servidor uma altura inventada.
#[test]
fn balcao_sem_piso_nao_derruba_o_corpo() {
    let mut j = Jogo::novo();
    let meta = regras::geodata::Meta {
        origin: [42_832.0, 49_984.0],
        cells: 8,
        blocks: 1,
        ..regras::geodata::Meta::default()
    };
    // Célula x = 0: cobertura e terreno; as outras: cobertura, piso e terreno.
    let mut b = vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0, 2];
    for x in 0..8 {
        for _ in 0..8 {
            let camadas: &[i32] = if x == 0 {
                &[-2664, -3928]
            } else {
                &[-2680, -2984, -3928]
            };
            b.push(camadas.len() as u8);
            for h in camadas {
                b.extend(((((h * 2) & 0xFFF0) as u16) | 15).to_le_bytes());
            }
        }
    }
    j.colocar_geodata(regras::geodata::Geodata::nova(meta, b).unwrap());
    receber(
        &mut j,
        r#"{"op":"enterWorld","char":{"id":1,"name":"Eu","x":42850,"y":49990,"z":-2984,"heading":0}}"#,
        0.0,
    );
    let mut t = 0.0;
    let mut correr = |j: &mut Jogo, s: f64| {
        for _ in 0..(s * 60.0) as u32 {
            t += 1.0 / 60.0;
            j.passo(1.0 / 60.0, t, &Embaixo);
        }
        t
    };
    let agora = correr(&mut j, 0.5);
    let antes = j.eu().unwrap().z;
    assert!((antes + 3000).abs() < 40, "{antes}");
    let _ = j.saidas().count();
    receber(
        &mut j,
        r#"{"op":"move","id":1,"x":42850,"y":49990,"z":-2984,"tx":42840,"ty":49990,"tz":-2984}"#,
        agora,
    );
    correr(&mut j, 1.0);
    assert_eq!(j.eu().unwrap().z, antes);
    for p in j.saidas() {
        if let rede::Pedido::ValidatePosition { z, .. } = p {
            assert!((z + 2984).abs() < 40, "{z}");
        }
    }
}

/// Masmorra de vários andares (Elven Ruins): o piso dos objetos (`floorY`) é o da galeria e a
/// geodata chega depois da cena. O andar é o mais perto do z que o servidor disse.
#[test]
fn na_masmorra_o_andar_e_o_do_servidor_mesmo_com_a_geodata_atrasada() {
    for (andar, z) in [(-6280, -6271), (-5896, -5890)] {
        let mut j = Jogo::novo();
        let origem = [32_768.0, 229_376.0];
        // `floorY` no outro andar.
        let piso = if z < -6000 { -5896.0 } else { -6280.0 };
        j.colocar_cena(origem, Vec::new(), Some(piso));
        let t = format!(
            r#"{{"op":"enterWorld","char":{{"id":1,"name":"Eu","x":32830,"y":229450,"z":{z},"heading":0}}}}"#
        );
        receber(&mut j, &t, 0.0);
        j.passo(0.016, 0.016, &SemCena);
        let meta = regras::geodata::Meta {
            origin: origem,
            cells: 32,
            blocks: 4,
            ..regras::geodata::Meta::default()
        };
        let mut b = vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0];
        for _ in 0..16 {
            b.extend([2]);
            for _ in 0..64 {
                b.extend([2]);
                for h in [-5896_i32, -6280] {
                    b.extend(((((h * 2) & 0xFFF0) as u16) | 15).to_le_bytes());
                }
            }
        }
        j.colocar_geodata(regras::geodata::Geodata::nova(meta, b).unwrap());
        j.passo(0.016, 0.032, &SemCena);
        assert_eq!(j.eu().unwrap().z, andar, "entrada em {z}");
        // Teleporte para o outro andar e de volta.
        let outro = if andar == -6280 { -5890 } else { -6271 };
        let t = format!(r#"{{"op":"teleport","id":1,"x":32900,"y":229450,"z":{outro}}}"#);
        receber(&mut j, &t, 0.1);
        j.passo(0.016, 0.116, &SemCena);
        assert!((j.eu().unwrap().z - outro).abs() <= 24, "{:?}", j.eu());
    }
}
