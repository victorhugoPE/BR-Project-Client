use super::*;
use crate::fluxo::Papel;
use rede::{EventoTransporte, Memoria};
use regras::{Cenario, SemCena};

fn conectado() -> Nucleo<Memoria> {
    let mut n = Nucleo::novo(false, Memoria::default);
    n.fluxo
        .disponiveis(["21_19".to_owned(), "20_22".to_owned()]);
    n.recado(
        &ParaMotor::Conectar {
            url: "ws://x".into(),
            aparelho: "a".into(),
            retomada: None,
        },
        &SemCena,
        0.0,
    );
    chega(&mut n, EventoTransporte::Abriu);
    n
}

fn chega(n: &mut Nucleo<Memoria>, e: EventoTransporte) {
    n.conexao.as_mut().unwrap().transporte.chega(e);
    n.rede(1.0, true);
}

fn texto(n: &mut Nucleo<Memoria>, t: &str) {
    chega(n, EventoTransporte::Texto(t.to_owned()));
}

fn enviados(n: &Nucleo<Memoria>) -> &[String] {
    &n.conexao.as_ref().unwrap().transporte.enviados
}

#[test]
fn entra_teleporta_e_avisa_que_a_cena_esta_pronta() {
    let mut n = conectado();
    texto(
        &mut n,
        r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":46588,"y":60503,"z":-3540}}"#,
    );
    texto(&mut n, r#"{"op":"session","token":"k","slot":2}"#);
    assert!(n.recados().any(|r| matches!(
        r,
        DoMotor::Retomada {
            retomada: Some(Retomada { slot: 2, .. })
        }
    )));
    let ordens = n.ordens();
    let id = ordens.iter().find_map(|o| match o {
        Ordem::Carregar {
            id,
            papel: Papel::Centro,
            ..
        } => Some(*id),
        _ => None,
    });
    n.fluxo.info(id.unwrap(), true);
    n.fluxo.terminou(id.unwrap(), true);
    n.passo(0.016, 1.1, &SemCena);
    n.quadro_desenhado();
    assert!(n.recados().any(|r| r == DoMotor::Carregando { parte: 1.0 }));
    n.ordens();
    texto(
        &mut n,
        r#"{"op":"teleport","id":1,"x":15670,"y":142983,"z":-2705}"#,
    );
    assert!(n.fluxo.carregando());
    assert_eq!(n.fluxo.centro(), Some("20_22"));
    assert!(!enviados(&n).iter().any(|t| t.contains("sceneReady")));
}

#[test]
fn queda_mantem_o_mundo_atras_do_aviso_e_guarda_a_chave() {
    let mut n = conectado();
    texto(&mut n, r#"{"op":"session","token":"k","slot":0}"#);
    texto(
        &mut n,
        r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":46588,"y":60503,"z":-3540}}"#,
    );
    texto(
        &mut n,
        r#"{"op":"addPlayer","id":2,"name":"b","x":46600,"y":60500,"z":-3540}"#,
    );
    n.recados().for_each(drop);
    chega(&mut n, EventoTransporte::Fechou);
    let recados: Vec<DoMotor> = n.recados().collect();
    assert!(recados.contains(&DoMotor::Conexao {
        estado: EstadoConexao::Fechada
    }));
    assert!(
        !recados
            .iter()
            .any(|r| matches!(r, DoMotor::Retomada { .. }))
    );
    // Como no cliente anterior: o mapa e o meu boneco ficam; os outros somem.
    assert_eq!(n.fluxo.centro(), Some("21_19"));
    assert!(n.jogo.eu().is_some());
    assert!(n.jogo.corpo(1).is_some() && n.jogo.corpo(2).is_none());
    n.recado(
        &ParaMotor::Conectar {
            url: "ws://x".into(),
            aparelho: "a".into(),
            retomada: None,
        },
        &SemCena,
        2.0,
    );
    assert_eq!(n.fluxo.centro(), None, "ligação nova começa do zero");
    assert!(n.jogo.eu().is_none());
}

/// O chão é o plano y = `altura`.
struct Plano(f32);

impl Cenario for Plano {
    fn tracar(
        &self,
        origem: glam::Vec3,
        direcao: glam::Vec3,
        _alcance: f32,
    ) -> Option<regras::Toque> {
        let t = (self.0 - origem.y) / direcao.y;
        (t > 0.0).then(|| regras::Toque {
            distancia: t,
            ponto: origem + direcao * t,
            normal: Some(glam::Vec3::Y),
        })
    }
}

fn no_mundo(chao: &Plano) -> Nucleo<Memoria> {
    let mut n = conectado();
    texto(
        &mut n,
        r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":46588,"y":60503,"z":-3540}}"#,
    );
    let tamanho = ParaMotor::Tamanho {
        largura: 1000,
        altura: 500,
    };
    n.recado(&tamanho, chao, 1.0);
    n.passo(0.016, 1.1, chao);
    n.fluxo.limpar();
    n.recados().for_each(drop);
    n
}

fn ponteiro(fase: FasePonteiro, id: i32, x: f32) -> ParaMotor {
    ParaMotor::Ponteiro {
        fase,
        id,
        x,
        y: 450.0,
        botao: 0,
        toque: true,
    }
}

#[test]
fn magia_no_chao_vai_ao_servidor_so_quando_ha_ponto() {
    let chao = Plano(-36.0);
    let mut n = no_mundo(&chao);
    let mirar = ParaMotor::HabilidadeNoChao {
        habilidade: 1225,
        x: 500.0,
        y: 450.0,
        ctrl: true,
        shift: false,
    };
    n.recado(&mirar, &regras::SemCena, 2.0);
    assert!(!enviados(&n).iter().any(|t| t.contains("skillUseGround")));
    assert!(n.recados().any(|r| r
        == DoMotor::MiraNoChao {
            habilidade: 1225,
            acertou: false
        }));
    n.recado(&mirar, &chao, 2.1);
    let pedido = enviados(&n).last().unwrap();
    assert!(
        pedido.starts_with(r#"{"op":"skillUseGround","skillId":1225,"x":46"#),
        "{pedido}"
    );
    assert!(
        pedido.ends_with(r#""ctrl":true,"shift":false}"#),
        "{pedido}"
    );
    assert!(n.recados().any(|r| r
        == DoMotor::MiraNoChao {
            habilidade: 1225,
            acertou: true
        }));
}

/// Um `Baixou` que nunca soltou não trava o dedo seguinte com o mesmo número, e a perda de foco
/// (a página manda `cancelou`, ou `visivel` falso) solta todos.
#[test]
fn dedo_preso_nao_trava_o_toque_seguinte() {
    let chao = Plano(-36.0);
    let mut n = no_mundo(&chao);
    let andou = |n: &Nucleo<Memoria>| enviados(n).iter().filter(|t| t.contains("moveTo")).count();
    n.recado(&ponteiro(FasePonteiro::Baixou, 7, 500.0), &chao, 2.0);
    n.recado(&ponteiro(FasePonteiro::Baixou, 7, 520.0), &chao, 2.1);
    n.recado(&ponteiro(FasePonteiro::Soltou, 7, 520.0), &chao, 2.2);
    n.passo(0.016, 2.3, &chao);
    assert_eq!(andou(&n), 1, "o mesmo dedo recomeça");
    n.recado(&ponteiro(FasePonteiro::Baixou, 8, 300.0), &chao, 3.0);
    n.recado(&ponteiro(FasePonteiro::Baixou, 9, 700.0), &chao, 3.0);
    n.recado(&ParaMotor::Visivel { visivel: false }, &chao, 3.1);
    n.recado(&ParaMotor::Visivel { visivel: true }, &chao, 3.2);
    n.recado(&ponteiro(FasePonteiro::Baixou, 10, 480.0), &chao, 4.0);
    n.recado(&ponteiro(FasePonteiro::Soltou, 10, 480.0), &chao, 4.1);
    n.passo(0.016, 4.2, &chao);
    assert_eq!(andou(&n), 2, "a perda de foco soltou os presos");
}

#[test]
fn o_golpe_faz_a_vitima_recuar_no_contato_e_nao_antes() {
    let mut n = conectado();
    texto(
        &mut n,
        r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":46588,"y":60503,"z":-3540}}"#,
    );
    texto(
        &mut n,
        r#"{"op":"addNpc","id":2,"npcId":20003,"x":46600,"y":60503,"z":-3540}"#,
    );
    let recuos = |n: &mut Nucleo<Memoria>| {
        n.povo
            .tarefas()
            .filter(|t| matches!(t, Tarefa::Reagir(1, _)))
            .count()
    };
    texto(
        &mut n,
        r#"{"op":"attack","id":2,"targetId":1,"damage":5,"hitDelay":500}"#,
    );
    texto(
        &mut n,
        r#"{"op":"attack","id":2,"targetId":1,"damage":0,"miss":true,"hitDelay":500}"#,
    );
    n.passo(0.016, 1.2, &SemCena);
    assert_eq!(recuos(&mut n), 0);
    n.passo(0.016, 1.6, &SemCena);
    assert_eq!(recuos(&mut n), 1);
}

#[test]
fn o_destaque_so_muda_com_o_mouse_andando_e_fica_no_arrasto_da_camera() {
    let chao = Plano(0.0);
    let mut n = no_mundo(&chao);
    let mover = |botao, toque| ParaMotor::Ponteiro {
        fase: FasePonteiro::Moveu,
        id: 1,
        x: 2.0,
        y: 2.0,
        botao,
        toque,
    };
    n.destaque = Some(9);
    n.recado(&mover(2, false), &chao, 2.0);
    assert_eq!(n.destaque, Some(9), "arrasto com o botão direito");
    n.recado(&mover(0, false), &chao, 2.1);
    assert_eq!(n.destaque, None, "o mouse saiu de cima");
    n.destaque = Some(9);
    n.recado(&mover(0, true), &chao, 2.2);
    assert_eq!(n.destaque, None, "com o dedo não há destaque");
}

#[test]
fn arqueiro_e_esquecido_quando_sai_ou_a_cena_troca() {
    let mut n = conectado();
    texto(
        &mut n,
        r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":46588,"y":60503,"z":-3540}}"#,
    );
    let chega_arqueiro = |n: &mut Nucleo<Memoria>| {
        texto(
            n,
            r#"{"op":"addNpc","id":2,"npcId":20003,"x":46600,"y":60503,"z":-3540}"#,
        );
        texto(
            n,
            r#"{"op":"attack","id":2,"targetId":1,"damage":5,"attackType":"BOW"}"#,
        );
        n.passo(0.016, 1.2, &SemCena);
        assert!(n.arqueiros.contains(&2));
    };
    chega_arqueiro(&mut n);
    texto(&mut n, r#"{"op":"remove","id":2}"#);
    n.passo(0.016, 1.3, &SemCena);
    assert!(n.arqueiros.is_empty());
    chega_arqueiro(&mut n);
    texto(
        &mut n,
        r#"{"op":"teleport","id":1,"x":15670,"y":142983,"z":-2705}"#,
    );
    assert!(n.arqueiros.is_empty());
}

#[test]
fn aba_escondida_nao_acumula_e_volta_sem_rajada() {
    let mut n = conectado();
    texto(
        &mut n,
        r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":46588,"y":60503,"z":-3540}}"#,
    );
    n.passo(0.016, 1.0, &SemCena);
    n.recados().for_each(drop);
    let chega_escondida = |n: &mut Nucleo<Memoria>, t: String, agora: f64| {
        n.conexao
            .as_mut()
            .unwrap()
            .transporte
            .chega(EventoTransporte::Texto(t));
        n.rede(agora, false);
    };
    // Um som pedido antes de esconder e ainda não mandado.
    n.sons.tocar_2d("ItemSound.x", 255.0);
    for i in 0..3600 {
        let (id, agora) = (100 + i, 2.0 + f64::from(i));
        for m in [
            format!(
                r#"{{"op":"addNpc","id":{id},"npcId":20003,"isAttackable":1,"x":46600,"y":60500,"z":-3540}}"#
            ),
            format!(r#"{{"op":"attack","id":{id},"targetId":1,"hitDelay":500}}"#),
            format!(
                r#"{{"op":"skillCast","casterId":{id},"targetId":1,"skillId":3,"hitTime":1500}}"#
            ),
            format!(r#"{{"op":"skillLaunch","casterId":{id},"targetId":1,"skillId":3}}"#),
            r#"{"op":"sysMsg","msgId":95,"params":[]}"#.to_owned(),
            format!(r#"{{"op":"die","id":{id}}}"#),
            format!(r#"{{"op":"remove","id":{id}}}"#),
        ] {
            chega_escondida(&mut n, m, agora);
        }
    }
    let momentaneo = n.efeitos.iter().any(|e| {
        !matches!(
            e,
            efeitos::Evento::Cancelar { .. }
                | efeitos::Evento::Morte { .. }
                | efeitos::Evento::Saiu { .. }
                | efeitos::Evento::Estado { .. }
                | efeitos::Evento::Cubicos { .. }
        )
    });
    assert!(!momentaneo, "sobrou efeito momentâneo");
    assert!(n.efeitos.len() <= 1024, "{} efeitos", n.efeitos.len());
    let golpes = n
        .povo
        .tarefas()
        .filter(|t| {
            matches!(
                t,
                crate::povo::Tarefa::Golpear { .. } | crate::povo::Tarefa::Conjurar(..)
            )
        })
        .count();
    assert_eq!(golpes, 0, "golpes na fila");
    assert!(n.golpes.is_empty(), "{} recuos a caminho", n.golpes.len());
    assert!(
        !n.sons.comandos().any(|c| matches!(
            c,
            contratos::som::Comando::Tocar { .. } | contratos::som::Comando::Voz { .. }
        )),
        "som na fila"
    );
}

#[test]
fn item_largado_brilha_ao_bater_no_chao() {
    let mut n = conectado();
    n.sons.quedas = som::objetos::Quedas::carregar(
        br#"{"sounds":[],"items":{"57":{"m":[0],"at":5},"10":{"m":[0],"at":1}}}"#,
    )
    .unwrap();
    texto(
        &mut n,
        r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":46588,"y":60503,"z":-3540}}"#,
    );
    for (id, item, largado) in [(50, 57, true), (51, 10, true), (52, 10, false)] {
        texto(
            &mut n,
            &format!(
                r#"{{"op":"addDrop","id":{id},"itemId":{item},"count":1,"x":46610,"y":60503,"z":-3540,"thrown":{largado}}}"#
            ),
        );
    }
    let tocar = |n: &mut Nucleo<Memoria>, agora| {
        let mut v = Vec::new();
        n.quedas_no_chao(agora, |c, _| v.push(c.to_owned()));
        v
    };
    assert_eq!(tocar(&mut n, 1.0), ["e_u056_a"], "dinheiro brilha na hora");
    assert_eq!(tocar(&mut n, 9.0), ["e_u056_b"], "o que voa, ao cair");
    assert!(tocar(&mut n, 99.0).is_empty());
}

#[test]
fn ceu_vermelho_tem_fim_e_o_dos_sete_selos_so_no_modo_do_servidor() {
    let mut n = conectado();
    texto(&mut n, r#"{"op":"redSky","duration":10}"#);
    assert!(n.sol_vermelho(5.0) && !n.sol_vermelho(12.0));
    texto(&mut n, r#"{"op":"ssqSky","value":257}"#);
    assert_eq!(n.tipo_de_ceu(), 0);
    crate::opcoes::receber(&ParaMotor::Opcao {
        chave: "atmoMode".into(),
        valor: "server".into(),
    });
    assert_eq!(n.tipo_de_ceu(), 1);
}

#[test]
fn a_conjuracao_leva_o_numero_da_magia_ao_corpo() {
    let mut n = no_mundo(&Plano(-35.4));
    texto(
        &mut n,
        r#"{"op":"skillCast","casterId":1,"targetId":1,"skillId":4001,"level":1,"hitTime":2000}"#,
    );
    let skills: Vec<u32> = n
        .povo
        .tarefas()
        .filter_map(|t| match t {
            Tarefa::Conjurar(_, m) => Some(m.skill),
            _ => None,
        })
        .collect();
    assert_eq!(skills, [4001]);
}

#[test]
fn o_tiro_do_cubico_nao_mexe_no_dono() {
    let mut n = no_mundo(&Plano(-35.4));
    n.sons.magias = som::magias::Magias::carregar(
        br#"{"shots":{}}"#,
        br#"{"4049":{"style":0,"levels":[1]},"1177":{"style":1,"levels":[1]}}"#,
    )
    .unwrap();
    let conjura = |n: &mut Nucleo<Memoria>, skill: i32| {
        texto(
            n,
            &format!(
                r#"{{"op":"skillCast","casterId":1,"targetId":1,"skillId":{skill},"level":1,"hitTime":2000}}"#
            ),
        );
        let gestos = n
            .povo
            .tarefas()
            .filter(|t| matches!(t, Tarefa::Conjurar(..)))
            .count();
        (gestos, n.jogo.corpo(1).unwrap().gesto)
    };
    let parado = n.jogo.corpo(1).unwrap().gesto;
    assert_eq!(conjura(&mut n, 4049), (0, parado));
    assert_eq!(
        conjura(&mut n, 1177),
        (1, contratos::cena::Gesto::Conjurando)
    );
}

/// Soulshot, poção, erva e cúbico não têm gesto, mas têm brilho e som.
#[test]
fn a_magia_sem_gesto_ainda_brilha_e_soa() {
    let mut n = no_mundo(&Plano(-35.4));
    n.sons.magias = som::magias::Magias::carregar(
        br#"{"shots":{"2039":{"kind":"soulshot","grade":0}}}"#,
        br#"{"4049":{"style":0,"levels":[1]},"2039":{"style":0,"levels":[1]}}"#,
    )
    .unwrap();
    for skill in [4049, 2039] {
        n.efeitos.clear();
        texto(
            &mut n,
            &format!(
                r#"{{"op":"skillCast","casterId":1,"targetId":1,"skillId":{skill},"level":1,"hitTime":2000}}"#
            ),
        );
        assert!(
            matches!(n.efeitos[..], [efeitos::Evento::Conjurar { id, .. }] if id == skill),
            "{skill}: {:?}",
            n.efeitos
        );
    }
}

#[test]
fn quem_morre_ou_some_antes_do_contato_nao_faz_a_vitima_recuar() {
    for (fim, quando, esperado) in [
        (r#"{"op":"die","id":2}"#, 1.2, 0),
        (r#"{"op":"remove","id":2}"#, 1.2, 0),
        // Depois do contato, mesmo antes do próximo quadro, o recuo sai.
        (r#"{"op":"die","id":2}"#, 1.55, 1),
    ] {
        let mut n = conectado();
        texto(
            &mut n,
            r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":46588,"y":60503,"z":-3540}}"#,
        );
        texto(
            &mut n,
            r#"{"op":"addNpc","id":2,"npcId":20003,"x":46600,"y":60503,"z":-3540}"#,
        );
        texto(
            &mut n,
            r#"{"op":"attack","id":2,"targetId":1,"damage":5,"hitDelay":500}"#,
        );
        n.conexao
            .as_mut()
            .unwrap()
            .transporte
            .chega(EventoTransporte::Texto(fim.to_owned()));
        n.rede(quando, true);
        n.passo(0.016, 1.6, &SemCena);
        let recuos = n
            .povo
            .tarefas()
            .filter(|t| matches!(t, Tarefa::Reagir(1, _)))
            .count();
        // O corpo do atacante removido não existe mais para apontar o recuo.
        assert_eq!(recuos, esperado, "{fim} em {quando}");
    }
}
