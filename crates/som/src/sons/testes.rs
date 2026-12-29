use super::*;

const BANCO: &[u8] = br#"{"names":["monsound.hit","monsound.dmg","monsound.die","itemsound.sword","skill.cast",
 "skill.voz","skillsound4.doublewind_explotion"],
 "npc":{"7":{"v":200,"r":40,"a":[0],"d":[1],"m":[2]}},"weapon":{"5":{"h":[3],"e":3}},
 "skillSoundRows":{"9":[{"level":1,"layers":[[[4,250,80],[null,0,0],[6,100,40]],[[null,0,0],[null,0,0],[null,0,0]],
 [[null,0,0],[null,0,0],[null,0,0]]],"castVoice":[5,5,5,5,5,5,5,5,5,5,5,5,5,5,null],"voiceVolume":90,"voiceRadius":30}]}}"#;

fn sons() -> Sons {
    let mut s = Sons::novo();
    s.banco = Banco::carregar(BANCO).unwrap();
    s.ouvinte(Vec3::ZERO, Vec3::Z, Vec3::Y);
    s.comandos().for_each(drop);
    s
}

fn tocados(s: &mut Sons) -> Vec<String> {
    s.comandos()
        .filter_map(|c| match c {
            Comando::Tocar { som, .. } => Some(som),
            _ => None,
        })
        .collect()
}

#[test]
fn comeca_mudo() {
    let c: Vec<_> = Sons::novo().comandos().collect();
    assert!(matches!(&c[0], Comando::Volumes { volumes } if volumes.master == 0.0));
}

#[test]
fn golpe_toca_pele_grito_e_arma_quando_acerta() {
    let mut s = sons();
    s.eu = 1;
    s.definir_arma(5);
    s.seguir_npc(2, 7);
    s.ataque(1, 2, Batida::default(), 0.5, Vec3::X);
    assert!(tocados(&mut s).is_empty());
    s.avancar(0.6, Vec3::ZERO, 12.0);
    assert_eq!(
        tocados(&mut s),
        ["monsound.dmg", "monsound.die", "itemsound.sword"]
    );
}

#[test]
fn a_batida_e_uma_so_escudo_critico_tiro_de_alma_ou_pele() {
    let mut s = sons();
    s.seguir_npc(2, 7);
    s.comandos().for_each(drop);
    let mut ouvir = |b: Batida| {
        s.ataque(9, 2, b, 0.0, Vec3::X);
        tocados(&mut s)
    };
    let tudo = Batida {
        critico: true,
        soulshot: true,
        escudo: Some(5),
        arma: None,
    };
    assert_eq!(ouvir(tudo), ["itemsound.sword", "monsound.die"]);
    let sem_escudo = Batida {
        escudo: None,
        ..tudo
    };
    assert_eq!(
        ouvir(sem_escudo),
        ["skillsound.critical_hit_02", "monsound.die"]
    );
    let so_tiro = Batida {
        critico: false,
        ..sem_escudo
    };
    assert_eq!(
        ouvir(so_tiro),
        ["skillsound.soul_shot_shot", "monsound.die"]
    );
    // A arma dos outros também soa.
    let do_outro = Batida {
        arma: Some(5),
        ..Batida::default()
    };
    assert_eq!(
        ouvir(do_outro),
        ["monsound.dmg", "monsound.die", "itemsound.sword"]
    );
}

#[test]
fn magia_pela_fase_com_voz_e_nivel_um_como_reserva() {
    let mut s = sons();
    assert!(s.conjurar(1, 9, 3, Vec3::X, Some(6)));
    assert_eq!(tocados(&mut s), ["skill.cast", "skill.voz"]);
    assert!(s.impacto(9, 1, Vec3::X));
    assert_eq!(tocados(&mut s), ["skillsound4.doublewind_explosion"]);
    assert!(!s.tiro(9, 1, Vec3::X, None));
    s.parar_conjuracao(1);
    assert_eq!(s.comandos().count(), 2);
}

#[test]
fn longe_nao_toca() {
    let mut s = sons();
    assert!(
        s.tocar_em("a.b", Vec3::new(39.0, 0.0, 0.0), 250.0, 80.0)
            .is_some()
    );
    assert!(
        s.tocar_em("a.b", Vec3::new(41.0, 0.0, 0.0), 250.0, 80.0)
            .is_none()
    );
}

#[test]
fn passo_toca_ao_cruzar_o_aviso() {
    let mut s = sons();
    assert!(!s.opcoes().passos, "o cliente anterior não toca passos");
    s.definir_opcoes(Opcoes {
        passos: true,
        ..s.opcoes()
    });
    s.comandos().for_each(drop);
    s.passos = Passos::carregar(br#"{"banks":{"land":{"run":["step.a"]},"water":{"run":["step.agua"]}},
      "pawns":{"elf_m":{"clips":{"run":{"gait":"run","steps":[{"u":0.2,"volume":250,"radius":30}]}}}}}"#)
    .unwrap();
    s.animacao(1, "elf_m", "run", 0.1, Vec3::ZERO, &Chao::Terra);
    s.animacao(1, "elf_m", "run", 0.3, Vec3::ZERO, &Chao::Terra);
    assert_eq!(tocados(&mut s), ["step.a"]);
    s.animacao(1, "elf_m", "run", 0.1, Vec3::ZERO, &Chao::Agua);
    assert!(
        tocados(&mut s).is_empty(),
        "a volta do 0,3 ao 0,1 não passa pelo 0,2"
    );
    s.animacao(1, "elf_m", "run", 0.25, Vec3::ZERO, &Chao::Agua);
    assert_eq!(tocados(&mut s), ["step.agua"]);
}

#[test]
fn musica_pela_menor_zona_e_ambiente_pela_hora() {
    let mut s = sons();
    s.trocar_mapa(
        Mapa::carregar(
            "t",
            br#"{"ambient":[{"sound":"amb.noite","position":[0,0,0],"radius":10,"type":2},
          {"sound":"amb.sempre","position":[100,0,0],"radius":10}],
          "music":[{"songs":["grande.ogg"],"bounds":{"min":[-9000,-9000,0],"max":[9000,9000,0]}},
                   {"songs":["vila.ogg"],"bounds":{"min":[-500,-500,0],"max":[500,500,0]}}]}"#,
        )
        .unwrap(),
    );
    s.comandos().for_each(drop);
    s.avancar(0.3, Vec3::ZERO, 12.0);
    let c: Vec<_> = s.comandos().collect();
    assert!(matches!(&c[0], Comando::Musica { arquivo: Some(a), .. } if a == "vila.ogg"));
    assert_eq!(c.len(), 2, "só o de sempre de dia: {c:?}");
    s.avancar(0.3, Vec3::ZERO, 2.0);
    assert!(
        matches!(s.comandos().next(), Some(Comando::AmbienteIniciar { fade, .. }) if fade == 3.0)
    );
}

#[test]
fn conjuracoes_terminadas_nao_acumulam() {
    let mut s = sons();
    for _ in 0..1000 {
        s.conjurar(1, 9, 1, Vec3::X, None);
    }
    s.comandos().for_each(drop);
    s.parar_conjuracao(1);
    assert_eq!(s.comandos().count(), 1, "só o som da última");
    s.conjurar(1, 9, 1, Vec3::X, None);
    s.comandos().for_each(drop);
    s.esquecer(1);
    s.parar_conjuracao(1);
    assert_eq!(s.comandos().count(), 0, "quem saiu não deixa nada");
}

#[test]
fn sons_do_servidor_missao_em_2d_e_tutorial_como_voz() {
    let mut s = sons();
    s.do_servidor(0, "ItemSound.quest_accept");
    s.do_servidor(2, "tutorial_voice_001a");
    s.do_servidor(1, "b01");
    let c: Vec<_> = s.comandos().collect();
    assert!(
        matches!(&c[0], Comando::Tocar { som, pos: None, canal: Canal::Ui, .. } if som == "itemsound.quest_accept")
    );
    assert!(matches!(&c[1], Comando::Voz { nome } if nome == "tutorial_voice_001a"));
    assert_eq!(c.len(), 2);
}

#[test]
fn os_sons_do_gesto_tocam_na_hora_e_param_com_ele() {
    let marcado = |em_s, som: &str, chance| Marcado {
        em_s,
        som: som.into(),
        volume: 250.0,
        raio: 30.0,
        chance,
    };
    let mut s = sons();
    let aqui = |_| Some(Vec3::X);
    s.gesto(
        1,
        [
            marcado(0.2, "Voz.Grito", 100),
            marcado(0.3, "nunca", 0),
            marcado(0.9, "Queda", 100),
        ],
        Vec3::X,
    );
    s.gesto(2, [marcado(0.2, "outro", 100)], Vec3::X);
    s.gestos_devidos(aqui);
    assert!(tocados(&mut s).is_empty());
    s.avancar(0.5, Vec3::ZERO, 12.0);
    s.gestos_devidos(aqui);
    assert_eq!(tocados(&mut s), ["voz.grito", "outro"]);
    s.parar_conjuracao(1);
    s.avancar(0.5, Vec3::ZERO, 12.0);
    s.gestos_devidos(aqui);
    assert!(tocados(&mut s).is_empty(), "magia cancelada");
    s.gesto(1, [marcado(0.1, "passo", 100)], Vec3::X);
    s.avancar(0.5, Vec3::ZERO, 12.0);
    s.gestos_devidos(|_| None);
    s.gestos_devidos(aqui);
    assert!(tocados(&mut s).is_empty(), "saiu andando");
}

#[test]
fn golpe_de_quem_morreu_antes_do_contato_nao_soa() {
    for some in [false, true] {
        let mut s = sons();
        s.seguir_npc(2, 7);
        s.comandos().for_each(drop);
        s.ataque(9, 2, Batida::default(), 0.5, Vec3::X);
        if some {
            s.esquecer(9);
        } else {
            s.morte(9, Vec3::X);
        }
        s.avancar(0.6, Vec3::ZERO, 12.0);
        assert!(tocados(&mut s).is_empty());
    }
}

#[test]
fn nomes_trocados_do_referencia_pedem_o_arquivo_que_existe() {
    let b = Banco::carregar(
        br#"{"names":["skillsound2.antaras_creak","skillsound4.doublewind_explotion",
            "skillsound.fiend_wind_explotion"],"npc":{},"weapon":{}}"#,
    )
    .unwrap();
    assert_eq!(
        b.nomes(&[0, 1, 2]),
        [
            "skillsound2.antaras_crack",
            "skillsound4.doublewind_explosion",
            "skillsound2.fiend_wind_explotion"
        ]
    );
}
