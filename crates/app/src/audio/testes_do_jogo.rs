//! Das mensagens do servidor aos comandos de som, como o cliente anterior faz (`skill-events.js`,
//! `combat-events.js`, `world-events.js`, `sheet.js`).
use super::*;
use contratos::som::Comando;
use rede::Recebida;
use som::magias::Magias;
use som::objetos::{Portas, Quedas};

const BANCO: &[u8] = br#"{"names":["skill.c","voz.humano","skill.level","itemsound.sword","itemsound.equip"],
 "npc":{},"weapon":{"5":{"h":[3],"e":3},"6":{"h":[],"e":4}},
 "skillSoundRows":{
  "9":[{"level":1,"layers":[[[0,250,80],[null,0,0],[null,0,0]],[[null,0,0],[null,0,0],[null,0,0]],
    [[null,0,0],[null,0,0],[null,0,0]]],"castVoice":[1,null,null,null,null,null,null,null,null,null,null,null,null,null,null],
    "voiceVolume":90,"voiceRadius":30}],
  "20002":[{"level":1,"layers":[[[2,250,40],[null,0,0],[null,0,0]],[[null,0,0],[null,0,0],[null,0,0]],
    [[null,0,0],[null,0,0],[null,0,0]]]}]}}"#;

fn preparar() -> (Jogo, Sons) {
    let mut jogo = Jogo::novo();
    let mut sons = Sons::novo();
    sons.banco = Banco::carregar(BANCO).unwrap();
    sons.magias = Magias::carregar(br#"{"shots":{}}"#, b"{}").unwrap();
    sons.quedas = Quedas::carregar(
        br#"{"sounds":["ItemSound.drop_adena"],"items":{"57":{"m":[0],"at":1,"s":0}}}"#,
    )
    .unwrap();
    sons.portas = Portas::carregar(
        br#"{"doors":{"17":{"position":[46600,60503,-3540],"moveTime":1.0,
          "sounds":{"opening":"ItemSound2.abre"}}}}"#,
    )
    .unwrap();
    chega(
        &mut jogo,
        &mut sons,
        r#"{"op":"enterWorld","char":{"id":1,"name":"a","race":"0","classId":0,"sex":0,
          "paperdoll":{"rhand":5},"x":46588,"y":60503,"z":-3540}}"#,
    );
    sons.ouvinte(
        contratos::medidas::l2_para_cena(46588.0, 60503.0, -3540.0),
        Vec3::Z,
        Vec3::Y,
    );
    sons.comandos().for_each(drop);
    (jogo, sons)
}

/// Como o `nucleo`: primeiro as regras, depois o som.
fn chega(jogo: &mut Jogo, sons: &mut Sons, texto: &str) {
    let recebida = rede::interpretar(texto);
    jogo.receber_recebida(&recebida, 1.0);
    jogo.receber_texto(texto, 1.0);
    if let Recebida::Mensagem(m) = recebida {
        mensagem(sons, jogo, &m);
    }
}

fn tocados(sons: &mut Sons) -> Vec<(String, Option<[f32; 3]>)> {
    sons.comandos()
        .filter_map(|c| match c {
            Comando::Tocar { som, pos, .. } => Some((som, pos)),
            _ => None,
        })
        .collect()
}

fn nomes(sons: &mut Sons) -> Vec<String> {
    tocados(sons).into_iter().map(|t| t.0).collect()
}

/// Altura do som acima dos pés: a cabeça (`entityHeadPos`) ou o centro (`centreOf`) do cliente anterior.
fn altura(jogo: &Jogo, y: f32, vezes: f64) -> bool {
    let c = jogo.corpo(1).unwrap();
    (f64::from(y) - c.pos.y - c.meia_altura * 0.01 * vezes).abs() < 1e-3
}

#[test]
fn conjurar_toca_com_a_voz_do_modelo_na_cabeca() {
    let (mut jogo, mut sons) = preparar();
    chega(
        &mut jogo,
        &mut sons,
        r#"{"op":"skillCast","casterId":1,"targetId":1,"skillId":9,"level":2,"hitTime":1500}"#,
    );
    let t = tocados(&mut sons);
    assert_eq!(t.len(), 2, "{t:?}");
    assert_eq!(
        (t[0].0.as_str(), t[1].0.as_str()),
        ("skill.c", "voz.humano")
    );
    assert!(altura(&jogo, t[0].1.unwrap()[1], 2.2));
}

#[test]
fn subir_de_nivel_toca_no_centro_do_personagem() {
    let (mut jogo, mut sons) = preparar();
    chega(
        &mut jogo,
        &mut sons,
        r#"{"op":"socialAction","id":1,"actionId":15}"#,
    );
    let t = tocados(&mut sons);
    assert_eq!(t[0].0, "skill.level");
    assert!(altura(&jogo, t[0].1.unwrap()[1], 1.0));
}

#[test]
fn todo_golpe_meu_leva_o_som_da_arma_inclusive_o_segundo_do_duplo() {
    let (mut jogo, mut sons) = preparar();
    chega(
        &mut jogo,
        &mut sons,
        r#"{"op":"addNpc","id":2,"npcId":20003,"x":46600,"y":60503,"z":-3540}"#,
    );
    for indice in 0..2 {
        chega(
            &mut jogo,
            &mut sons,
            &format!(r#"{{"op":"attack","id":1,"targetId":2,"damage":3,"hitIndex":{indice}}}"#),
        );
    }
    assert_eq!(nomes(&mut sons), ["itemsound.sword", "itemsound.sword"]);
}

#[test]
fn trocar_de_arma_toca_o_som_de_equipar() {
    let (mut jogo, mut sons) = preparar();
    chega(
        &mut jogo,
        &mut sons,
        r#"{"op":"charSheet","paperdoll":{"rhand":5}}"#,
    );
    assert!(nomes(&mut sons).is_empty());
    chega(
        &mut jogo,
        &mut sons,
        r#"{"op":"charSheet","paperdoll":{"rhand":6}}"#,
    );
    assert_eq!(nomes(&mut sons), ["itemsound.equip"]);
}

#[test]
fn item_arremessado_e_porta_tocam() {
    let (mut jogo, mut sons) = preparar();
    chega(
        &mut jogo,
        &mut sons,
        r#"{"op":"addDrop","id":50,"itemId":57,"count":1,"x":46610,"y":60503,"z":-3540,
          "thrown":true,"dropperId":1}"#,
    );
    assert_eq!(nomes(&mut sons), ["itemsound.item_throw"]);
    sons.avancar(2.0, Vec3::ZERO, 12.0);
    assert_eq!(nomes(&mut sons), ["itemsound.drop_adena"]);
    chega(
        &mut jogo,
        &mut sons,
        r#"{"op":"addDrop","id":51,"itemId":57,"count":1,"x":46610,"y":60503,"z":-3540}"#,
    );
    assert!(nomes(&mut sons).is_empty(), "só apareceu: calado");
    chega(
        &mut jogo,
        &mut sons,
        r#"{"op":"doorStatus","objId":9,"doorId":17,"closed":false,"damage":0}"#,
    );
    assert_eq!(nomes(&mut sons), ["itemsound2.abre"]);
}

#[test]
fn a_opcao_de_sons_noturnos_chega_ao_som() {
    let mut o = Opcoes::default();
    assert!(e_de_som("atmoNightSounds") && e_de_som("audioSfx") && !e_de_som("shadows"));
    assert!(opcao(&mut o, "atmoNightSounds", &serde_json::json!(false)));
    assert!(!o.sons_de_noite);
}
