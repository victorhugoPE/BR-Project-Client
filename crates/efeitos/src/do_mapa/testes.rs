use super::*;
use serde_json::json;

/// Uma projeção zerada deixa tudo dentro dos planos: só distância e teto decidem.
const TUDO_NA_TELA: Mat4 = Mat4::ZERO;
const DT: f32 = 0.1;

fn sprite(n: u32) -> serde_json::Value {
    json!({"type": "SpriteEmitter", "texture": "P.t", "maxParticles": n, "lifetime": [1, 1]})
}

fn linha(x: f32, n: u32) -> serde_json::Value {
    json!({"name": "e", "pos": [x, 0, 0], "rot": [0, 0, 0], "cond": [], "emitter": sprite(n)})
}

fn com(linhas: Vec<serde_json::Value>, teto: Teto) -> DoMapa {
    let mut m = DoMapa::novo(Regra::com_teto(teto), ALCANCE_PC_M);
    let j = json!({"tile": "21_19", "emitters": linhas}).to_string();
    m.carregar("21_19", j.as_bytes()).unwrap();
    m
}

fn andar(m: &mut DoMapa, quadros: usize, jogador: Vec3) {
    for _ in 0..quadros {
        m.atualizar(DT, jogador, &TUDO_NA_TELA, true);
    }
}

fn ligados(m: &DoMapa) -> Vec<usize> {
    (0..m.atores.len())
        .filter(|&i| m.atores[i].visivel)
        .collect()
}

const FOLGADO: Teto = Teto {
    emissores: 100,
    particulas: 10_000,
};

#[test]
fn posicao_e_rotacao_do_ator_nos_eixos_da_cena() {
    let m = com(
        vec![json!({"pos": [100, 200, 300], "rot": [0, 16384, 0], "emitter": sprite(1)})],
        FOLGADO,
    );
    let a = &m.atores[0];
    assert!(a.pos.abs_diff_eq(Vec3::new(1.0, 3.0, -2.0), 1e-5));
    // Guinada de 90 graus leva o +X do UE ao +Y do UE, que é o -Z da cena.
    assert!((a.giro * Vec3::X).abs_diff_eq(Vec3::NEG_Z, 1e-5));
    // Arfagem levanta o nariz; rolagem deita o +Z do UE (cena +Y) para o +Y do UE (cena -Z).
    assert!((giro_do_ator([16384, 0, 0]) * Vec3::X).abs_diff_eq(Vec3::Y, 1e-5));
    assert!((giro_do_ator([0, 0, 16384]) * Vec3::Y).abs_diff_eq(Vec3::NEG_Z, 1e-5));
}

#[test]
fn o_ator_girado_passa_o_giro_ao_simulador() {
    let mut m = com(
        vec![json!({"pos": [0, 0, 0], "rot": [0, 16384, 0], "emitter": sprite(1)})],
        FOLGADO,
    );
    andar(&mut m, 1, Vec3::ZERO);
    let dono = m.atores[0].particulas.as_ref().unwrap().dono;
    assert!(dono.giro.abs_diff_eq(giro_do_ator([0, 16384, 0]), 1e-6));
}

#[test]
fn nasce_um_por_quadro_o_mais_perto_primeiro() {
    let mut m = com(vec![linha(3000.0, 1), linha(1000.0, 1)], FOLGADO);
    andar(&mut m, 1, Vec3::ZERO);
    assert_eq!(ligados(&m), [1]);
    andar(&mut m, 1, Vec3::ZERO);
    assert_eq!(ligados(&m), [0, 1]);
}

#[test]
fn quem_nao_pode_nascer_espera() {
    let mut m = com(vec![linha(0.0, 1)], FOLGADO);
    assert!(!m.atualizar(DT, Vec3::ZERO, &TUDO_NA_TELA, false));
    assert!(ligados(&m).is_empty());
    assert!(m.atualizar(DT, Vec3::ZERO, &TUDO_NA_TELA, true));
}

#[test]
fn com_cond_fica_desligado_ate_ligarem_todas() {
    let mut l = linha(0.0, 1);
    l["cond"] = json!(["clima", "evento"]);
    let mut m = com(vec![l], FOLGADO);
    andar(&mut m, 3, Vec3::ZERO);
    assert!(ligados(&m).is_empty());
    m.ligar("clima", true);
    andar(&mut m, 3, Vec3::ZERO);
    assert!(ligados(&m).is_empty());
    m.ligar("evento", true);
    andar(&mut m, 1, Vec3::ZERO);
    assert_eq!(ligados(&m), [0]);
    m.ligar("evento", false);
    andar(&mut m, 20, Vec3::ZERO);
    assert!(ligados(&m).is_empty());
}

#[test]
fn a_condicao_ligada_vale_para_o_mapa_que_chega_depois() {
    let mut m = com(Vec::new(), FOLGADO);
    m.ligar("clima", true);
    let mut l = linha(0.0, 1);
    l["cond"] = json!(["clima"]);
    m.carregar("x", json!({"emitters": [l]}).to_string().as_bytes())
        .unwrap();
    andar(&mut m, 1, Vec3::ZERO);
    assert_eq!(ligados(&m), [0]);
}

#[test]
fn entra_e_sai_suave() {
    let mut m = com(vec![linha(0.0, 1)], FOLGADO);
    let peso = |m: &DoMapa| m.atores[0].particulas.as_ref().unwrap().fade;
    andar(&mut m, 1, Vec3::ZERO);
    assert!(peso(&m) > 0.0 && peso(&m) < 0.5);
    andar(&mut m, 10, Vec3::ZERO);
    assert_eq!(peso(&m), 1.0);
    let longe = Vec3::new(ALCANCE_PC_M * 2.0, 0.0, 0.0);
    andar(&mut m, 1, longe);
    assert!(peso(&m) < 1.0 && m.atores[0].visivel);
    andar(&mut m, 10, longe);
    assert!(!m.atores[0].visivel);
}

#[test]
fn o_teto_de_emissores_fica_com_os_mais_perto() {
    let teto = Teto {
        emissores: 2,
        particulas: 10_000,
    };
    let mut m = com(
        vec![linha(3000.0, 1), linha(1000.0, 1), linha(2000.0, 1)],
        teto,
    );
    andar(&mut m, 30, Vec3::ZERO);
    assert_eq!(ligados(&m), [1, 2]);
}

#[test]
fn o_teto_de_particulas_vale_tambem_durante_a_troca() {
    let teto = Teto {
        emissores: 100,
        particulas: 100,
    };
    let mut m = com(vec![linha(0.0, 60), linha(10_000.0, 60)], teto);
    andar(&mut m, 30, Vec3::ZERO);
    assert_eq!(ligados(&m), [0]);
    let la = Vec3::new(100.0, 0.0, 0.0);
    for _ in 0..30 {
        andar(&mut m, 1, la);
        assert!(ligados(&m).len() <= 1);
    }
    assert_eq!(ligados(&m), [1]);
}

#[test]
fn quem_esta_ligado_nao_perde_o_lugar_por_pouco() {
    let teto = Teto {
        emissores: 1,
        particulas: 10_000,
    };
    let mut m = com(vec![linha(-1000.0, 1), linha(1000.0, 1)], teto);
    andar(&mut m, 30, Vec3::new(-1.0, 0.0, 0.0));
    assert_eq!(ligados(&m), [0]);
    for i in 0..40 {
        let x = if i % 2 == 0 { 0.5 } else { -0.5 };
        andar(&mut m, 1, Vec3::new(x, 0.0, 0.0));
        assert_eq!(ligados(&m), [0]);
    }
    andar(&mut m, 30, Vec3::new(8.0, 0.0, 0.0));
    assert_eq!(ligados(&m), [1]);
}

#[test]
fn a_fumaca_entra_inteira_e_sem_teto() {
    let mut m = DoMapa::default();
    let linhas: Vec<_> = (0..3)
        .map(|_| json!({"pos": [0, 0, 0], "emitter": sprite(200)}))
        .collect();
    m.carregar(
        "23_16",
        json!({"smoke": linhas, "tile": "23_16"})
            .to_string()
            .as_bytes(),
    )
    .unwrap();
    andar(&mut m, 3, Vec3::ZERO);
    assert_eq!(ligados(&m), [0, 1, 2]);
    assert!(
        m.atores
            .iter()
            .all(|a| a.particulas.as_ref().unwrap().fade == 1.0)
    );
}

#[test]
fn descarregar_tira_so_o_mapa_pedido() {
    let mut m = com(vec![linha(0.0, 1)], FOLGADO);
    m.carregar(
        "outro",
        json!({"emitters": [linha(0.0, 1)]}).to_string().as_bytes(),
    )
    .unwrap();
    m.descarregar("21_19");
    assert_eq!(m.atores.len(), 1);
    assert_eq!(m.atores[0].mapa, "outro");
}

#[test]
fn rotacao_com_varias_voltas_e_reduzida_sem_perder_precisao() {
    let m = com(
        vec![json!({"pos": [0, 0, 0], "rot": [0, 577_483_860, -65_536], "emitter": sprite(1)})],
        FOLGADO,
    );
    assert!(
        m.atores[0]
            .giro
            .abs_diff_eq(giro_do_ator([0, 46_164, 0]), 1e-6)
    );
}

#[test]
fn so_desenha_dentro_do_limite_de_distancia_do_ator() {
    let mut l = linha(0.0, 1);
    l["visibleLimit"] = json!([1000, 2000]);
    let mut m = com(vec![l], FOLGADO);
    for (x, dentro) in [
        (0.0, false),
        (15.0, true),
        (21.0, true),
        (30.0, false),
        (15.0, true),
    ] {
        andar(&mut m, 20, Vec3::new(x, 0.0, 0.0));
        assert_eq!(m.atores[0].visivel, dentro, "a {x} m");
    }
}

#[test]
fn ator_com_rot_per_second_gira() {
    let mut l = linha(0.0, 1);
    l["rotPerSecond"] = json!([0, 163_840, 0]);
    let mut m = com(vec![l], FOLGADO);
    andar(&mut m, 1, Vec3::ZERO);
    assert!(
        m.atores[0]
            .giro
            .abs_diff_eq(giro_do_ator([0, 16_384, 0]), 1e-4)
    );
    let dono = m.atores[0].particulas.as_ref().unwrap().dono;
    assert_eq!(dono.giro, m.atores[0].giro);
}

/// `EMISSORES_DIR=<saida> cargo test -p efeitos dados_reais -- --ignored --nocapture`
#[test]
#[ignore = "lê os dados do jogo"]
fn dados_reais_carregam_e_respeitam_o_teto() {
    let dir = std::path::PathBuf::from(std::env::var("EMISSORES_DIR").unwrap());
    let ler = |n: &str| std::fs::read(dir.join(n)).unwrap();
    let par = |n: &str| {
        (
            ler(&format!("emissores-recursos/{n}.json")),
            ler(&format!("emissores-recursos/{n}.bin")),
        )
    };
    let (j, b) = par("emissores-malhas");
    let malhas = Malhas::carregar(&j, &b).unwrap();
    let (j, b) = par("emissores-malhas-vert");
    let animadas = MalhasAnimadas::carregar(&j, &b).unwrap();
    for mapa in ["21_19", "23_24"] {
        let dados = ler(&format!("emissores/{mapa}.json"));
        let total = serde_json::from_slice::<Value>(&dados).unwrap()["emitters"]
            .as_array()
            .unwrap()
            .len();
        let mut m = DoMapa::novo(Regra::com_teto(TETO_CELULAR), 120.0);
        m.carregar(mapa, &dados).unwrap();
        m.ligar("movimento", true);
        m.medir(&malhas, &animadas);
        let sem_malha = m
            .atores
            .iter()
            .filter(|a| {
                a.def
                    .malha
                    .as_deref()
                    .is_some_and(|n| malhas.secoes_de(n).is_empty())
                    || a.def
                        .vm
                        .as_deref()
                        .is_some_and(|n| animadas.malha(n).is_none())
            })
            .count();
        // Um jogador parado em cima de cada ator.
        let (mut mais_emissores, mut mais_particulas) = (0, 0);
        for i in 0..m.atores.len() {
            let jogador = m.atores[i].pos;
            andar(&mut m, 40, jogador);
            let vivos = m.atores.iter().filter(|a| a.visivel);
            mais_emissores = mais_emissores.max(vivos.clone().count());
            let particulas = vivos
                .filter_map(|a| a.particulas.as_ref())
                .map(|p| p.p.iter().filter(|p| p.viva).count())
                .sum::<usize>();
            mais_particulas = mais_particulas.max(particulas);
        }
        println!(
            "{mapa}: {} de {total} carregados, {sem_malha} sem malha; pico {mais_emissores} emissores e {mais_particulas} partículas",
            m.atores.len()
        );
        assert!(mais_emissores <= TETO_CELULAR.emissores);
        assert!(mais_particulas <= TETO_CELULAR.particulas);
    }
}

#[test]
fn a_chamine_que_ja_esta_no_smoke_json_nao_toca_duas_vezes() {
    let mut outra = linha(0.0, 1);
    outra["emitter"]["texture"] = json!("P.brilho");
    let mut m = com(vec![linha(0.0, 1), outra, linha(1000.0, 1)], FOLGADO);
    let mut fumaca = DoMapa::default();
    let j = json!({"smoke": [linha(0.0, 1)]}).to_string();
    fumaca.carregar("21_19", j.as_bytes()).unwrap();
    m.calar_repetidos(&fumaca);
    andar(&mut m, 5, Vec3::ZERO);
    assert_eq!(ligados(&m), [1, 2]);
    fumaca.descarregar("21_19");
    m.calar_repetidos(&fumaca);
    andar(&mut m, 5, Vec3::ZERO);
    assert_eq!(ligados(&m), [0, 1, 2]);
}

#[test]
fn o_de_movimento_aparece_sem_ninguem_ligar() {
    let mut l = linha(0.0, 1);
    l["cond"] = json!(["movimento"]);
    l["moveEvent"] = json!("BlueEmitor1");
    let mut m = com(vec![l], FOLGADO);
    andar(&mut m, 1, Vec3::ZERO);
    assert_eq!(ligados(&m), [0]);
}

fn do_clima(horas: serde_json::Value, n: u32) -> serde_json::Value {
    let mut l = linha(0.0, n);
    l["cond"] = json!(["clima"]);
    l["weather"] = json!({"level": 2, "time": horas});
    l
}

#[test]
fn o_de_clima_so_aparece_no_horario_do_jogo() {
    // `WeatherRangeTime` em HHMM: 13h às 15h.
    let mut m = com(vec![do_clima(json!([[1300, 1500]]), 10)], FOLGADO);
    for (hora, dentro) in [(12.0, false), (13.0, true), (14.9, true), (15.1, false)] {
        m.hora = hora;
        andar(&mut m, 20, Vec3::ZERO);
        assert_eq!(ligados(&m) == [0], dentro, "às {hora} h");
    }
}

#[test]
fn o_de_clima_vem_com_a_parte_das_particulas_do_aparelho() {
    for (parte, esperado) in [(0.5, 100), (0.25, 50)] {
        let mut m = DoMapa::novo(Regra::com_teto(FOLGADO), ALCANCE_PC_M);
        m.parte_do_clima = parte;
        // Acima do reservatório de 200, a parte é do que de fato aparecia.
        let j = json!({"emitters": [do_clima(json!([[0, 2400]]), 1200), linha(0.0, 60)]});
        m.carregar("23_14", j.to_string().as_bytes()).unwrap();
        assert_eq!(m.atores[0].def.maximo(), esperado);
        assert_eq!(m.atores[1].def.maximo(), 60);
    }
}

fn do_evento(x: f32, id: i32) -> serde_json::Value {
    let mut l = linha(x, 1);
    l["cond"] = json!(["evento"]);
    l["gameEvent"] = json!([{"id": id, "cmd": 1}]);
    l
}

#[test]
fn o_evento_do_servidor_liga_so_os_emissores_daquele_id() {
    let mut m = com(
        vec![do_evento(0.0, 2418001), do_evento(0.0, 2418002)],
        FOLGADO,
    );
    andar(&mut m, 3, Vec3::ZERO);
    assert!(ligados(&m).is_empty());
    m.eventos(&[2418002]);
    andar(&mut m, 3, Vec3::ZERO);
    assert_eq!(ligados(&m), [1]);
    // O mapa que chega depois já vem com o evento.
    m.carregar(
        "outro",
        json!({"emitters": [do_evento(0.0, 2418002)]})
            .to_string()
            .as_bytes(),
    )
    .unwrap();
    andar(&mut m, 2, Vec3::ZERO);
    assert_eq!(ligados(&m), [1, 2]);
    m.eventos(&[]);
    andar(&mut m, 20, Vec3::ZERO);
    assert!(ligados(&m).is_empty());
}

/// Quem o teto escolhe com o jogador em cada ator, com e sem os de movimento.
/// `EMISSORES_DIR=<saida> cargo test -p efeitos medida_do_teto -- --ignored --nocapture`
#[test]
#[ignore = "lê os dados do jogo"]
fn medida_do_teto_com_os_de_movimento() {
    let dir = std::path::PathBuf::from(std::env::var("EMISSORES_DIR").unwrap());
    for (nome, teto, alcance) in [
        ("celular", TETO_CELULAR, 120.0),
        ("pc", TETO_PC, ALCANCE_PC_M),
    ] {
        let mut geral = (0, 0, 0, String::new());
        for entrada in std::fs::read_dir(dir.join("emissores")).unwrap() {
            let caminho = entrada.unwrap().path();
            let mapa = caminho.file_stem().unwrap().to_str().unwrap().to_owned();
            let dados = std::fs::read(&caminho).unwrap();
            if !String::from_utf8_lossy(&dados).contains("\"movimento\"") {
                continue;
            }
            let mut m = DoMapa::novo(Regra::com_teto(teto), alcance);
            m.carregar(&mapa, &dados).unwrap();
            let escolha = |m: &mut DoMapa, jogador: Vec3| {
                m.atores.iter_mut().for_each(|a| a.ligado = false);
                m.escolher(jogador, &TUDO_NA_TELA);
                let ligados: Vec<usize> = (0..m.atores.len())
                    .filter(|&i| m.atores[i].ligado)
                    .collect();
                let particulas: usize = ligados.iter().map(|&i| m.atores[i].custo(teto)).sum();
                (ligados, particulas)
            };
            // (partículas antes, depois, emissores a menos de 30 m que saíram, a distância do mais perto)
            let (mut antes_max, mut depois_max, mut saiu, mut perto) = (0, 0, 0, f32::MAX);
            for i in 0..m.atores.len() {
                let jogador = m.atores[i].pos;
                m.ligar("movimento", false);
                let (antes, pa) = escolha(&mut m, jogador);
                m.ligar("movimento", true);
                let (depois, pd) = escolha(&mut m, jogador);
                antes_max = antes_max.max(pa);
                depois_max = depois_max.max(pd);
                for &j in antes.iter().filter(|j| !depois.contains(j)) {
                    let d = m.atores[j].pos.distance(jogador);
                    perto = perto.min(d);
                    saiu += usize::from(d < 30.0);
                }
            }
            println!(
                "{nome} {mapa}: partículas no pior ponto {antes_max} -> {depois_max}; saíram a <30 m: {saiu}; mais perto que saiu: {perto:.0} m"
            );
            geral.0 = geral.0.max(depois_max);
            geral.1 += saiu;
            if depois_max >= geral.2 {
                geral.2 = depois_max;
                geral.3 = mapa;
            }
        }
        println!(
            "{nome}: pior {} em {}; saíram a <30 m: {}",
            geral.0, geral.3, geral.1
        );
    }
}

#[test]
fn os_com_marca_nao_tiram_o_lugar_dos_que_ja_apareciam_perto() {
    let teto = Teto {
        emissores: 2,
        particulas: 10_000,
    };
    let lampiao = |x: f32| {
        let mut l = linha(x, 1);
        l["cond"] = json!(["movimento"]);
        l
    };
    // Um de sempre a 20 m, duas luminárias a 1 e 2 m: a vaga do de sempre fica.
    let mut m = com(vec![lampiao(100.0), lampiao(200.0), linha(2000.0, 1)], teto);
    andar(&mut m, 30, Vec3::ZERO);
    assert_eq!(ligados(&m), [0, 2]);
    // Longe (50 m) vale a distância.
    let mut m = com(vec![lampiao(100.0), lampiao(200.0), linha(5000.0, 1)], teto);
    andar(&mut m, 30, Vec3::ZERO);
    assert_eq!(ligados(&m), [0, 1]);
}
