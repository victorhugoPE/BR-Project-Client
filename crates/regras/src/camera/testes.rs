//! Casos de cliente anterior `camera-collision.test.mjs`.
use super::*;
use std::cell::Cell;

#[derive(Default)]
struct Parede {
    a: Option<f32>,
    tracos: Cell<u32>,
    revisao: u64,
}

impl Cenario for Parede {
    fn tracar(&self, origem: Vec3, direcao: Vec3, alcance: f32) -> Option<Toque> {
        self.tracos.set(self.tracos.get() + 1);
        let d = self.a?;
        (direcao != Vec3::NEG_Y && d <= alcance).then(|| Toque {
            distancia: d,
            ponto: origem + direcao * d,
            normal: None,
        })
    }

    fn revisao(&self) -> u64 {
        self.revisao
    }
}

fn distancia(c: &Seguidora) -> f64 {
    f64::from(c.olho.distance(c.alvo))
}

#[test]
fn parede_encurta_a_haste_para_o_toque_menos_30() {
    let mut c = Seguidora::default();
    c.atualizar(Vec3::ZERO, &Parede::default());
    assert!(
        (distancia(&c) - 2.0).abs() < 1e-5,
        "livre: distância pedida"
    );
    c.invalidar();
    c.atualizar(
        Vec3::ZERO,
        &Parede {
            a: Some(1.0),
            ..Parede::default()
        },
    );
    assert!((distancia(&c) - 0.7).abs() < 1e-5);
}

#[test]
fn parada_nao_traca_de_novo_e_cena_nova_traca() {
    let mut c = Seguidora::default();
    let mut p = Parede::default();
    c.atualizar(Vec3::ZERO, &p);
    let n = p.tracos.get();
    c.atualizar(Vec3::ZERO, &p);
    assert_eq!(p.tracos.get(), n);
    p.revisao = 1;
    c.atualizar(Vec3::ZERO, &p);
    assert!(p.tracos.get() > n);
}

#[test]
fn acompanha_40_por_cento_so_quando_o_alvo_anda() {
    let mut c = Seguidora::default();
    c.atualizar(Vec3::ZERO, &Parede::default());
    c.atualizar(Vec3::ZERO, &Parede::default());
    assert_eq!(c.giro(), 0.0, "parado não gira");
    let antes = c.olho;
    let pes = Vec3::new(1.0, 0.0, 0.0);
    c.atualizar(pes, &Parede::default());
    let esperado = 0.4 * f64::from(pes.x - antes.x).atan2(f64::from(-antes.z));
    assert!(
        (c.giro() - esperado).abs() < 1e-3,
        "{} {esperado}",
        c.giro()
    );
}

#[test]
fn limites_de_inclinacao_e_zoom() {
    let mut c = Seguidora::default();
    c.inclinar(10.0);
    assert!((c.inclinacao - INCLINACAO_MAXIMA).abs() < 1e-12);
    for _ in 0..500 {
        c.roda(1.0);
    }
    assert!((c.zoom - ZOOM_MAX).abs() < 1e-12);
    assert!((c.haste_pedida() - 27.0).abs() < 1e-9);
    for _ in 0..500 {
        c.roda(-1.0);
    }
    assert!((c.haste_pedida() - 0.2).abs() < 1e-9);
}

#[test]
fn zoom_perto_sobe_o_foco_para_o_peito() {
    let mut c = Seguidora::default();
    c.definir_altura(23.0);
    assert!((c.foco_acima() - 0.23).abs() < 1e-9);
    c.zoom = ZOOM_MIN;
    assert!((c.foco_acima() - 0.23 * 1.8).abs() < 1e-9);
}

#[test]
fn abertura_padrao_e_a_da_janela_de_opcoes_em_qualquer_tela() {
    for aspecto in [0.5, 1.0, 2.2] {
        let c = Seguidora {
            aspecto,
            ..Seguidora::default()
        };
        assert!((c.abertura() - 65_f64.to_radians()).abs() < 1e-9);
    }
}

#[test]
fn espremida_contra_a_parede_ainda_olha_para_a_frente() {
    let mut c = Seguidora::default();
    // Longe da origem, como nos mapas: uma diferença mínima se perderia no f32.
    let pes = Vec3::new(-439.05, -51.13, -2107.49);
    let parede = Parede {
        a: Some(0.1),
        ..Parede::default()
    };
    c.atualizar(pes, &parede);
    assert!(distancia(&c) < 1e-4, "haste toda recolhida");
    let v = c.camera();
    let frente = (v.alvo - v.olho).normalize_or_zero();
    assert!(frente.abs_diff_eq(c.visada(), 1e-3), "{frente}");
}
