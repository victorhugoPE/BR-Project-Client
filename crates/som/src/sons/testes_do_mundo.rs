//! Arma, magias do servidor, item caindo e porta, como o `gamesound.js`, o `drops.js` e o
//! `doors.js` do cliente anterior.
use super::*;

const BANCO: &[u8] = br#"{"names":["skill.c","skill.s","voz.c","voz.s","itemsound.equip"],
 "npc":{},"weapon":{"6":{"h":[],"e":4}},
 "skillSoundRows":{
  "9":[{"level":1,"layers":[[[0,250,80],[1,250,40],[null,0,0]],[[null,0,0],[null,0,0],[null,0,0]],
    [[null,0,0],[null,0,0],[null,0,0]]],"castVoice":[2,2,2,2,2,2,2,2,2,2,2,2,2,2,null],
    "throwVoice":[3,3,3,3,3,3,3,3,3,3,3,3,3,3,null],"voiceVolume":90,"voiceRadius":30}],
  "2039":[{"level":1,"layers":[[[0,220,30],[1,250,40],[null,0,0]],[[null,0,0],[null,0,0],[null,0,0]],
    [[null,0,0],[null,0,0],[null,0,0]]]}],
  "2031":[{"level":1,"layers":[[[0,250,40],[null,0,0],[null,0,0]],[[null,0,0],[null,0,0],[null,0,0]],
    [[null,0,0],[null,0,0],[null,0,0]]]}]}}"#;
const TIROS: &[u8] = br#"{"shots":{"2039":{"kind":"soulshot","grade":1}}}"#;
const ANIM: &[u8] = br#"{"9":{"levels":[1,3],"style":7},"2031":{"levels":[1],"style":0}}"#;
const QUEDAS: &[u8] = br#"{"sounds":["ItemSound.drop_adena","ItemSound.drop_sword"],
 "items":{"57":{"m":[0],"at":5,"s":0},"2":{"m":[0],"at":1,"s":1},"3":{"m":[],"at":1,"s":1}}}"#;
const PORTAS: &[u8] = br#"{"doors":{"17":{"position":[100,0,0],"moveTime":1.0,"sounds":{
 "opening":"ItemSound2.abre","opened":"ItemSound2.aberta","closing":"ItemSound2.fecha",
 "closed":"ItemSound2.fechada","damage":["ItemSound2.dano"],"broken":["ItemSound2.quebrou"]}},
 "18":{"position":[0,0,0],"sounds":{"opening":null,"damage":[null],"broken":[null]}}}}"#;

fn sons() -> Sons {
    let mut s = Sons::novo();
    s.banco = Banco::carregar(BANCO).unwrap();
    s.magias = Magias::carregar(TIROS, ANIM).unwrap();
    s.quedas = Quedas::carregar(QUEDAS).unwrap();
    s.portas = Portas::carregar(PORTAS).unwrap();
    s.ouvinte(Vec3::ZERO, Vec3::Z, Vec3::Y);
    s.comandos().for_each(drop);
    s
}

/// (som, ganho × 255, alcance, posição)
fn tocados(s: &mut Sons) -> Vec<(String, f32, f32, Option<[f32; 3]>)> {
    s.comandos()
        .filter_map(|c| match c {
            Comando::Tocar {
                som,
                ganho,
                alcance,
                pos,
                ..
            } => Some((som, (ganho * 255.0).round(), alcance, pos)),
            _ => None,
        })
        .collect()
}

fn nomes(s: &mut Sons) -> Vec<String> {
    tocados(s).into_iter().map(|t| t.0).collect()
}

#[test]
fn equipar_so_toca_na_troca_depois_da_primeira_arma() {
    let mut s = sons();
    s.equipamento(Some(5));
    s.equipamento(Some(5));
    assert!(nomes(&mut s).is_empty(), "a primeira é calada");
    s.equipamento(Some(6));
    let c: Vec<_> = s.comandos().collect();
    assert!(
        matches!(&c[..], [Comando::Tocar { som, pos: None, canal: Canal::Ui, ganho, .. }]
        if som == "itemsound.equip" && (ganho * 255.0 - 250.0).abs() < 0.1)
    );
    s.equipamento(Some(0));
    s.equipamento(None);
    s.equipamento(Some(6));
    assert!(nomes(&mut s).is_empty(), "sessão nova começa calada");
}

#[test]
fn tiro_de_alma_toca_so_a_fase_do_disparo_e_na_hora() {
    let mut s = sons();
    s.magia_do_servidor(1, 2039, 1, Some(0), Vec3::X);
    assert_eq!(nomes(&mut s), ["skill.s"]);
    s.tiro_de(1, 2039, 1, Vec3::X);
    assert!(nomes(&mut s).is_empty(), "o marco dos efeitos não repete");
}

#[test]
fn conjuracao_e_disparo_levam_a_voz_do_personagem() {
    let mut s = sons();
    s.magia_do_servidor(1, 9, 3, Some(6), Vec3::X);
    assert_eq!(nomes(&mut s), ["skill.c", "voz.c"]);
    s.tiro_de(1, 9, 1, Vec3::X);
    assert_eq!(nomes(&mut s), ["skill.s", "voz.s"]);
    s.parar_conjuracao(1);
    assert_eq!(s.comandos().count(), 2);
}

#[test]
fn magia_sem_corpo_toca_sem_voz_e_nao_se_cancela() {
    let mut s = sons();
    s.magia_do_servidor(1, 2031, 1, Some(6), Vec3::X);
    assert_eq!(nomes(&mut s), ["skill.c"]);
    s.parar_conjuracao(1);
    assert_eq!(s.comandos().count(), 0);
}

#[test]
fn item_arremessado_assobia_na_saida_e_bate_na_chegada() {
    let mut s = sons();
    let (de, ate) = (Vec3::new(1.0, 1.0, 0.0), Vec3::X);
    s.queda(7, 2, de, ate, 0.5);
    assert_eq!(
        tocados(&mut s),
        [(
            "itemsound.item_throw".to_owned(),
            250.0,
            15.0,
            Some(de.to_array())
        )]
    );
    s.avancar(0.4, Vec3::ZERO, 12.0);
    assert!(nomes(&mut s).is_empty());
    s.avancar(0.2, Vec3::ZERO, 12.0);
    assert_eq!(
        tocados(&mut s),
        [(
            "itemsound.drop_sword".to_owned(),
            250.0,
            15.0,
            Some(ate.to_array())
        )]
    );
}

#[test]
fn adena_toca_na_hora_item_sem_malha_nunca_e_o_recolhido_nao_bate() {
    let mut s = sons();
    s.queda(8, 57, Vec3::Y, Vec3::X, 0.5);
    assert_eq!(nomes(&mut s), ["itemsound.drop_adena"]);
    s.queda(9, 3, Vec3::Y, Vec3::X, 0.5);
    assert!(nomes(&mut s).is_empty());
    s.queda(10, 2, Vec3::Y, Vec3::X, 0.5);
    s.esquecer(10);
    s.comandos().for_each(drop);
    s.avancar(1.0, Vec3::ZERO, 12.0);
    assert!(nomes(&mut s).is_empty());
}

#[test]
fn porta_toca_ao_mexer_ao_parar_e_ao_apanhar() {
    let mut s = sons();
    s.porta(17, true, 0, false);
    assert!(nomes(&mut s).is_empty());
    s.porta(17, false, 0, true);
    let t = tocados(&mut s);
    assert_eq!(
        t,
        [(
            "itemsound2.abre".to_owned(),
            220.0,
            20.0,
            Some([1.0, 0.0, 0.0])
        )]
    );
    s.avancar(1.1, Vec3::ZERO, 12.0);
    assert_eq!(nomes(&mut s), ["itemsound2.aberta"]);
    s.porta(17, false, 2, true);
    assert_eq!(nomes(&mut s), ["itemsound2.dano"]);
    s.porta(17, false, 6, true);
    assert_eq!(nomes(&mut s), ["itemsound2.quebrou"]);
    // Um `doorInfo` acerta a porta calado e desfaz o fim pendente.
    s.porta(17, true, 0, true);
    assert_eq!(nomes(&mut s), ["itemsound2.fecha"]);
    s.porta(17, false, 0, false);
    s.avancar(2.0, Vec3::ZERO, 12.0);
    assert!(nomes(&mut s).is_empty());
}

#[test]
fn lista_com_nulo_como_no_doors_json_fica_calada() {
    let mut s = sons();
    s.porta(18, true, 0, false);
    s.porta(18, false, 6, true);
    assert!(nomes(&mut s).is_empty());
}

/// Os arquivos de verdade do cliente anterior (fora do repositório).
#[test]
#[ignore = "lê o cliente anterior"]
fn le_as_tabelas_do_referencia() {
    let raiz = std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into());
    let ler = |a: &str| std::fs::read(format!("{raiz}/assets/{a}")).unwrap();
    Banco::carregar(&ler("audio/bindings.json")).unwrap();
    let portas = Portas::carregar(&ler("gamedata/doors.json")).unwrap();
    assert!(portas.porta(17_220_001).is_some());
    let quedas = Quedas::carregar(&ler("gamedata/dropmesh.json")).unwrap();
    assert!(
        quedas
            .item(57)
            .is_some_and(|(at, s)| at == 5 && s.is_some())
    );
    let m = Magias::carregar(
        &ler("gamedata/soulshot.json"),
        &ler("gamedata/skillanim.json"),
    )
    .unwrap();
    assert!(m.e_tiro(2039) && !m.e_tiro(1177) && m.sem_corpo(2031, 1) && !m.sem_corpo(1177, 1));
}
