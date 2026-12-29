use super::*;
use crate::povo::{Chave, Visual};
use crate::ser::{SerPronto, Tipo};
use arquivos::Formato;
use arquivos::leitores::cena::Instancia;
use arquivos::mapa::tipos::{Lote, Objetos, ParteMapa};
use contratos::modelo::{Alfa, Animacao, Canal, Material, Modelo, Primitiva, Valores};
use glam::{Quat, Vec3};

fn objetos() -> ParteMapa {
    let textura = Arc::new(Textura {
        nome: "t".into(),
        formato: Formato::Bc7,
        srgb: true,
        largura: 4,
        altura: 4,
        niveis: vec![vec![7u8; 16].into()],
    });
    let modelo = Modelo {
        materiais: vec![Material {
            nome: "m".into(),
            textura: Some("t".into()),
            alfa: Alfa::Recortado(0.5),
            dois_lados: true,
            cor: [1.0; 4],
            extras: json!({"lightmapSheet": 2}),
        }],
        primitivas: vec![Primitiva {
            posicoes: vec![[1.0, 2.0, 3.0]],
            indices: vec![0, 0, 0],
            material: Some(0),
            ..Primitiva::default()
        }],
        animacoes: vec![Animacao {
            nome: "a".into(),
            duracao: 1.0,
            canais: vec![Canal {
                no: 0,
                tempos: vec![0.0],
                valores: Valores::Giro(vec![Quat::IDENTITY]),
            }],
        }],
        ..Modelo::default()
    };
    ParteMapa::Objetos {
        perto: true,
        objetos: Objetos {
            lotes: vec![Lote {
                nome: "l".into(),
                modelo: Arc::new(modelo),
                instancias: vec![Instancia {
                    posicao: Vec3::new(1.0, 2.0, 3.0),
                    giro: Quat::IDENTITY,
                    escala: Vec3::ONE,
                    l2: [100.0, -300.0, 200.0],
                }],
            }],
            texturas: [("t".to_owned(), textura)].into(),
        },
    }
}

#[test]
fn vai_e_volta_e_a_textura_repetida_vai_uma_vez() {
    let (mut e, mut l) = (Escritor::default(), Leitor::default());
    let ParteMapa::Objetos { objetos: antes, .. } = objetos() else {
        panic!()
    };
    let mut blocos_da_textura = Vec::new();
    for _ in 0..2 {
        let (meta, blocos) = e.escrever(Entrega::Parte {
            id: 3,
            tile: "21_19".into(),
            parte: objetos(),
            progresso: 0.5,
        });
        blocos_da_textura.push(meta.matches("\"textura\":{").count());
        let Entrega::Parte { parte, .. } = l.ler(&meta, blocos).unwrap() else {
            panic!()
        };
        let ParteMapa::Objetos { objetos, perto } = parte else {
            panic!()
        };
        assert!(perto);
        assert_eq!(objetos.lotes[0].modelo, antes.lotes[0].modelo);
        assert_eq!(objetos.lotes[0].instancias, antes.lotes[0].instancias);
        assert_eq!(objetos.texturas["t"].niveis, antes.texturas["t"].niveis);
    }
    assert_eq!(blocos_da_textura, [1, 0]);
}

#[test]
fn lixo_da_erro() {
    let mut l = Leitor::default();
    assert!(l.ler("nada", Vec::new()).is_err());
    assert!(l.ler(r#"{"tipo":"parte","id":1}"#, Vec::new()).is_err());
}

/// Regressão: uma parte que já estava na fila chegava depois do cancelamento e guardava as
/// texturas de novo, sem `Fim` para limpar.
#[test]
fn parte_de_carga_cancelada_nao_fica_guardada() {
    let (mut e, mut l) = (Escritor::default(), Leitor::default());
    let (meta, blocos) = e.escrever(Entrega::Parte {
        id: 3,
        tile: "21_19".into(),
        parte: objetos(),
        progresso: 0.5,
    });
    l.esquecer(3);
    assert!(l.ler_vivas(&meta, blocos, |_| false).unwrap().is_none());
    assert_eq!(l.cargas_guardadas(), 0);
}

/// Regressão (dono, 25/12): o corpo da seleção levava as texturas e o mesmo personagem entrava no
/// mundo invisível, porque elas "já tinham ido".
#[test]
fn textura_da_selecao_nao_conta_como_enviada_ao_mundo() {
    use crate::povo::{Chave, Visual};
    let (mut e, mut l) = (Escritor::default(), Leitor::default());
    let ser = || SerPronto {
        tipo: Tipo::Npc(Default::default()),
        corpo: Arc::new(Modelo::default()),
        escala: Vec3::ONE,
        esconder: Vec::new(),
        pecas: Vec::new(),
        presos: Vec::new(),
        texturas: [(
            "t".to_owned(),
            Arc::new(Textura {
                nome: "t".into(),
                formato: Formato::Bc7,
                srgb: true,
                largura: 4,
                altura: 4,
                niveis: vec![vec![7u8; 16].into()],
            }),
        )]
        .into(),
        cavaleiro: None,
    };
    for chave in [
        Chave::Saguao(Default::default()),
        Chave::Jogador(Visual::default()),
        Chave::Saguao(Default::default()),
    ] {
        let (meta, blocos) = e.escrever(Entrega::Ser {
            chave,
            ser: Some(Box::new(ser())),
        });
        let Entrega::Ser { ser: Some(s), .. } = l.ler(&meta, blocos).unwrap() else {
            panic!()
        };
        assert_eq!(s.texturas.len(), 1, "{chave:?}");
    }
}

fn ser_de_um(corpo: &Arc<Modelo>) -> Entrega {
    Entrega::Ser {
        chave: Chave::Jogador(Visual::default()),
        ser: Some(Box::new(SerPronto {
            tipo: Tipo::Npc(Default::default()),
            corpo: corpo.clone(),
            escala: Vec3::ONE,
            esconder: Vec::new(),
            pecas: Vec::new(),
            presos: Vec::new(),
            texturas: Default::default(),
            cavaleiro: None,
        })),
    }
}

/// Um corpo de 1,2 MB.
fn corpo_grande() -> Arc<Modelo> {
    Arc::new(Modelo {
        primitivas: vec![Primitiva {
            posicoes: vec![[1.0, 2.0, 3.0]; 100_000],
            ..Primitiva::default()
        }],
        ..Modelo::default()
    })
}

#[test]
fn modelos_no_fio_tem_vida_limitada_nos_dois_lados() {
    let (mut e, mut l) = (Escritor::default(), Leitor::default());
    let primeiro = corpo_grande();
    let mut mandar = |m: &Arc<Modelo>| {
        let (meta, blocos) = e.escrever(ser_de_um(m));
        let Entrega::Ser { ser: Some(s), .. } = l.ler(&meta, blocos).unwrap() else {
            panic!("sem o ser");
        };
        (Arc::downgrade(&s.corpo), meta.contains("\"modelo\""))
    };
    let mut mandados = Vec::new();
    let mut lidos = Vec::new();
    lidos.push(mandar(&primeiro).0);
    assert!(!mandar(&primeiro).1, "o mesmo modelo vai uma vez");
    for _ in 0..100 {
        let m = corpo_grande();
        mandados.push(Arc::downgrade(&m));
        lidos.push(mandar(&m).0);
    }
    let vivos = |v: &[std::sync::Weak<Modelo>]| v.iter().filter(|w| w.strong_count() > 0).count();
    let mandados = vivos(&mandados);
    let lidos = vivos(&lidos);
    assert!(mandados <= 45, "quem manda segura {mandados}");
    assert!(lidos <= 45, "quem recebe segura {lidos}");
    // Saiu dos dois lados: vai inteiro de novo, sem "modelo já visto".
    assert!(mandar(&primeiro).1);
    assert!(!mandar(&primeiro).1);
}

/// Cem jogadores do mesmo corpo com roupas diferentes não mandam cem cópias dos mesmos clipes.
#[test]
fn os_clipes_vao_uma_vez_por_corpo() {
    let (mut e, mut l) = (Escritor::default(), Leitor::default());
    let clipes = Arc::new(Modelo::default());
    let mut lidos = Vec::new();
    for classe in [1, 2] {
        let chave = Chave::Jogador(Visual {
            classe,
            ..Visual::default()
        });
        let (meta, blocos) = e.escrever(Entrega::Clipes {
            chave,
            modelo: clipes.clone(),
        });
        let Entrega::Clipes { modelo, chave: c } = l.ler(&meta, blocos).unwrap() else {
            panic!()
        };
        assert_eq!(c, chave);
        lidos.push(modelo);
    }
    assert!(Arc::ptr_eq(&lidos[0], &lidos[1]));
}

#[test]
fn o_gesto_de_cada_magia_do_monstro_atravessa_o_fio() {
    let (mut e, mut l) = (Escritor::default(), Leitor::default());
    let Entrega::Ser {
        ser: Some(mut s), ..
    } = ser_de_um(&Arc::new(Modelo::default()))
    else {
        panic!()
    };
    let Tipo::Npc(npc) = &mut s.tipo else {
        panic!()
    };
    npc.magias = [(4001, "spatk01".to_owned())].into();
    let (meta, blocos) = e.escrever(Entrega::Ser {
        chave: Chave::Npc(1),
        ser: Some(s),
    });
    let Entrega::Ser { ser: Some(s), .. } = l.ler(&meta, blocos).unwrap() else {
        panic!()
    };
    let criaturas::Especie::Npc(m) = s.aparencia().especie else {
        panic!()
    };
    assert_eq!(m.magias[&4001], "spatk01");
}
