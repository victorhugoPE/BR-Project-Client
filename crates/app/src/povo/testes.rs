use super::*;
use regras::SemCena;

fn jogo(mensagens: &[&str]) -> Jogo {
    let mut j = Jogo::novo();
    for t in mensagens {
        j.receber_recebida(&rede::interpretar(t), 0.0);
    }
    j.passo(0.016, 0.1, &SemCena);
    j
}

const EU: &str = r#"{"op":"enterWorld","char":{"id":1,"name":"Eu","race":"Elf","classId":18,"sex":0,
    "x":46588,"y":60503,"z":-3540,"paperdoll":{"rhand":6,"chest":1100}}}"#;
const BICHO: &str = r#"{"op":"addNpc","id":2,"npcId":20003,"isAttackable":1,"level":3,"x":46600,
    "y":60500,"z":-3540,"collisionRadius":10,"collisionHeight":22}"#;
const OUTRO: &str = r#"{"op":"addNpc","id":3,"npcId":20003,"isAttackable":1,"level":3,"x":46700,
    "y":60500,"z":-3540}"#;

fn pedidos(t: &[Tarefa]) -> Vec<Chave> {
    t.iter()
        .filter_map(|t| match t {
            Tarefa::Pedir(c) => Some(*c),
            _ => None,
        })
        .collect()
}

#[test]
fn pede_cada_corpo_uma_vez_e_veste_quem_espera() {
    let mut p = Povo::default();
    p.tabelas.carregar(
        br#"{"20003":["Goblin","9CE8A9FF",""]}"#,
        br#"{"npcs":{}}"#,
        b"{}",
    );
    let j = jogo(&[EU, BICHO, OUTRO]);
    p.sincronizar(&j);
    let t: Vec<Tarefa> = p.tarefas().collect();
    let chaves = pedidos(&t);
    assert_eq!(chaves.len(), 2, "eu e o goblin, uma vez");
    let Some(Chave::Jogador(v)) = chaves.iter().find(|c| matches!(c, Chave::Jogador(_))) else {
        panic!("sem o meu corpo");
    };
    assert_eq!((v.raca, v.classe, v.mao_direita, v.peito), (1, 18, 6, 1100));
    let rotulo = t.iter().find_map(|t| match t {
        Tarefa::Rotular(2, r) => Some(r),
        _ => None,
    });
    let rotulo = rotulo.unwrap();
    assert_eq!((&*rotulo.nome, &*rotulo.titulo), ("Goblin", "Lv 3"));
    assert_eq!(rotulo.raio_de_colisao, Some(10.0));
    assert_eq!(p.esperando(|_| true), 3);
    p.sincronizar(&j);
    assert_eq!(p.tarefas().count(), 0, "nada mudou");
    p.chegou(Chave::Npc(20003), None);
    assert_eq!(p.esperando(|_| true), 1);
}

#[test]
fn quem_sai_e_esquecido() {
    let mut p = Povo::default();
    let mut j = jogo(&[EU, BICHO]);
    p.sincronizar(&j);
    p.tarefas().for_each(drop);
    j.receber_recebida(&rede::interpretar(r#"{"op":"remove","id":2}"#), 0.2);
    j.passo(0.016, 0.2, &SemCena);
    p.sincronizar(&j);
    assert!(p.tarefas().any(|t| matches!(t, Tarefa::Esquecer(2))));
}

/// Regressão: `criaturas` solta a textura sem uso; quem volta ficava sem imagem.
#[test]
fn textura_solta_faz_carregar_de_novo() {
    let mut p = Povo::default();
    let j = jogo(&[EU, BICHO]);
    p.sincronizar(&j);
    p.tarefas().for_each(drop);
    let chave = Chave::Npc(20003);
    p.guardar_texturas(chave, vec!["goblin".into()]);
    p.chegou(chave, Some(corpo_vazio()));
    p.sincronizar(&j);
    assert!(
        p.tarefas()
            .any(|t| matches!(t, Tarefa::Vestir(2, c, _) if c == chave))
    );
    assert_eq!(p.texturas_de(chave), ["goblin"]);
    p.perdeu(chave);
    p.sincronizar(&j);
    assert!(pedidos(&p.tarefas().collect::<Vec<_>>()).contains(&chave));
}

/// Quem sai e volta é outro corpo nas regras: a medida vai de novo.
#[test]
fn o_raio_do_desenho_chega_as_regras() {
    use contratos::modelo::{Modelo, No, Primitiva};
    let mut p = Povo::default();
    let mut j = jogo(&[EU, BICHO]);
    p.sincronizar(&j);
    let mut a = corpo_vazio();
    a.escala = glam::Vec3::splat(0.5);
    a.corpo = Arc::new(Modelo {
        nos: vec![No {
            nome: "corpo".into(),
            pai: None,
            posicao: glam::Vec3::ZERO,
            giro: glam::Quat::IDENTITY,
            escala: glam::Vec3::ONE,
            primitivas: vec![0],
            pele: None,
        }],
        primitivas: vec![Primitiva {
            posicoes: vec![[0.5, 0.0, 0.0], [-0.5, 1.0, 0.0]],
            ..Primitiva::default()
        }],
        ..Modelo::default()
    });
    p.informar_raios(&mut j);
    assert_eq!(j.corpo(2).unwrap().raio_desenhado, None);
    p.chegou(Chave::Npc(20003), Some(a));
    p.sincronizar(&j);
    p.informar_raios(&mut j);
    assert_eq!(j.corpo(2).unwrap().raio_desenhado, Some(0.25));
    for t in [r#"{"op":"remove","id":2}"#, BICHO] {
        j.receber_recebida(&rede::interpretar(t), 0.2);
    }
    j.passo(0.016, 0.3, &SemCena);
    p.sincronizar(&j);
    p.informar_raios(&mut j);
    assert_eq!(j.corpo(2).unwrap().raio_desenhado, Some(0.25));
}

fn corpo_vazio() -> Aparencia {
    Aparencia {
        especie: criaturas::Especie::Npc(Default::default()),
        corpo: Default::default(),
        escala: glam::Vec3::ONE,
        esconder: Vec::new(),
        pecas: Vec::new(),
        presos: Vec::new(),
        clipes: None,
    }
}

#[test]
fn titulo_brasao_heroi_e_cubicos_da_ficha() {
    let mut p = Povo::default();
    let mut j = jogo(&[EU]);
    p.sincronizar(&j);
    p.tarefas().for_each(drop);
    let ficha =
        r#"{"op":"charSheet","id":1,"title":"Capitao","crestId":7,"hero":true,"cubics":[1,3]}"#;
    let brasao = r#"{"op":"clanCrest","id":7,"data":"AAAA"}"#;
    for t in [ficha, brasao] {
        j.receber_recebida(&rede::interpretar(t), 0.2);
        j.receber_texto(t, 0.2);
    }
    j.passo(0.016, 0.3, &SemCena);
    p.sincronizar(&j);
    let t: Vec<Tarefa> = p.tarefas().collect();
    assert!(t.iter().any(|t| matches!(t, Tarefa::Estado(1, _, true))));
    assert!(
        t.iter()
            .any(|t| matches!(t, Tarefa::Cubicos(1, c) if c == &[1, 3]))
    );
    assert!(
        t.iter()
            .any(|t| matches!(t, Tarefa::Brasao { nome, .. } if nome == "brasao/cla/7"))
    );
    assert!(t.iter().any(|t| matches!(t, Tarefa::Rotular(1, r)
        if r.titulo == "Capitao" && r.brasao.as_deref() == Some("brasao/cla/7"))));
}

#[test]
fn title_update_sobre_mim_vai_ao_rotulo() {
    let mut p = Povo::default();
    let mut j = jogo(&[EU]);
    p.sincronizar(&j);
    p.tarefas().for_each(drop);
    let t = r#"{"op":"titleUpdate","id":1,"title":"Auto Farming"}"#;
    j.receber_recebida(&rede::interpretar(t), 0.2);
    j.passo(0.016, 0.3, &SemCena);
    p.sincronizar(&j);
    assert!(p.tarefas().any(|t| matches!(t, Tarefa::Rotular(1, r)
                if r.titulo == "Auto Farming" && r.cor_do_titulo == Some([0xfa, 0xcc, 0x15]))));
}

#[test]
fn falha_de_um_corpo_vale_so_ate_reconectar() {
    let mut p = Povo::default();
    let j = jogo(&[EU]);
    p.sincronizar(&j);
    let t: Vec<Tarefa> = p.tarefas().collect();
    let chave = pedidos(&t)[0];
    p.chegou(chave, None);
    p.sincronizar(&j);
    assert!(pedidos(&p.tarefas().collect::<Vec<_>>()).is_empty());
    p.limpar();
    p.sincronizar(&j);
    assert_eq!(pedidos(&p.tarefas().collect::<Vec<_>>()), [chave]);
}

/// Os 4 bytes de `npcname-e.dat` são um número ARGB em ordem invertida.
#[test]
fn a_cor_do_subtitulo_sai_como_no_original() {
    let mut t = Tabelas::default();
    t.carregar(
        br#"{"1":["Kutus","3F8BFEFF","Raid Boss"],"2":["Mirrors","0080FFFF","Quest Monster"],"3":"Lector"}"#,
        br#"{"npcs":{}}"#,
        b"{}",
    );
    let cor = |npc| t.npc(npc).cor_do_titulo;
    assert_eq!(cor(1), Some([0xfe, 0x8b, 0x3f]));
    assert_eq!(cor(2), Some([0xff, 0x80, 0x00]));
    assert_eq!(cor(3), Some([0xa9, 0xe8, 0x9c]));
}

#[test]
fn o_subtitulo_mandado_pelo_servidor_aparece() {
    let mut p = Povo::default();
    p.tabelas.carregar(
        br#"{"20003":["Goblin","9CE8A9FF",""],"20004":["Kutus","3F8BFEFF","Raid Boss"]}"#,
        br#"{"npcs":{}}"#,
        b"{}",
    );
    let npc = |id: i32, npc: i32, atacavel: i32, extra: &str| {
        format!(
            r#"{{"op":"addNpc","id":{id},"npcId":{npc},"isAttackable":{atacavel},"level":80,"x":46600,"y":60500,"z":-3540{extra}}}"#
        )
    };
    let mensagens = [
        npc(2, 20003, 1, r#","npcTitle":"*""#),
        npc(3, 20003, 1, r#","npcTitle":"* Champion""#),
        npc(4, 20004, 1, r#","npcTitle":"*""#),
        npc(5, 20004, 1, ""),
        npc(6, 20003, 0, r#","npcTitle":"Heroi da Vila""#),
        npc(7, 20003, 1, r#","npcTitle":"Fulano","summon":true"#),
    ];
    let mut todas = vec![EU];
    todas.extend(mensagens.iter().map(String::as_str));
    p.sincronizar(&jogo(&todas));
    let titulos: HashMap<i32, (String, Option<[u8; 3]>)> = p
        .tarefas()
        .filter_map(|t| match t {
            Tarefa::Rotular(id, r) => Some((id, (r.titulo, r.cor_do_titulo))),
            _ => None,
        })
        .collect();
    let titulo = |id| titulos[&id].0.as_str();
    assert_eq!(titulo(2), "Lv 80 *");
    assert_eq!(titulo(3), "Lv 80 * Champion");
    assert_eq!(titulo(4), "Lv 80 * Raid Boss");
    assert_eq!(titulo(5), "Lv 80 Raid Boss", "gateway antigo");
    assert_eq!(titulo(6), "Heroi da Vila");
    assert_eq!(titulo(7), "Fulano");
    assert_eq!(titulos[&7].1, Some([0x9c, 0xb3, 0xec]));
    assert_eq!(titulos[&4].1, Some([0xfe, 0x8b, 0x3f]));
}
