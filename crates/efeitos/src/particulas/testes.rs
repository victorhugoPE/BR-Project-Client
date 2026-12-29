use super::*;
use serde_json::json;

fn emissor(v: serde_json::Value) -> Arc<Emissor> {
    Arc::new(serde_json::from_value(v).unwrap())
}

#[test]
fn explosao_nasce_tudo_de_uma_vez_e_acaba() {
    let e = emissor(json!({"n": 8, "l": [1.0, 1.0], "au": 0, "pps": 1000, "rs": 0}));
    let mut s = Particulas::nova(e, 1);
    assert!(s.atualizar(0.1));
    assert_eq!(s.p.iter().filter(|p| p.viva).count(), 8);
    for _ in 0..12 {
        s.atualizar(0.1);
    }
    assert!(!s.atualizar(0.1));
}

#[test]
fn velocidade_e_aceleracao_nos_eixos_do_ue() {
    let e = emissor(json!({"n": 1, "l": [9, 9], "au": 0, "pps": 100, "rs": 0,
        "v": [[100,100],[0,0],[0,0]], "a": [0,0,-100]}));
    let mut s = Particulas::nova(e, 2);
    s.atualizar(0.05);
    let antes = s.p[0].pos;
    s.atualizar(0.1);
    let d = s.p[0].pos - antes;
    assert!((d.x - 0.1).abs() < 1e-4, "{d}");
    assert!(d.y < 0.0 && d.z.abs() < 1e-6, "Z do UE é o Y da cena: {d}");
}

#[test]
fn fade_subtrai_da_cor_no_aditivo_e_do_alfa_na_mistura() {
    let aditivo = Particulas::nova(emissor(json!({"l": [2,2], "fo": 1.0})), 1);
    let alfa = Particulas::nova(emissor(json!({"l": [2,2], "fo": 1.0, "d": 1})), 1);
    let p = Particula {
        idade: 1.5,
        vida: 2.0,
        cor: [1.0; 3],
        ..Default::default()
    };
    assert!((aditivo.cor(&p, 0.75)[0] - 0.5).abs() < 1e-6);
    assert_eq!(aditivo.cor(&p, 0.75)[3], 1.0);
    assert!((alfa.cor(&p, 0.75)[3] - 0.5).abs() < 1e-6);
    assert_eq!(alfa.cor(&p, 0.75)[0], 1.0);
}

#[test]
fn escala_de_tamanho_interpola_as_paradas() {
    let s = Particulas::nova(emissor(json!({"zs": [[0.5, 3.0], [1.0, 1.0]]})), 1);
    assert!((s.escala_tamanho(0.25, 0.0) - 2.0).abs() < 1e-6);
    assert!((s.escala_tamanho(0.75, 0.0) - 2.0).abs() < 1e-6);
}

#[test]
fn vida_forcada_estica_so_quem_pede() {
    let mut s = Particulas::nova(emissor(json!({"l": [1,1], "fl": 1, "ff": 1, "fo": 0.5})), 1);
    s.ajustar_vida(2.0);
    assert_eq!((s.vida, s.inicio_fade), ([3.0, 3.0], Some(2.5)));
}

#[test]
fn reservatorio_forcado_cobre_a_vida_no_ritmo_do_emissor() {
    let def = Emissor {
        fm: Some(1),
        l: Some([1.0, 2.0]),
        pps: Some(10.9),
        n: Some(3),
        ..Default::default()
    };
    let mut p = Particulas::nova(Arc::new(def), 1);
    p.forcar_reservatorio(4.0);
    assert_eq!(p.p.len(), 25);
}
