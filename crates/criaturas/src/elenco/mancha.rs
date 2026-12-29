//! O declive do chão sob a mancha dos pés: ela deita nele, e o terreno não a corta em linha reta.
use super::Elenco;
use glam::{Vec2, Vec3};

/// A quanto dos pés se mede o chão: dois degraus de escada viram uma rampa só.
const AMOSTRA_M: f32 = 0.25;
/// Mais íngreme que isto é parede, beirada ou vão, não o chão em que se pisa.
const DECLIVE_MAXIMO: f32 = 1.2;
/// Quem não andou isto não mede de novo...
const ANDOU_M: f32 = 0.05;
/// ...a não ser de tempos em tempos: o piso dos prédios chega depois do ser.
const MEDIR_A_CADA_S: f32 = 1.0;
const DEITA_POR_S: f32 = 12.0;

#[derive(Debug, Clone, Copy, Default)]
pub struct Mancha {
    /// Quanto o chão sobe por metro em x e em z.
    pub declive: Vec2,
    alvo: Vec2,
    /// Onde e há quanto tempo mediu.
    medida: Option<(Vec3, f32)>,
}

/// Subida por metro num eixo, pelos vizinhos que são o mesmo chão dos pés.
fn subida(antes: Option<f32>, depois: Option<f32>) -> f32 {
    let vale = |d: &f32| d.abs() <= DECLIVE_MAXIMO * AMOSTRA_M;
    match (antes.filter(vale), depois.filter(vale)) {
        (Some(a), Some(b)) => (b - a) / (2.0 * AMOSTRA_M),
        (Some(a), None) => -a / AMOSTRA_M,
        (None, Some(b)) => b / AMOSTRA_M,
        (None, None) => 0.0,
    }
}

impl Mancha {
    /// `altura`: o chão em (x, z) de quem está na altura y.
    pub fn deitar(&mut self, pes: Vec3, dt: f32, altura: impl Fn(Vec3) -> Option<f32>) {
        let velha = match &mut self.medida {
            Some((onde, ha)) => {
                *ha += dt;
                *ha >= MEDIR_A_CADA_S || onde.distance_squared(pes) > ANDOU_M * ANDOU_M
            }
            None => true,
        };
        if velha {
            let em = |x: f32, z: f32| {
                let p = pes + Vec3::new(x, 0.0, z) * AMOSTRA_M;
                altura(p).map(|y| y - pes.y)
            };
            self.alvo = Vec2::new(
                subida(em(-1.0, 0.0), em(1.0, 0.0)),
                subida(em(0.0, -1.0), em(0.0, 1.0)),
            );
            if self.medida.is_none() {
                self.declive = self.alvo;
            }
            self.medida = Some((pes, 0.0));
        }
        let k = 1.0 - (-DEITA_POR_S * dt).exp();
        self.declive += (self.alvo - self.declive) * k;
    }
}

impl Elenco {
    /// Antes de [`Elenco::atualizar`]: deita a mancha de quem estava à vista.
    pub fn deitar_manchas(&mut self, dt: f32, altura: impl Fn(Vec3) -> Option<f32>) {
        for v in self.seres.values_mut() {
            if v.presente && !v.fora && !v.ser.escondido {
                v.mancha.deitar(v.ser.pes, dt, &altura);
            }
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    const DT: f32 = 1.0 / 60.0;

    fn deitada(pes: Vec3, chao: impl Fn(Vec3) -> Option<f32>) -> Vec2 {
        let mut m = Mancha::default();
        m.deitar(pes, DT, chao);
        m.declive
    }

    #[test]
    fn deita_na_encosta() {
        let d = deitada(Vec3::ZERO, |p| Some(0.5 * p.x - 0.2 * p.z));
        assert!(d.distance(Vec2::new(0.5, -0.2)) < 1e-4, "{d}");
        assert_eq!(deitada(Vec3::ZERO, |_| Some(0.0)), Vec2::ZERO);
        assert_eq!(deitada(Vec3::ZERO, |_| None), Vec2::ZERO);
    }

    #[test]
    fn beirada_de_ponte_e_parede_nao_viram_ladeira() {
        // Vão de 6 m para +x, ponte que sobe 0,1 por metro.
        let ponte = |p: Vec3| Some(if p.x > 0.1 { -6.0 } else { 0.1 * p.x });
        assert!((deitada(Vec3::ZERO, ponte).x - 0.1).abs() < 1e-4);
        // Ponte estreita: vão dos dois lados.
        let viga = |p: Vec3| Some(if p.x.abs() > 0.1 { -6.0 } else { 0.0 });
        assert_eq!(deitada(Vec3::ZERO, viga), Vec2::ZERO);
    }

    #[test]
    fn escada_muda_devagar_e_sem_tranco() {
        // Degraus de 8 cm a cada 16 cm: a rampa é 0,5.
        let escada = |p: Vec3| Some((p.x / 0.16).floor() * 0.08);
        let mut m = Mancha::default();
        let mut antes: Option<f32> = None;
        for i in 0..240 {
            let x = i as f32 * 2.0 * DT;
            let pes = Vec3::new(x, escada(Vec3::X * x).unwrap_or(0.0), 0.0);
            m.deitar(pes, DT, escada);
            if let Some(a) = antes {
                assert!((m.declive.x - a).abs() < 0.05, "{i}");
            }
            if i > 60 {
                assert!((0.3..0.7).contains(&m.declive.x), "{i}: {}", m.declive.x);
            }
            antes = Some(m.declive.x);
        }
    }

    #[test]
    fn parado_nao_mede_a_cada_quadro() {
        let vezes = std::cell::Cell::new(0);
        let mut m = Mancha::default();
        for _ in 0..60 {
            m.deitar(Vec3::ZERO, DT, |_| {
                vezes.set(vezes.get() + 1);
                Some(0.0)
            });
        }
        assert!(vezes.get() <= 8, "{}", vezes.get());
    }
}
