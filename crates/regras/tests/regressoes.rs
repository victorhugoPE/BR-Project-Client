//! Defeitos achados na revisão: altura do meu personagem, aba escondida e marca do clique.
#![allow(clippy::unwrap_used)]
mod comum;

use comum::*;
use contratos::pagina::ParaMotor;
use regras::geodata::{Geodata, Meta};
use regras::{Jogo, SemCena};

/// Geodata com as mesmas camadas (múltiplas de 8) em toda célula.
fn geo(alturas: &[i32]) -> Geodata {
    let mut b = vec![0x31, 0x47, 0x32, 0x4C, 0, 0, 0, 0];
    for _ in 0..64 * 64 {
        // Bloco em camadas, depois as 64 células.
        b.extend_from_slice(&[2]);
        for _ in 0..64 {
            b.push(alturas.len() as u8);
            for h in alturas {
                let w = (((h * 2) & 0xFFF0) as u16) | 15;
                b.extend_from_slice(&w.to_le_bytes());
            }
        }
    }
    let meta = Meta {
        origin: [-4096.0, -4096.0],
        cells: 512,
        blocks: 64,
        ..Meta::default()
    };
    Geodata::nova(meta, b).unwrap()
}

fn passos(j: &mut Jogo, de: f64, segundos: f64) -> f64 {
    let mut t = de;
    while t < de + segundos {
        t += 1.0 / 60.0;
        j.passo(1.0 / 60.0, t, &SemCena);
    }
    t
}

fn entrar_em(j: &mut Jogo, z: i32) {
    let t = format!(
        r#"{{"op":"enterWorld","char":{{"id":1,"name":"Eu","x":0,"y":0,"z":{z},"heading":0}}}}"#
    );
    receber(j, &t, 0.0);
}

#[test]
fn teleporte_nao_volta_para_a_altura_do_login() {
    let mut j = Jogo::novo();
    j.colocar_geodata(geo(&[-3000, 0]));
    entrar_em(&mut j, -2984);
    let t = passos(&mut j, 0.0, 0.2);
    receber(
        &mut j,
        r#"{"op":"teleport","id":1,"x":100,"y":100,"z":16}"#,
        t,
    );
    passos(&mut j, t, 0.2);
    assert_eq!(j.eu().unwrap().z, 0);
}

#[test]
fn mapa_novo_nao_leva_ao_andar_do_login() {
    let mut j = Jogo::novo();
    j.colocar_geodata(geo(&[0, 800]));
    entrar_em(&mut j, 816);
    let t = passos(&mut j, 0.0, 0.2);
    receber(
        &mut j,
        r#"{"op":"validate","id":1,"x":600,"y":0,"z":16}"#,
        t,
    );
    let t = passos(&mut j, t, 0.2);
    assert_eq!(j.eu().unwrap().z, 0);
    j.reassentar();
    passos(&mut j, t, 0.2);
    assert_eq!(j.eu().unwrap().z, 0);
}

#[test]
fn ordem_recem_chegada_nao_adianta_o_tempo_da_aba_escondida() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 0, 0);
    let volta = correr(&mut j, 0.0, 0.1) + 30.0;
    receber(
        &mut j,
        r#"{"op":"move","id":2,"tx":2000,"ty":0,"tz":0,"x":0,"y":0,"z":0}"#,
        volta - 0.05,
    );
    j.passo(30.0, volta, &Plano);
    let x = j.corpo(2).unwrap().pos.x * 100.0;
    assert!(x > 0.0 && x < 100.0, "{x}");
}

#[test]
fn perseguir_um_alvo_tira_a_marca_do_chao() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    let tela = ParaMotor::Tamanho {
        largura: 915,
        altura: 412,
    };
    j.entrada(&tela, &Plano, 0.0);
    let t = correr(&mut j, 0.0, 0.1);
    npc(&mut j, 2, 300, 0);
    tocar(&mut j, 100.0, 300.0, t);
    assert!(j.destino_clicado().is_some());
    receber(
        &mut j,
        r#"{"op":"moveToPawn","id":1,"targetId":2,"distance":40,"x":0,"y":0,"z":16}"#,
        t,
    );
    assert!(j.destino_clicado().is_none());
}

/// O golpe chega com o corpo ainda correndo para o alvo: a corrida não pode apagá-lo.
#[test]
fn o_primeiro_golpe_depois_da_corrida_aparece() {
    for id in [1, 5] {
        let mut j = Jogo::novo();
        entrar(&mut j);
        npc(&mut j, 2, 300, 0);
        if id == 5 {
            receber(
                &mut j,
                r#"{"op":"addPlayer","id":5,"name":"Outro","x":0,"y":0,"z":0,"runSpeed":120,"collisionRadius":9}"#,
                0.0,
            );
        }
        let persegue = format!(
            r#"{{"op":"moveToPawn","id":{id},"targetId":2,"distance":40,"x":0,"y":0,"z":0}}"#
        );
        receber(&mut j, &persegue, 0.0);
        let mut t = 0.0;
        // Faltam uns 15 uu.
        while j.corpo(id).unwrap().pos.x < 2.45 {
            t = correr(&mut j, t, 1.0 / 60.0);
        }
        let golpe = format!(
            r#"{{"op":"attack","id":{id},"targetId":2,"damage":10,"hitIndex":0,"hitDelay":600,"attackType":"SWORD"}}"#
        );
        receber(&mut j, &golpe, t);
        let x = j.corpo(id).unwrap().pos.x;
        for _ in 0..30 {
            t = correr(&mut j, t, 1.0 / 60.0);
            let c = j.corpo(id).unwrap();
            assert_eq!(c.gesto, contratos::cena::Gesto::Atacando, "ser {id}");
            assert!((c.pos.x - x).abs() < 0.01, "ser {id} deslizou batendo");
        }
    }
}

/// `npc_speed` do original: o clipe acompanha o passo do monstro.
#[test]
fn o_ritmo_do_passo_vem_da_tabela_do_monstro() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    npc(&mut j, 2, 300, 300);
    j.carregar_passadas([(20001, [1.5, 0.8])].into_iter());
    npc(&mut j, 3, 300, 600);
    for id in [2, 3] {
        let anda = format!(r#"{{"op":"move","id":{id},"tx":900,"ty":300,"tz":0}}"#);
        receber(&mut j, &anda, 0.0);
    }
    correr(&mut j, 0.0, 0.5);
    for id in [2, 3] {
        assert!((j.corpo(id).unwrap().ritmo - 1.5).abs() < 1e-9);
    }
}

/// Velocidade zero dita pelo servidor é zero: o corpo não escorrega.
#[test]
fn monstro_sem_velocidade_nao_sai_do_lugar() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    receber(
        &mut j,
        r#"{"op":"addNpc","id":2,"npcId":18119,"x":100,"y":0,"z":0,"runSpeed":0,"walkSpeed":0,"running":true}"#,
        0.0,
    );
    receber(
        &mut j,
        r#"{"op":"move","id":2,"tx":900,"ty":0,"tz":0}"#,
        0.0,
    );
    correr(&mut j, 0.0, 2.0);
    let c = j.corpo(2).unwrap();
    assert!((c.pos.x - 1.0).abs() < 1e-9);
    assert_eq!(c.gesto, contratos::cena::Gesto::Parado);
}

/// O servidor anda pelo fundo do lago; na tela quem nada vai na superfície.
#[test]
fn quem_nada_aparece_na_superficie() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    let agua = regras::agua::Agua {
        altura: 200.0,
        rect: [100.0, -1000.0, 2000.0, 1000.0],
    };
    j.colocar_cena([0.0, 0.0], vec![agua], None);
    receber(
        &mut j,
        r#"{"op":"move","id":1,"x":0,"y":0,"z":0,"tx":500,"ty":10,"tz":0}"#,
        0.0,
    );
    correr(&mut j, 0.0, 6.0);
    let c = j.corpo(1).unwrap();
    assert!(c.pos.y.abs() < 0.01, "o ponto do servidor é o fundo");
    assert!(j.estado(1).nadando);
    let imerso = 2.0 - c.visto().y;
    assert!((0.2..0.3).contains(&imerso), "{imerso}");
    // Quem surge já dentro d'água não espera o primeiro passo.
    receber(
        &mut j,
        r#"{"op":"teleport","id":1,"x":900,"y":0,"z":0}"#,
        6.0,
    );
    correr(&mut j, 6.0, 2.0);
    assert!(j.corpo(1).unwrap().visto().y > 1.7);
}

/// Quem chega ao alvo e não ataca fica parado, não correndo no lugar.
#[test]
fn seguir_alguem_acaba_parado() {
    for (i, (x, y)) in [(300, 0), (310, 170), (-233, 411), (97, -388), (501, 502)]
        .into_iter()
        .enumerate()
    {
        for id in [1, 5] {
            let mut j = Jogo::novo();
            entrar(&mut j);
            npc(&mut j, 2, x, y);
            receber(
                &mut j,
                r#"{"op":"addPlayer","id":5,"name":"Outro","x":0,"y":0,"z":0,"runSpeed":127,"collisionRadius":9}"#,
                0.0,
            );
            let segue = format!(
                r#"{{"op":"moveToPawn","id":{id},"targetId":2,"distance":{},"x":0,"y":0,"z":0}}"#,
                40 + i * 7
            );
            receber(&mut j, &segue, 0.0);
            correr(&mut j, 0.0, 9.0);
            let gesto = j.corpo(id).unwrap().gesto;
            assert_eq!(gesto, contratos::cena::Gesto::Parado, "ser {id} em {x},{y}");
        }
    }
}
