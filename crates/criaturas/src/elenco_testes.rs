#![allow(clippy::unwrap_used)]
use super::*;
use crate::entrada::{Especie, Movimentos};
use crate::preparado::testes::modelo_de_teste;
use contratos::cena::{Estado, Pose};
use placa::Camera;
use std::sync::Arc;

fn aparencia(corpo: &Arc<contratos::modelo::Modelo>) -> Aparencia {
    Aparencia {
        especie: Especie::Npc(Movimentos {
            parado: Some("idle".into()),
            ..Movimentos::default()
        }),
        corpo: corpo.clone(),
        escala: Vec3::ONE,
        esconder: Vec::new(),
        pecas: Vec::new(),
        presos: Vec::new(),
        clipes: None,
    }
}

fn ser(id: i32, pes: Vec3) -> Ser {
    Ser {
        id,
        pes,
        escondido: false,
        ..fora_de_cena()
    }
}

fn camera() -> Camera {
    Camera::olhando(Vec3::new(0.0, 2.0, 8.0), Vec3::Y, 1.0, 2.0, 0.1, 0.0)
}

fn quadro(e: &mut Elenco, seres: &[Ser]) {
    let c = camera();
    e.atualizar(seres, c.vista_projecao, c.olho, 1.0 / 60.0);
}

#[test]
fn um_lote_para_todos_e_nada_para_quem_nao_aparece() {
    let corpo = Arc::new(modelo_de_teste());
    let mut e = Elenco::default();
    for id in 1..=4 {
        e.definir_aparencia(id, aparencia(&corpo));
    }
    let mut seres: Vec<Ser> = (1..=4).map(|i| ser(i, Vec3::X * i as f32)).collect();
    seres[2].pes = Vec3::new(0.0, 0.0, 200.0); // atrás da câmera
    seres[3].escondido = true;
    quadro(&mut e, &seres);
    let c = e.contadores;
    assert_eq!((c.visiveis, c.poses, c.instancias, c.ossos), (2, 2, 2, 4));
    let mut lotes = Vec::new();
    e.lotes_do_quadro(&mut lotes);
    assert_eq!(lotes.len(), 1);
    assert_eq!(e.instancias[0].len(), 2);
    assert_ne!(e.instancias[0][0].1.ossos, e.instancias[0][1].1.ossos);
}

#[test]
fn longe_parado_amostra_menos() {
    let corpo = Arc::new(modelo_de_teste());
    let mut e = Elenco::default();
    e.definir_aparencia(1, aparencia(&corpo));
    let s = [ser(1, Vec3::new(0.0, 0.0, -150.0))];
    let c = Camera::olhando(Vec3::new(0.0, 2.0, 8.0), Vec3::Y, 1.0, 2.0, 0.1, 0.0);
    let mut poses = 0;
    for _ in 0..120 {
        e.atualizar(&s, c.vista_projecao, c.olho, 1.0 / 60.0);
        poses += e.contadores.poses;
    }
    assert!((3..=6).contains(&poses), "{poses}");
}

#[test]
fn nomes_capsula_sombra_e_ossos_reaproveitados() {
    let corpo = Arc::new(modelo_de_teste());
    let mut e = Elenco::default();
    e.definir_aparencia(1, aparencia(&corpo));
    e.definir_rotulo(
        1,
        Rotulo {
            nome: "Gremlin".into(),
            altura_de_colisao: Some(23.0),
            raio_de_colisao: Some(10.0),
            ..Rotulo::default()
        },
    );
    let mut s = ser(1, Vec3::ZERO);
    quadro(&mut e, &[s]);
    assert_eq!(e.nomes.len(), 1);
    assert!((e.altura_da_cabeca(1).map_or(0.0, |p| p.y) - 0.46).abs() < 1e-6);
    let c = e.capsulas().next().map(|c| (c.raio, c.meia_altura));
    assert!(c.is_some_and(|(r, m)| (r - 0.1).abs() < 1e-6 && (m - 0.23).abs() < 1e-6));
    assert!((e.sombras[0].tamanho - 0.3).abs() < 1e-6);
    s.gesto = Gesto::Morto;
    quadro(&mut e, &[s]);
    assert!(e.sombras.is_empty());
    let antes = e.ossos.len();
    e.esquecer(1);
    e.definir_aparencia(2, aparencia(&corpo));
    assert_eq!(e.ossos.len(), antes);
    assert!(e.altura_da_cabeca(1).is_none());
}

#[test]
fn celular_desenha_so_os_mais_perto() {
    let corpo = Arc::new(modelo_de_teste());
    let mut e = Elenco {
        regras: Regras {
            limite_de_seres: Some((90.0, 2)),
            ..Regras::CELULAR
        },
        ..Elenco::default()
    };
    let seres: Vec<Ser> = (1..=5)
        .map(|i| ser(i, Vec3::new(0.0, 0.0, -(i as f32))))
        .collect();
    for s in &seres {
        e.definir_aparencia(s.id, aparencia(&corpo));
    }
    quadro(&mut e, &seres);
    assert_eq!(e.contadores.visiveis, 2);
}

/// Corpo de teste com um emote e um clipe que mexe o osso.
fn com_emote() -> Arc<contratos::modelo::Modelo> {
    let mut m = modelo_de_teste();
    let mut dance = m.animacoes[0].clone();
    dance.nome = "social".into();
    m.animacoes.push(dance);
    Arc::new(m)
}

fn estado(anormal: u32, pose: contratos::cena::Pose) -> Estado {
    Estado {
        anormal: contratos::cena::Anormal(anormal),
        pose,
        ..Estado::default()
    }
}

#[test]
fn o_estado_do_contrato_congela_esconde_o_nome_e_toca_o_emote() {
    use contratos::cena::{Anormal, Pose};
    let corpo = com_emote();
    let mut a = aparencia(&corpo);
    if let Especie::Npc(m) = &mut a.especie {
        m.gestos[1] = Some("social".into());
    }
    let mut e = Elenco::default();
    e.definir_aparencia(1, a);
    e.definir_rotulo(
        1,
        Rotulo {
            nome: "Gremlin".into(),
            ..Rotulo::default()
        },
    );
    let s = [ser(1, Vec3::ZERO)];
    let altura = |e: &Elenco| e.ossos.iter().map(|o| o[1][3]).sum::<f32>();
    for _ in 0..10 {
        quadro(&mut e, &s);
    }
    e.definir_estado(1, estado(Anormal::PARALISADO, Pose::Normal));
    quadro(&mut e, &s);
    let parado = altura(&e);
    for _ in 0..20 {
        quadro(&mut e, &s);
    }
    assert_eq!(altura(&e), parado, "paralisado não mexe");

    e.definir_estado(1, estado(0, Pose::Social(2, 0.0)));
    quadro(&mut e, &s);
    assert_eq!(e.animacao(1), Some("social"));
    assert_eq!(e.nomes.len(), 1);

    e.definir_estado(
        1,
        Estado {
            nome_escondido: true,
            ..Estado::default()
        },
    );
    quadro(&mut e, &s);
    assert!(e.nomes.is_empty());
}

#[test]
fn esquecer_e_trocar_de_mapa_solta_os_modelos() {
    let corpo = Arc::new(modelo_de_teste());
    let mut e = Elenco::default();
    e.definir_aparencia(1, aparencia(&corpo));
    quadro(&mut e, &[ser(1, Vec3::ZERO)]);
    e.varrer(0.0);
    assert!(e.acervo.soltos.malhas.is_empty(), "em uso fica");
    assert_eq!(Arc::strong_count(&corpo), 3);
    e.esquecer(1);
    e.varrer(0.0);
    assert_eq!(e.acervo.soltos.malhas.len(), 1);
    assert_eq!(Arc::strong_count(&corpo), 1);
}

#[test]
#[ignore = "precisa de placa de vídeo"]
fn a_placa_devolve_as_texturas_ao_trocar_de_mapa() {
    use placa::{Opcoes, Parte, Placa};
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })).unwrap();
    let mut c = crate::Criaturas::novo(&placa);
    let mut corpo = modelo_de_teste();
    corpo.materiais = vec![contratos::modelo::Material {
        nome: "m".into(),
        textura: Some("pele".into()),
        alfa: contratos::modelo::Alfa::Opaco,
        dois_lados: true,
        cor: [1.0; 4],
        extras: serde_json::Value::Null,
    }];
    corpo.primitivas[0].material = Some(0);
    c.registrar_textura(
        "pele",
        crate::Imagem {
            formato: crate::FormatoDeImagem::Rgba8,
            srgb: true,
            largura: 4,
            altura: 4,
            niveis: vec![vec![255; 64]],
        },
    );
    c.definir_aparencia(1, aparencia(&Arc::new(corpo)));
    let cam = camera();
    c.atualizar(&[ser(1, Vec3::ZERO)], &cam, 0.1);
    c.preparar(&placa, &cam);
    assert!(c.bytes_de_textura() > 0 && c.tem_textura("pele"));
    c.esquecer(1);
    c.trocar_de_mapa();
    c.atualizar(&[], &cam, 0.1);
    c.preparar(&placa, &cam);
    assert_eq!(c.bytes_de_textura(), 0);
    assert!(!c.tem_textura("pele"));
    assert_eq!(placa.erro(), None);
}

#[test]
#[ignore = "precisa de placa de vídeo"]
fn a_placa_aceita_montaria_pesca_item_porta_icones_e_invisivel() {
    use contratos::cena::{Anormal, Pose};
    use placa::{Opcoes, Parte, Placa, Quadro};
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })).unwrap();
    let mut c = crate::Criaturas::novo(&placa);
    c.definir_fonte(Box::new(crate::texto::testes::Blocos));
    let cor = |nome: &str| {
        c.registrar_textura(
            nome,
            crate::Imagem {
                formato: crate::FormatoDeImagem::Rgba8,
                srgb: true,
                largura: 16,
                altura: 12,
                niveis: vec![vec![255; 16 * 12 * 4]],
            },
        );
    };
    ["pledge", "cla"].into_iter().for_each(cor);
    c.definir_icones_de_relacao("pledge", vec!["war_single".into()]);
    let corpo = Arc::new(modelo_de_teste());
    c.definir_aparencia(1, aparencia(&corpo));
    c.definir_rotulo(
        1,
        Rotulo {
            nome: "Guerreiro".into(),
            icones: vec!["war_single"],
            brasao: Some("cla".into()),
            ..Rotulo::default()
        },
    );
    c.definir_montaria(1, Some((aparencia(&corpo), "idle".into())));
    c.definir_cubicos(1, &[1, 2]);
    c.definir_item(
        7,
        crate::ItemNoChao {
            modelo: None,
            item_id: 57,
            repouso_uu: 3.0,
            animacao: 1,
            tipo: 0,
            nome: "Adena".into(),
        },
        Vec3::X,
    );
    c.definir_objeto(8, std::slice::from_ref(&corpo));
    c.vida_do_objeto(8, Some((5, 10)));
    c.definir_nomes_visiveis(NomesVisiveis {
        itens: true,
        ..NomesVisiveis::default()
    });
    let cam = camera();
    let mut quadro = Quadro::novo(&placa);
    let s = [ser(1, Vec3::ZERO)];
    for n in 0..4 {
        c.atualizar(&s, &cam, 0.1);
        if n == 1 {
            c.definir_estado(
                1,
                estado(Anormal::INVISIVEL, Pose::Pescando(Vec3::new(1.0, 0.0, 1.0))),
            );
        }
        c.mover_item(7, Vec3::X, n < 2);
        quadro
            .fotografar(&placa, 320, 200, &cam, &mut [&mut c as &mut dyn Parte])
            .unwrap();
        assert_eq!(placa.erro(), None);
    }
    assert_eq!(c.cubicos().count(), 2);
    assert_eq!(c.contadores().visiveis, 1);
    assert!(c.ponto(1, Ancora::Cabeca).is_some());
    c.definir_montaria(1, None);
    c.esquecer(1);
    c.remover_objeto(7);
    c.remover_objeto(8);
    c.trocar_de_mapa();
    c.atualizar(&[], &cam, 0.1);
    c.preparar(&placa, &cam);
    assert_eq!(placa.erro(), None);
}

#[test]
fn o_nivel_do_aparelho_muda_quantos_se_desenham() {
    let corpo = Arc::new(modelo_de_teste());
    let desenhados = |regras: Regras| {
        let mut e = Elenco {
            regras,
            orcamento_de_preparo: usize::MAX,
            ..Elenco::default()
        };
        let seres: Vec<Ser> = (1..=120)
            .map(|i| {
                e.definir_aparencia(i, aparencia(&corpo));
                ser(i, Vec3::new(0.0, 0.0, -0.1 * i as f32))
            })
            .collect();
        quadro(&mut e, &seres);
        e.contadores.visiveis
    };
    assert_eq!(desenhados(Regras::CELULAR), 70);
    assert_eq!(desenhados(Regras::celular(80)), 80);
    assert_eq!(desenhados(Regras::celular(100)), 100);
    assert_eq!(desenhados(Regras::DESKTOP), 120);
}

/// Sem passar pela placa (tela que não ficou pronta), a pose ainda está para subir.
#[test]
fn ossos_continuam_sujos_ate_subirem() {
    let corpo = Arc::new(modelo_de_teste());
    let mut e = Elenco::default();
    e.definir_aparencia(1, aparencia(&corpo));
    let s = [ser(1, Vec3::ZERO)];
    quadro(&mut e, &s);
    let trecho = e.sujos[0];
    e.atualizar(&s, camera().vista_projecao, camera().olho, 0.0);
    assert!(e.sujos.contains(&trecho), "{:?}", e.sujos);
}

#[test]
fn so_quem_esta_sob_o_mouse_acende_e_apaga_na_hora() {
    let corpo = Arc::new(modelo_de_teste());
    let mut e = Elenco::default();
    for id in 1..=2 {
        e.definir_aparencia(id, aparencia(&corpo));
    }
    let seres = [ser(1, Vec3::X), ser(2, Vec3::NEG_X)];
    let acesos = |e: &Elenco| {
        e.instancias
            .iter()
            .flatten()
            .filter(|(_, i)| i.destaque == 1)
            .count()
    };
    e.destaque = Some(2);
    quadro(&mut e, &seres);
    assert_eq!(acesos(&e), 1);
    e.destaque = None;
    quadro(&mut e, &seres);
    assert_eq!(acesos(&e), 0);
}

/// O servidor solta a magia no `hitTime`; quem fica parado ainda termina o movimento.
#[test]
fn o_gesto_da_magia_vai_ate_o_fim_se_ninguem_andar() {
    use crate::anim::conjuracao::{FasePlanejada, Horario};
    let com_gesto = |gesto| Ser {
        gesto,
        ..ser(1, Vec3::ZERO)
    };
    let conjurando = || {
        let mut v = super::vivo::Vivo::novo(com_gesto(Gesto::Conjurando));
        v.horario = Some(Horario {
            fases: vec![FasePlanejada {
                clipe: "x".into(),
                quadros: 30,
                taxa: 30.0,
                em_laco: false,
                fim_s: 1.0,
            }],
            ritmo: 1.0,
            transicao: 0.0,
        });
        let agora = Ser {
            tempo_gesto: 0.6,
            ..com_gesto(Gesto::Conjurando)
        };
        v.receber(&agora, 0.1);
        v
    };
    let mut v = conjurando();
    v.receber(&com_gesto(Gesto::ParadoEmCombate), 0.1);
    assert!(v.cauda.is_some_and(|t| (t - 0.7).abs() < 1e-5));
    v.receber(&com_gesto(Gesto::ParadoEmCombate), 0.4);
    assert_eq!(v.cauda, None);
    let mut v = conjurando();
    v.receber(&com_gesto(Gesto::Correndo), 0.1);
    assert!(v.cauda.is_none() && v.horario.is_none());
}

/// Guarda e gestos chegam depois do corpo: vestir de novo não troca o modelo nem para a animação.
#[test]
fn os_clipes_que_faltavam_chegam_depois() {
    let corpo = Arc::new(modelo_de_teste());
    let mut a = aparencia(&corpo);
    if let Especie::Npc(m) = &mut a.especie {
        m.guarda = Some("atkwait".into());
    }
    let mut e = Elenco::default();
    e.definir_aparencia(1, a.clone());
    let s = [Ser {
        gesto: Gesto::ParadoEmCombate,
        ..ser(1, Vec3::ZERO)
    }];
    quadro(&mut e, &s);
    assert_eq!(e.animacao(1), Some("idle"));
    let mut extras = modelo_de_teste();
    extras.animacoes.truncate(1);
    extras.animacoes[0].nome = "atkwait".into();
    a.clipes = Some(Arc::new(extras));
    e.definir_aparencia(1, a);
    quadro(&mut e, &s);
    quadro(&mut e, &s);
    assert_eq!(e.animacao(1), Some("atkwait"));
}

#[test]
fn quem_revive_levanta_do_chao_uma_vez() {
    let mut m = modelo_de_teste();
    let mut levanta = m.animacoes[0].clone();
    levanta.nome = "rebirth".into();
    m.animacoes.push(levanta);
    let corpo = Arc::new(m);
    let mut a = aparencia(&corpo);
    a.especie = Especie::Jogador {
        id_modelo: "human_fighter_m".into(),
        postura: "hand".into(),
        sociais: Default::default(),
    };
    let mut e = Elenco::default();
    e.definir_aparencia(1, a);
    let com = |gesto| {
        [Ser {
            gesto,
            tipo: Tipo::Jogador,
            ..ser(1, Vec3::ZERO)
        }]
    };
    quadro(&mut e, &com(Gesto::Morto));
    quadro(&mut e, &com(Gesto::Parado));
    assert_eq!(e.animacao(1), Some("rebirth"));
    for _ in 0..600 {
        quadro(&mut e, &com(Gesto::Parado));
    }
    assert_eq!(e.animacao(1), Some("idle"));
}

/// Fake Death: deita com o clipe de morte, segura no fim e levanta como quem revive.
#[test]
fn quem_finge_de_morto_deita_segura_e_levanta() {
    let mut m = modelo_de_teste();
    for nome in ["die", "rebirth"] {
        let mut c = m.animacoes[0].clone();
        c.nome = nome.into();
        m.animacoes.push(c);
    }
    let corpo = Arc::new(m);
    let mut a = aparencia(&corpo);
    a.especie = Especie::Jogador {
        id_modelo: "human_fighter_m".into(),
        postura: "hand".into(),
        sociais: Default::default(),
    };
    let duracao = corpo.animacoes[0].duracao;
    let fingindo = Estado {
        pose: Pose::FingindoMorte,
        ..Estado::default()
    };
    let com = |gesto| {
        [Ser {
            gesto,
            tipo: Tipo::Jogador,
            ..ser(1, Vec3::ZERO)
        }]
    };
    let mut e = Elenco::default();
    e.definir_aparencia(1, a.clone());
    quadro(&mut e, &com(Gesto::Parado));
    // Com a altura do servidor o nome segue a pose.
    e.seres.get_mut(&1).unwrap().rotulo.altura_de_colisao = Some(23.0);
    let em_pe = e.seres[&1].ancora();
    e.definir_estado(1, fingindo);
    for gesto in [Gesto::Parado, Gesto::ParadoEmCombate] {
        for _ in 0..600 {
            quadro(&mut e, &com(gesto));
        }
        assert_eq!(e.animacao(1), Some("die"));
        assert!((e.seres[&1].animador.tempo() - duracao).abs() < 1e-5);
        assert!(e.seres[&1].ancora() < em_pe);
    }
    e.definir_estado(1, Estado::default());
    quadro(&mut e, &com(Gesto::Parado));
    assert_eq!(e.animacao(1), Some("rebirth"));
    for _ in 0..600 {
        quadro(&mut e, &com(Gesto::Parado));
    }
    assert_eq!(e.animacao(1), Some("idle"));

    // Já fingia quando apareceu: está no chão, sem cair de novo.
    e.definir_aparencia(2, a);
    e.definir_estado(2, fingindo);
    let dois = [Ser {
        id: 2,
        ..com(Gesto::Parado)[0]
    }];
    quadro(&mut e, &dois);
    assert_eq!(e.animacao(2), Some("die"));
    assert!((e.seres[&2].animador.tempo() - duracao).abs() < 1e-5);

    // Morre de verdade no chão: continua deitado, sem levantar para cair outra vez.
    e.definir_estado(2, Estado::default());
    let morto = [Ser {
        gesto: Gesto::Morto,
        ..dois[0]
    }];
    quadro(&mut e, &morto);
    assert_eq!(e.animacao(2), Some("die"));
    assert!((e.seres[&2].animador.tempo() - duracao).abs() < 1e-5);
}

/// Monstro que conjura mexe o corpo desde o começo; só em magia longa demais fica em guarda antes,
/// e o gesto acaba sempre no `hitTime`.
#[test]
fn o_monstro_que_conjura_se_mexe_desde_o_comeco() {
    use crate::entrada::Movimentos;
    let mut m = modelo_de_teste();
    for (nome, duracao) in [("atk", 1.8), ("atkwait", 1.0)] {
        let mut a = m.animacoes[0].clone();
        a.nome = nome.into();
        a.duracao = duracao;
        m.animacoes.push(a);
    }
    let corpo = Arc::new(m);
    let mut a = aparencia(&corpo);
    a.especie = Especie::Npc(Movimentos {
        parado: Some("idle".into()),
        atacar: Some("atk".into()),
        guarda: Some("atkwait".into()),
        ..Movimentos::default()
    });
    // (hitTime em s, instante, clipe esperado)
    for (hit, t, esperado) in [
        (4.0, 0.1, "atk"),
        (4.0, 3.9, "atk"),
        (5.0, 0.2, "atkwait"),
        (5.0, 0.7, "atk"),
        (5.0, 4.9, "atk"),
        (1.0, 0.1, "atk"),
    ] {
        let mut e = Elenco::default();
        e.definir_aparencia(1, a.clone());
        let com = |tempo_gesto| {
            [Ser {
                gesto: Gesto::Conjurando,
                tempo_gesto,
                ..ser(1, Vec3::ZERO)
            }]
        };
        quadro(&mut e, &[ser(1, Vec3::ZERO)]);
        e.conjurar(
            1,
            &Conjuracao {
                hit_time_ms: (hit * 1000.0) as u32,
                taxa: 1.0,
                ..Conjuracao::default()
            },
        );
        quadro(&mut e, &com(0.0));
        quadro(&mut e, &com(t));
        assert_eq!(e.animacao(1), Some(esperado), "magia de {hit} s aos {t} s");
    }
}

/// `Dist=1000` do original: medido do personagem; o alvo e quem está sob o mouse, sempre.
#[test]
fn nomes_so_ate_dez_metros_do_personagem() {
    for regras in [Regras::DESKTOP, Regras::CELULAR] {
        let mut e = Elenco {
            regras,
            alvo: Some(4),
            destaque: Some(5),
            ..Elenco::default()
        };
        for id in 1..=5 {
            e.definir_rotulo(
                id,
                Rotulo {
                    nome: "Gremlin".into(),
                    ..Rotulo::default()
                },
            );
        }
        let a = |id, x: f32| ser(id, Vec3::new(x, 0.0, 0.0));
        let eu = Ser {
            tipo: Tipo::Eu,
            ..a(1, 0.0)
        };
        quadro(
            &mut e,
            &[eu, a(2, 9.9), a(3, 10.1), a(4, 30.0), a(5, -30.0)],
        );
        let mut com_nome: Vec<_> = e.nomes.iter().map(|n| n.de).collect();
        com_nome.sort_unstable_by_key(|d| match d {
            DonoDoNome::Ser(id) => *id,
            DonoDoNome::Item(_) => 0,
        });
        assert_eq!(com_nome, [1, 2, 4, 5].map(DonoDoNome::Ser));
        // O meu por último na tela, o do alvo logo antes.
        let prioridade = |id| {
            e.nomes
                .iter()
                .find(|n| n.de == DonoDoNome::Ser(id))
                .map(|n| n.prioridade)
        };
        assert!(prioridade(1) > prioridade(4) && prioridade(4) > prioridade(2));
        assert_eq!(prioridade(2), prioridade(5));
    }
}

/// `mobskillanimgrp.dat`: cada magia do monstro tem o seu gesto, ainda que o clipe chegue depois;
/// sem linha (ou sem o clipe) fica o golpe comum.
#[test]
fn o_monstro_faz_o_gesto_proprio_da_magia() {
    use crate::entrada::Movimentos;
    let mut m = modelo_de_teste();
    let mut golpe = m.animacoes[0].clone();
    golpe.nome = "atk".into();
    m.animacoes.push(golpe);
    let corpo = Arc::new(m);
    let mut a = aparencia(&corpo);
    a.especie = Especie::Npc(Movimentos {
        parado: Some("idle".into()),
        atacar: Some("atk".into()),
        magias: [(4001, "spatk01".into()), (4002, "sumiu".into())].into(),
        ..Movimentos::default()
    });
    let mut extras = modelo_de_teste();
    extras.animacoes.truncate(1);
    extras.animacoes[0].nome = "spatk01".into();
    a.clipes = Some(Arc::new(extras));
    for (skill, esperado) in [(4001, "spatk01"), (4002, "atk"), (7, "atk")] {
        let mut e = Elenco::default();
        e.definir_aparencia(1, a.clone());
        quadro(&mut e, &[ser(1, Vec3::ZERO)]);
        e.conjurar(
            1,
            &Conjuracao {
                skill,
                hit_time_ms: 1000,
                taxa: 1.0,
                ..Conjuracao::default()
            },
        );
        let s = [Ser {
            gesto: Gesto::Conjurando,
            tempo_gesto: 0.3,
            ..ser(1, Vec3::ZERO)
        }];
        quadro(&mut e, &s);
        assert_eq!(e.animacao(1), Some(esperado), "magia {skill}");
    }
}

/// Heroic Valor (`Z`): `pawnanim.json` marca o `social_atk` como não exportado; o clipe vem no
/// pacote de clipes do jogador.
#[test]
fn o_gesto_do_heroic_valor_vem_nos_clipes_do_jogador() {
    use crate::tabelas::peao::TabelaDoPeao;
    let corpo = Arc::new(modelo_de_teste());
    let mut a = aparencia(&corpo);
    a.especie = Especie::Jogador {
        id_modelo: "human_fighter_m".into(),
        postura: "hand".into(),
        sociais: Default::default(),
    };
    let mut extras = modelo_de_teste();
    extras.animacoes.truncate(1);
    extras.animacoes[0].nome = "spAtk28".into();
    extras.animacoes[0].duracao = 2.0;
    let com = |tempo_gesto| {
        [Ser {
            gesto: Gesto::Conjurando,
            tempo_gesto,
            tipo: Tipo::Jogador,
            ..ser(1, Vec3::ZERO)
        }]
    };
    for (clipes, esperado) in [(Some(Arc::new(extras)), "spAtk28"), (None, "idle")] {
        a.clipes = clipes;
        let mut e = Elenco {
            tabela: Some(TabelaDoPeao::de_json(br#"{"models":{}}"#).unwrap()),
            ..Elenco::default()
        };
        e.definir_aparencia(1, a.clone());
        quadro(&mut e, &[ser(1, Vec3::ZERO)]);
        e.conjurar(
            1,
            &Conjuracao {
                skill: 1374,
                animacao: "Z".into(),
                estilo: 1,
                hit_time_ms: 2500,
                taxa: 1.0,
            },
        );
        quadro(&mut e, &com(0.0));
        for t in [0.3, 2.2] {
            quadro(&mut e, &com(t));
            assert_eq!(e.animacao(1), Some(esperado), "aos {t} s");
        }
    }
}

#[test]
fn a_mancha_deita_no_chao_de_quem_esta_a_vista() {
    let corpo = Arc::new(modelo_de_teste());
    let mut e = Elenco::default();
    e.definir_aparencia(1, aparencia(&corpo));
    let s = ser(1, Vec3::ZERO);
    let encosta = |p: Vec3| Some(0.4 * p.x);
    quadro(&mut e, &[s]);
    e.deitar_manchas(0.1, encosta);
    quadro(&mut e, &[s]);
    let [x, z] = e.sombras[0].declive;
    assert!((x - 0.4).abs() < 1e-4 && z.abs() < 1e-4);
}
