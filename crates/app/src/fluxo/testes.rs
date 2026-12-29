use super::*;

const ELVEN: [f64; 2] = [46588.0, 60503.0];
const DION: [f64; 2] = [15670.0, 142983.0];

fn mapas() -> Vec<String> {
    ["21_19", "21_20", "22_19", "20_22", "20_21"]
        .map(String::from)
        .to_vec()
}

fn cargas(f: &mut Fluxo) -> Vec<(u32, String, Papel)> {
    f.ordens()
        .filter_map(|o| match o {
            Ordem::Carregar {
                id, tile, papel, ..
            } => Some((id, tile, papel)),
            _ => None,
        })
        .collect()
}

/// Termina todas as cargas pendentes, anel incluído.
fn completar(f: &mut Fluxo) {
    loop {
        let pedidos = cargas(f);
        if pedidos.is_empty() {
            return;
        }
        for (id, _, papel) in pedidos {
            if papel == Papel::Centro {
                f.info(id, false);
                let anel = cargas(f);
                f.terminou(id, true);
                for (id, ..) in anel {
                    f.terminou(id, true);
                }
            } else {
                f.terminou(id, true);
            }
        }
    }
}

fn no_mundo() -> Fluxo {
    let mut f = Fluxo::novo(false);
    f.disponiveis(mapas());
    f.entrar(ELVEN, 0.0);
    completar(&mut f);
    assert!(f.quadro_desenhado());
    f.ordens().for_each(drop);
    f
}

#[test]
fn cortina_so_sai_com_centro_anel_e_um_quadro() {
    let mut f = Fluxo::novo(false);
    f.entrar(ELVEN, 0.0);
    assert!(cargas(&mut f).is_empty(), "espera a lista de mapas");
    f.disponiveis(mapas());
    let [(centro, tile, Papel::Centro)] = &cargas(&mut f)[..] else {
        panic!("só o centro primeiro");
    };
    assert_eq!(tile, "21_19");
    f.info(*centro, false);
    let anel = cargas(&mut f);
    assert_eq!(anel.len(), 2);
    f.terminou(*centro, true);
    assert!(!f.quadro_desenhado(), "falta o anel");
    assert!(f.parte().is_some_and(|p| p < 1.0));
    for (id, ..) in anel {
        f.terminou(id, true);
    }
    assert!(f.quadro_desenhado());
    assert_eq!(f.parte(), None);
    assert!(
        !f.ordens().any(|o| o == Ordem::CenaPronta),
        "a entrada não avisa"
    );
}

#[test]
fn teleporte_para_outro_mapa_cancela_recarrega_e_avisa() {
    let mut f = no_mundo();
    f.teleporte(Some(ELVEN), DION, 10.0);
    let ordens: Vec<Ordem> = f.ordens().collect();
    assert!(ordens.contains(&Ordem::RemoverCentro("21_19".into())));
    assert!(f.carregando());
    let Some(Ordem::Carregar { id, tile, .. }) = ordens.last() else {
        panic!("{ordens:?}");
    };
    assert_eq!(tile, "20_22");
    f.info(*id, false);
    let depois: Vec<Ordem> = f.ordens().collect();
    assert!(depois.contains(&Ordem::RemoverAnel("21_20".into())));
    f.terminou(*id, true);
    for o in depois {
        if let Ordem::Carregar { id, .. } = o {
            f.terminou(id, true);
        }
    }
    assert!(f.quadro_desenhado());
    assert!(f.ordens().any(|o| o == Ordem::CenaPronta));
}

#[test]
fn teleporte_no_mesmo_mapa_nao_tem_cortina() {
    let mut f = no_mundo();
    f.teleporte(Some(ELVEN), [47000.0, 61000.0], 10.0);
    assert!(!f.carregando());
    f.quadro_desenhado();
    assert!(!f.ordens().any(|o| o == Ordem::CenaPronta));
    // O gateway via outro mapa: avisa depois de um quadro, sem recarregar.
    f.teleporte(Some(DION), ELVEN, 11.0);
    assert!(!f.carregando());
    f.quadro_desenhado();
    assert!(f.ordens().any(|o| o == Ordem::CenaPronta));
}

/// Anda parado até todos os vizinhos escolhidos ficarem completos.
fn montar_tudo(f: &mut Fluxo, p: [f64; 2], t: f64) -> Vec<String> {
    let mut montados = Vec::new();
    loop {
        f.passo(p, [0.0; 2], t);
        let pedidos = cargas(f);
        let vizinhos: Vec<_> = pedidos.iter().filter(|c| c.2 == Papel::Vizinho).collect();
        assert!(vizinhos.len() <= 1, "um por vez: {vizinhos:?}");
        let Some((id, tile, _)) = vizinhos.first() else {
            return montados;
        };
        f.info(*id, false);
        f.terminou(*id, true);
        montados.push(tile.clone());
    }
}

#[test]
fn vizinho_fica_completo_antes_e_a_divisa_nao_apaga_nada() {
    let mut f = no_mundo();
    assert_eq!(montar_tudo(&mut f, ELVEN, 1.0), ["21_20", "22_19"]);
    assert!(f.na_tela("21_20"));
    f.ordens().for_each(drop);
    f.passo([46588.0, 65700.0], [0.0, 120.0], 2.0);
    assert_eq!(f.centro(), Some("21_19"));
    f.passo([46588.0, 66100.0], [0.0, 120.0], 3.0);
    assert_eq!(f.centro(), Some("21_20"));
    assert!(!f.carregando(), "sem cortina");
    let ordens: Vec<Ordem> = f.ordens().collect();
    assert!(ordens.contains(&Ordem::Promover("21_20".into())));
    assert!(
        !ordens.iter().any(|o| matches!(
            o,
            Ordem::RemoverCentro(_) | Ordem::RemoverAnel(_) | Ordem::Desmontar { .. }
        )),
        "{ordens:?}"
    );
    assert!(f.na_tela("21_19"), "o de trás continua completo");
    // Só o chão de quem passou a ser vizinho é pedido.
    assert!(ordens.iter().all(|o| match o {
        Ordem::Carregar { papel, .. } => *papel != Papel::Centro,
        _ => true,
    }));
    // E voltar também não recarrega.
    f.passo([46588.0, 64900.0], [0.0, -120.0], 4.0);
    assert_eq!(f.centro(), Some("21_19"));
    assert!(!f.carregando());
}

#[test]
fn rede_lenta_atravessa_sobre_o_chao_simples() {
    let mut f = no_mundo();
    f.passo([46588.0, 65000.0], [0.0, 300.0], 1.0);
    let [(id, tile, Papel::Vizinho)] = &cargas(&mut f)[..] else {
        panic!("o mais perto primeiro")
    };
    assert_eq!(tile, "21_20");
    f.passo([46588.0, 66100.0], [0.0, 300.0], 2.0);
    let ordens: Vec<Ordem> = f.ordens().collect();
    assert!(!ordens.contains(&Ordem::Cancelar(*id)), "a carga segue");
    assert!(!ordens.contains(&Ordem::RemoverAnel("21_20".into())));
    assert_eq!(f.destino(*id), Some(("21_20".into(), Papel::Centro)));
    assert!(!f.carregando());
    // Nem começou: pede com prioridade, também sem apagar o chão.
    let mut f = no_mundo();
    f.passo([46588.0, 66100.0], [0.0, 300.0], 1.0);
    let ordens: Vec<Ordem> = f.ordens().collect();
    assert!(ordens.iter().any(|o| matches!(
        o, Ordem::Carregar { tile, papel: Papel::Centro, .. } if tile == "21_20")));
    assert!(!ordens.contains(&Ordem::RemoverAnel("21_20".into())));
}

#[test]
fn vizinho_que_falha_ou_e_masmorra_nao_fica_pela_metade() {
    let mut f = no_mundo();
    f.passo(ELVEN, [0.0; 2], 1.0);
    let id = cargas(&mut f)[0].0;
    f.terminou(id, false);
    assert!(f.ordens().any(|o| o
        == Ordem::Desmontar {
            tile: "21_20".into(),
            chao: true
        }));
    f.passo(ELVEN, [0.0; 2], 1.1);
    let agora = cargas(&mut f);
    assert!(
        matches!(&agora[..], [(_, t, _)] if t == "22_19"),
        "espera antes de repetir"
    );
    // O outro é masmorra: não se monta.
    f.info(agora[0].0, true);
    assert!(!f.na_tela("22_19"));
    f.ordens().for_each(drop);
    f.passo(ELVEN, [0.0; 2], 1.2);
    f.passo(ELVEN, [0.0; 2], 5.0);
    assert!(matches!(&cargas(&mut f)[..], [(_, t, Papel::Vizinho)] if t == "21_20"));
}

#[test]
fn longe_do_vizinho_fica_so_o_chao() {
    let mut f = no_mundo();
    montar_tudo(&mut f, ELVEN, 1.0);
    let longe = [36000.0, 34000.0];
    f.passo(longe, [0.0; 2], 2.0);
    f.passo(longe, [0.0; 2], 40.0);
    assert!(f.ordens().any(|o| o
        == Ordem::Desmontar {
            tile: "21_20".into(),
            chao: true
        }));
    assert!(!f.na_tela("21_20"));
}

#[test]
fn celular_baixa_dois_e_monta_um() {
    let mut f = Fluxo::novo(true);
    f.disponiveis(mapas());
    f.entrar(ELVEN, 0.0);
    completar(&mut f);
    assert!(f.quadro_desenhado());
    f.ordens().for_each(drop);
    f.passo([49152.0, 54000.0], [0.0; 2], 1.0);
    let c = cargas(&mut f);
    assert!(
        c.iter().all(|c| c.2 == Papel::Aquecer) && c.len() == 2,
        "{c:?}"
    );
    for (id, ..) in c {
        f.terminou(id, true);
    }
    assert_eq!(montar_tudo(&mut f, [49152.0, 58000.0], 2.0), ["21_20"]);
    assert_eq!(montar_tudo(&mut f, [58000.0, 58000.0], 3.0), [""; 0]);
}

/// Regressão (dono, 27/12): no encontro de quatro mapas o celular pisava no chão simples, borrado.
#[test]
fn celular_monta_os_tres_vizinhos_no_canto_de_quatro_mapas() {
    let mut f = Fluxo::novo(true);
    f.disponiveis(mapas().into_iter().chain(["22_20".to_owned()]));
    f.entrar(ELVEN, 0.0);
    completar(&mut f);
    assert!(f.quadro_desenhado());
    f.ordens().for_each(drop);
    let canto = [65300.0, 65300.0];
    let mut m = montar_tudo(&mut f, canto, 1.0);
    m.sort();
    assert_eq!(m, ["21_20", "22_19", "22_20"]);
    // De volta ao meio, só um continua completo.
    f.passo([56000.0, 57000.0], [0.0; 2], 2.0);
    let completos = ["21_20", "22_19", "22_20"].iter().filter(|t| f.na_tela(t));
    assert_eq!(completos.count(), 1);
}

#[test]
fn celular_atravessa_o_canto_com_os_quatro_mapas_completos() {
    let mut f = Fluxo::novo(true);
    f.disponiveis(mapas().into_iter().chain(["22_20".to_owned()]));
    f.entrar(ELVEN, 0.0);
    completar(&mut f);
    assert!(f.quadro_desenhado());
    f.ordens().for_each(drop);
    montar_tudo(&mut f, [65300.0, 65300.0], 1.0);
    assert_eq!(montar_tudo(&mut f, [66200.0, 65300.0], 2.0), [""; 0]);
    assert_eq!(f.centro(), Some("22_19"));
    for t in ["21_19", "21_20", "22_20"] {
        assert!(f.na_tela(t), "{t}");
    }
}

#[test]
fn carga_cancelada_nao_vale_e_o_limite_tira_a_cortina() {
    let mut f = Fluxo::novo(true);
    f.disponiveis(mapas());
    f.entrar(ELVEN, 0.0);
    let [(velho, ..)] = &cargas(&mut f)[..] else {
        panic!("centro")
    };
    f.teleporte(Some(ELVEN), DION, 1.0);
    assert!(f.ordens().any(|o| o == Ordem::Cancelar(*velho)));
    assert_eq!(f.destino(*velho), None);
    f.passo(DION, [0.0; 2], 32.0);
    assert!(f.quadro_desenhado());
    f.limpar();
    assert_eq!(f.centro(), None);
}

/// Regressão: cruzar outra fronteira com um vizinho ainda esquentando cancelava a carga dele,
/// e o rastreador não a pedia de novo (ficava sem geodata).
#[test]
fn cruzar_fronteira_nao_cancela_o_vizinho_que_continua_quente() {
    let mut f = no_mundo();
    f.passo(ELVEN, [0.0, 0.0], 1.0);
    let [(quente, ..)] = &cargas(&mut f)[..] else {
        panic!("um vizinho quente")
    };
    let quente = *quente;
    f.passo([66100.0, 60503.0], [120.0, 0.0], 2.0);
    assert_eq!(f.centro(), Some("22_19"));
    assert!(!f.ordens().any(|o| o == Ordem::Cancelar(quente)));
    assert!(f.destino(quente).is_some());
}

/// Regressão (revisão 5): uma queda de rede no carregamento deixava o mundo vazio para sempre.
#[test]
fn rev5_mapa_que_falhou_e_pedido_de_novo_com_espera_crescente() {
    let mut f = Fluxo::novo(true);
    f.disponiveis(["21_19".to_owned()]);
    f.entrar(ELVEN, 0.0);
    let [(id, ..)] = &cargas(&mut f)[..] else {
        panic!("centro")
    };
    f.terminou(*id, false);
    assert!(f.ordens().any(|o| o == Ordem::Falhou("21_19".into())));
    let mut pedidos = Vec::new();
    let mut t = 0.0;
    while t < 200.0 {
        t += 0.25;
        f.passo(ELVEN, [0.0; 2], t);
        f.quadro_desenhado();
        for (id, ..) in cargas(&mut f) {
            pedidos.push(t);
            f.terminou(id, false);
        }
    }
    assert!(f.carregando(), "a cortina não sai com o mundo vazio");
    assert!(pedidos.len() >= 6 && pedidos.len() <= 12, "{pedidos:?}");
    let esperas: Vec<f64> = pedidos.windows(2).map(|w| w[1] - w[0]).collect();
    assert!(
        esperas[1] > esperas[0] && esperas.iter().all(|e| *e <= 31.0),
        "{esperas:?}"
    );
    // A rede voltou.
    f.passo(ELVEN, [0.0; 2], 300.0);
    completar(&mut f);
    assert!(f.quadro_desenhado());
}

/// Regressão (revisão 5): sem a lista de mapas, "Carregando" ficava para sempre.
#[test]
fn rev5_lista_de_mapas_que_falhou_e_pedida_de_novo() {
    let mut f = Fluxo::novo(true);
    f.entrar(ELVEN, 0.0);
    f.terminou(0, false);
    f.ordens().for_each(drop);
    f.passo(ELVEN, [0.0; 2], 0.5);
    f.passo(ELVEN, [0.0; 2], 3.0);
    assert!(f.ordens().any(|o| o == Ordem::PedirIndice));
    f.passo(ELVEN, [0.0; 2], 3.1);
    assert!(
        !f.ordens().any(|o| o == Ordem::PedirIndice),
        "um de cada vez"
    );
    f.terminou(0, false);
    f.passo(ELVEN, [0.0; 2], 20.0);
    f.passo(ELVEN, [0.0; 2], 40.0);
    assert!(f.ordens().any(|o| o == Ordem::PedirIndice));
    f.disponiveis(mapas());
    completar(&mut f);
    assert!(f.quadro_desenhado());
}

#[test]
fn chao_dos_vizinhos_so_tem_pressa_atras_da_cortina() {
    let pressas = |ordens: Vec<Ordem>| -> Vec<bool> {
        ordens
            .into_iter()
            .filter_map(|o| match o {
                Ordem::Carregar {
                    papel: Papel::Anel,
                    urgente,
                    ..
                } => Some(urgente),
                _ => None,
            })
            .collect()
    };
    let mut f = Fluxo::novo(false);
    f.disponiveis(mapas());
    f.entrar(ELVEN, 0.0);
    let centro = cargas(&mut f)[0].0;
    f.info(centro, false);
    assert_eq!(pressas(f.ordens().collect()), [true, true]);

    let mut f = no_mundo();
    f.passo([46588.0, 66100.0], [0.0, 300.0], 1.0);
    assert!(!f.carregando());
    let soltas = pressas(f.ordens().collect());
    assert!(
        !soltas.is_empty() && soltas.iter().all(|u| !u),
        "{soltas:?}"
    );
}

#[test]
fn a_selecao_adianta_o_mapa_e_a_entrada_aproveita() {
    let mut f = Fluxo::novo(false);
    f.adiantar(ELVEN);
    assert!(cargas(&mut f).is_empty(), "espera a lista de mapas");
    f.disponiveis(mapas());
    let c = cargas(&mut f);
    assert_eq!(c.len(), 1);
    assert_eq!((c[0].1.as_str(), c[0].2), ("21_19", Papel::Aquecer));
    assert!(!f.carregando(), "adiantar não fecha a cortina");
    f.adiantar(ELVEN);
    assert!(cargas(&mut f).is_empty(), "o mesmo lugar não pede de novo");

    f.entrar(ELVEN, 1.0);
    let ordens: Vec<Ordem> = f.ordens().collect();
    assert!(!ordens.contains(&Ordem::Cancelar(c[0].0)), "{ordens:?}");
    assert!(ordens.iter().any(|o| matches!(
        o,
        Ordem::Carregar { papel: Papel::Centro, tile, .. } if tile == "21_19"
    )));
}

#[test]
fn trocar_de_personagem_larga_o_mapa_do_outro() {
    let mut f = Fluxo::novo(false);
    f.disponiveis(mapas());
    f.adiantar(ELVEN);
    let velho = cargas(&mut f)[0].0;
    f.adiantar(DION);
    let ordens: Vec<Ordem> = f.ordens().collect();
    assert!(ordens.contains(&Ordem::Cancelar(velho)));
    f.entrar(ELVEN, 1.0);
    assert!(f.ordens().any(|o| matches!(o, Ordem::Cancelar(_))));
    assert!(f.carregando());
}

#[test]
fn no_mundo_nada_e_adiantado() {
    let mut f = no_mundo();
    f.adiantar(DION);
    assert!(cargas(&mut f).is_empty());
}
