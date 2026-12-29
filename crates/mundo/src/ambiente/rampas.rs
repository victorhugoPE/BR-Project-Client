//! Rampas do `timeenv.json` e os caminhos do sol e da lua (`timeenv.js`).
use glam::Vec3;
use serde::Deserialize;
use std::collections::HashMap;

pub const INCLINACAO_DO_SOL: f32 = 30.0;

#[derive(Debug, Deserialize)]
struct Rampa {
    stops: Vec<Vec<f32>>,
}

#[derive(Debug, Deserialize)]
struct TipoDeCeu {
    ramps: HashMap<String, Rampa>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ambientes {
    env_types: Vec<TipoDeCeu>,
    /// 0 comum; 1 e 2 os dos Sete Selos.
    #[serde(skip)]
    atual: usize,
}

impl Ambientes {
    pub fn ler(bytes: &[u8]) -> Result<Self, serde_json::Error> {
        serde_json::from_slice(bytes)
    }

    /// `setEnvType`: um tipo que não existe vira o comum.
    pub fn definir_tipo(&mut self, tipo: usize) {
        self.atual = if tipo < self.env_types.len() { tipo } else { 0 };
    }

    fn rampa(&self, nome: &str) -> Option<&Rampa> {
        self.env_types.get(self.atual)?.ramps.get(nome)
    }

    /// Meio-dia do céu comum, a referência do visual aprovado em qualquer tipo.
    #[must_use]
    pub fn cor_de_referencia(&self, nome: &str) -> Vec3 {
        let r = self.env_types.first().and_then(|t| t.ramps.get(nome));
        r.map_or(Vec3::ONE, |r| {
            Vec3::from_array(avaliar(&r.stops, 12.0)) / 255.0
        })
    }

    /// [`Self::cor_de_referencia`] de uma rampa em HSV.
    #[must_use]
    pub fn luz_de_referencia(&self, nome: &str) -> Vec3 {
        let r = self.env_types.first().and_then(|t| t.ramps.get(nome));
        r.map_or(Vec3::ONE, |r| {
            let [h, s, v] = avaliar(&r.stops, 12.0);
            hsv_ue2(h, s, v)
        })
    }

    /// Cor 0..1 (em gama); branco se a rampa falta.
    #[must_use]
    pub fn cor(&self, nome: &str, hora: f32) -> Vec3 {
        self.rampa(nome).map_or(Vec3::ONE, |r| {
            let v = avaliar(&r.stops, hora);
            Vec3::from_array(v) / 255.0
        })
    }

    /// Rampa em HSV do UE2.
    #[must_use]
    pub fn luz(&self, nome: &str, hora: f32) -> Vec3 {
        self.rampa(nome).map_or(Vec3::ONE, |r| {
            let [h, s, v] = avaliar(&r.stops, hora);
            hsv_ue2(h, s, v)
        })
    }

    #[must_use]
    pub fn escala(&self, nome: &str, hora: f32) -> f32 {
        self.rampa(nome).map_or(1.0, |r| avaliar(&r.stops, hora)[0])
    }
}

/// Interpola entre paradas `[hora, a, b, c]`; fora das pontas vale a ponta.
fn avaliar(paradas: &[Vec<f32>], hora: f32) -> [f32; 3] {
    let valor = |p: &Vec<f32>| {
        let mut v = [0.0; 3];
        for (d, o) in v.iter_mut().zip(p.iter().skip(1)) {
            *d = *o;
        }
        v
    };
    let k = paradas.partition_point(|p| p.first().is_some_and(|t| *t < hora));
    match (
        k.checked_sub(1).and_then(|i| paradas.get(i)),
        paradas.get(k),
    ) {
        (Some(a), Some(b)) => {
            let (ta, tb) = (a[0], b[0]);
            let t = (hora - ta) / (tb - ta).max(1e-6);
            let (a, b) = (valor(a), valor(b));
            std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t)
        }
        (None, Some(p)) | (Some(p), None) => valor(p),
        (None, None) => [0.0; 3],
    }
}

/// `FGetHSV` do UE2 (saturação ao contrário), 0..1.
#[must_use]
pub fn hsv_ue2(matiz: f32, saturacao: f32, brilho: f32) -> Vec3 {
    let b = brilho * 1.4 / 255.0;
    let v = ((b * 0.7) / (0.01 + b.max(0.0).sqrt())).clamp(0.0, 1.0);
    let puro = if matiz < 86.0 {
        Vec3::new((85.0 - matiz) / 85.0, matiz / 85.0, 0.0)
    } else if matiz < 171.0 {
        Vec3::new(0.0, (170.0 - matiz) / 85.0, (matiz - 85.0) / 85.0)
    } else {
        Vec3::new((matiz - 170.0) / 85.0, 0.0, (255.0 - matiz) / 84.0)
    };
    (puro + (saturacao / 255.0) * (Vec3::ONE - puro)) * v
}

#[must_use]
pub fn hora_valida(h: f32) -> f32 {
    h.rem_euclid(24.0)
}

/// Direção (cena) a `graus` do nascer, num plano inclinado para o sul.
fn caminho(graus: f32) -> Vec3 {
    let (a, s) = (graus.to_radians(), INCLINACAO_DO_SOL.to_radians());
    // L2 (leste, sul, cima) -> cena (x, z, -y).
    Vec3::new(a.cos(), a.sin() * s.cos(), -a.sin() * s.sin())
}

/// Nasce às 6, alto às 15, se põe às 24.
#[must_use]
pub fn sol(hora: f32) -> Vec3 {
    let h = hora_valida(hora);
    caminho(if h >= 6.0 { h - 6.0 } else { h + 18.0 } * 10.0)
}

/// Nasce à 0, alta às 3, se põe às 6.
#[must_use]
pub fn lua(hora: f32) -> Vec3 {
    caminho(hora_valida(hora) * 30.0)
}

#[must_use]
pub fn hora_de_lua(hora: f32) -> bool {
    hora_valida(hora) < 6.0
}

/// Variante de luz gravada atual, a próxima e quanto da próxima já entrou.
#[must_use]
pub fn luz_gravada(hora: f32) -> (u8, u8, f32) {
    let h = hora_valida(hora);
    let atual = (h / 3.0).floor().min(7.0);
    let k = ((h - atual * 3.0 - 2.5) / 0.5).clamp(0.0, 1.0);
    let atual = atual as u8;
    (atual, (atual + 1) % 8, k * k * (3.0 - 2.0 * k))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn rampa_como_no_referencia() {
        let a = Ambientes::ler(
            br#"{"envTypes":[{"envType":0,"ramps":{"C":{"kind":"color","stops":[[6,0,0,0],[8,255,0,0]]}}}]}"#,
        )
        .unwrap();
        assert_eq!(a.cor("C", 2.0), Vec3::ZERO);
        assert!((a.cor("C", 7.0).x - 0.5).abs() < 1e-5);
        assert_eq!(a.cor("C", 23.0), Vec3::X);
        assert_eq!(a.cor("nao", 1.0), Vec3::ONE);
    }

    #[test]
    fn sol_e_lua_iguais_ao_referencia() {
        // Valores lidos do cliente anterior em execução (hora 12,02 e 22,02).
        assert!((sol(12.017) - Vec3::new(0.4974, 0.7513, -0.4338)).length() < 1e-3);
        assert!((sol(22.017) - Vec3::new(-0.9407, 0.2937, -0.1696)).length() < 1e-3);
        assert!(lua(3.0).y > 0.8);
    }

    #[test]
    fn faixas_da_luz_gravada() {
        assert_eq!(luz_gravada(12.0), (4, 5, 0.0));
        assert_eq!(luz_gravada(22.0), (7, 0, 0.0));
        let (a, b, t) = luz_gravada(14.75);
        assert_eq!((a, b), (4, 5));
        assert!((t - 0.5).abs() < 1e-5);
    }
}
