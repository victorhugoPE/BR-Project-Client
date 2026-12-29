//! Neblina atmosférica (`fog-atmos.js`): densidade cai com a altura, a cor é a do horizonte do céu.
use super::{linear, suave};
use crate::entrada::LuzDoMapa;
use glam::Vec3;

/// A neblina reta de uma masmorra, (cor linear, [começo, fim] em m): a do `light.json`
/// (`worldlight.js`) ou, sem ela, a de `applyInteriorMode`.
#[must_use]
pub fn de_masmorra(l: &LuzDoMapa) -> (Vec3, [f32; 2]) {
    if !l.neblina_ligada {
        return (linear(0x000a_0806), [6.0, 220.0]);
    }
    let [r, g, b] = l.neblina_cor.unwrap_or([128; 3]);
    let cor = linear(u32::from(r) << 16 | u32::from(g) << 8 | u32::from(b));
    let metros = |v: Option<f32>, padrao| v.unwrap_or(padrao) * contratos::medidas::L2_PARA_M;
    (
        cor,
        [
            metros(l.neblina_inicio, 3000.0),
            metros(l.neblina_fim, 8000.0),
        ],
    )
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Modo {
    pub densidade: f32,
    pub queda: f32,
    pub branco: f32,
    pub opacidade_max: f32,
    pub espalhamento: f32,
    /// Metros sem neblina perto da câmera.
    pub limpo: f32,
    /// Quanto da cor de neblina do mapa (`light.json`) entra na do céu.
    pub do_mapa: f32,
}

const fn modo(d: f32, queda: f32, branco: f32, max: f32, esp: f32, limpo: f32, mapa: f32) -> Modo {
    Modo {
        densidade: d,
        queda,
        branco,
        opacidade_max: max,
        espalhamento: esp,
        limpo,
        do_mapa: mapa,
    }
}

const LEVE: Modo = modo(3.0 / 600.0, 0.006, 0.0, 0.97, 0.60, 55.0, 0.60);
const NEVOA: Modo = modo(3.0 / 230.0, 0.033, 0.35, 1.0, 0.45, 20.0, 0.35);
const NOITE: Modo = modo(3.0 / 1300.0, 0.0045, 0.0, 0.97, 0.0, 55.0, 0.35);
const LIMPA: Modo = modo(3.0 / 2600.0, 0.004, 0.0, 0.92, 0.55, 80.0, 0.35);
const DENSA: Modo = modo(3.0 / 75.0, 0.011, 0.55, 1.0, 0.25, 0.0, 0.35);
/// Sem neblina a borda do mundo nunca fecha (m).
const SEM_BORDA: f32 = 1e7;
const CIDADE_LIMPO: f32 = 120.0;
const CIDADE_DENSIDADE: f32 = 0.2;

/// `atmoFogMode`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Escolha {
    #[default]
    Auto,
    Desligada,
    Limpa,
    Leve,
    Neblina,
    Densa,
    /// A neblina reta do `ZoneInfo` do mapa (30 a 150 m), sem atmosfera.
    Original,
}

impl Escolha {
    #[must_use]
    pub fn de(nome: &str) -> Self {
        match nome {
            "desligada" => Self::Desligada,
            "limpa" => Self::Limpa,
            "leve" => Self::Leve,
            "neblina" => Self::Neblina,
            "densa" => Self::Densa,
            "original" => Self::Original,
            _ => Self::Auto,
        }
    }

    /// Para onde a atmosfera caminha nesta hora; `None` onde não há atmosfera.
    #[must_use]
    pub fn alvo(self, hora: f32) -> Option<Modo> {
        match self {
            Self::Auto => Some(automatico(hora)),
            Self::Limpa => Some(LIMPA),
            Self::Leve => Some(LEVE),
            Self::Neblina => Some(NEVOA),
            Self::Densa => Some(DENSA),
            Self::Desligada | Self::Original => None,
        }
    }
}

impl Modo {
    /// Um passo `k` (0 a 1) na direção de `alvo`.
    #[must_use]
    pub fn rumo(self, alvo: Self, k: f32) -> Self {
        let ir = |a: f32, b: f32| a + (b - a) * k;
        Self {
            densidade: ir(self.densidade, alvo.densidade),
            queda: ir(self.queda, alvo.queda),
            branco: ir(self.branco, alvo.branco),
            opacidade_max: ir(self.opacidade_max, alvo.opacidade_max),
            espalhamento: ir(self.espalhamento, alvo.espalhamento),
            limpo: ir(self.limpo, alvo.limpo),
            do_mapa: ir(self.do_mapa, alvo.do_mapa),
        }
    }
}

/// Modo `desligada`: nada some, e a cor (a do mapa na hora) só pinta o pé do céu.
#[must_use]
pub fn desligada(cor: Vec3, base_y: f32) -> Neblina {
    Neblina {
        densidade: 0.0,
        queda: LEVE.queda,
        base_y,
        opacidade_max: 0.0,
        espalhamento: 0.0,
        limpo: 0.0,
        borda: [SEM_BORDA, SEM_BORDA + 1.0],
        cor,
        veu: 0.0,
    }
}

/// O modo `auto`: névoa nos vales de manhã, leve de dia, mais limpo à noite.
#[must_use]
pub fn automatico(hora: f32) -> Modo {
    let h = hora.rem_euclid(24.0);
    let alvorada = suave(4.0, 5.8, h) * (1.0 - suave(7.0, 9.5, h));
    let noite = 1.0 - suave(5.0, 6.5, h) * (1.0 - suave(23.0, 24.0, h));
    let misturar = |n: f32, d: f32, m: f32| {
        let dn = n + (d - n) * (1.0 - noite);
        dn + (m - dn) * alvorada * 0.85
    };
    Modo {
        densidade: misturar(NOITE.densidade, LEVE.densidade, NEVOA.densidade),
        queda: misturar(NOITE.queda, LEVE.queda, NEVOA.queda),
        branco: misturar(NOITE.branco, LEVE.branco, NEVOA.branco),
        opacidade_max: misturar(NOITE.opacidade_max, LEVE.opacidade_max, NEVOA.opacidade_max),
        espalhamento: misturar(NOITE.espalhamento, LEVE.espalhamento, NEVOA.espalhamento),
        limpo: misturar(NOITE.limpo, LEVE.limpo, NEVOA.limpo),
        do_mapa: misturar(NOITE.do_mapa, LEVE.do_mapa, NEVOA.do_mapa),
    }
}

/// O que o shader precisa.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Neblina {
    pub densidade: f32,
    pub queda: f32,
    pub base_y: f32,
    pub opacidade_max: f32,
    pub espalhamento: f32,
    pub limpo: f32,
    /// Onde o mundo some de vez (m).
    pub borda: [f32; 2],
    /// Linear.
    pub cor: Vec3,
    /// Quanto do domo do céu a neblina cobre.
    pub veu: f32,
}

/// `horizonte`: cor do horizonte do céu; `do_mapa`: a da neblina do mapa, linear;
/// `umidade`: 0 seco, perto de 1 na chuva e mais na garoa; `cidade`: 0 fora, 1 dentro.
#[must_use]
pub fn calcular(
    modo: Modo,
    umidade: f32,
    cidade: f32,
    base_y: f32,
    borda: [f32; 2],
    horizonte: Vec3,
    do_mapa: Option<Vec3>,
) -> Neblina {
    let mut m = modo;
    m.densidade *= 1.0 + 2.2 * umidade;
    m.branco = m.branco.max(0.25 * umidade);
    m.espalhamento *= (1.0 - 0.8 * umidade).max(0.0);
    let horizonte = do_mapa.map_or(horizonte, |c| horizonte.lerp(c, m.do_mapa));
    let l = horizonte.dot(Vec3::new(0.2126, 0.7152, 0.0722));
    let claro = Vec3::new(l * 1.08 + 0.02, l * 1.08 + 0.02, l * 1.1 + 0.025);
    let optico = m.densidade / m.queda.max(1e-4);
    Neblina {
        densidade: m.densidade * (1.0 + (CIDADE_DENSIDADE - 1.0) * cidade),
        queda: m.queda,
        base_y,
        opacidade_max: m.opacidade_max,
        espalhamento: m.espalhamento,
        // Na garoa o ar embaça até perto, também na cidade.
        limpo: (m.limpo + (CIDADE_LIMPO.max(m.limpo) - m.limpo) * cidade)
            * (1.0 - 0.32 * umidade).max(0.2),
        borda,
        cor: horizonte.lerp(claro, m.branco),
        veu: (1.0 - (-optico * optico * 0.6).exp()).min(0.97) * (1.0 - cidade),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn igual_ao_referencia_ao_meio_dia() {
        let n = calcular(
            automatico(12.0),
            0.0,
            0.0,
            -35.5,
            [120.0, 200.0],
            Vec3::splat(0.5),
            None,
        );
        assert!((n.densidade - 0.005).abs() < 1e-6);
        assert!((n.queda - 0.006).abs() < 1e-6);
        assert!((n.limpo - 55.0).abs() < 1e-4);
        assert!((n.veu - 0.3408).abs() < 1e-3);
    }

    #[test]
    fn a_cor_do_mapa_entra_como_no_referencia() {
        let com = calcular(
            automatico(12.0),
            0.0,
            0.0,
            0.0,
            [1.0, 2.0],
            Vec3::ZERO,
            Some(Vec3::ONE),
        );
        assert!((com.cor - Vec3::splat(0.6)).length() < 1e-5);
    }

    #[test]
    fn masmorra_le_o_light_json() {
        let l = LuzDoMapa {
            neblina_ligada: true,
            neblina_fim: Some(15000.0),
            ..Default::default()
        };
        let (cor, borda) = de_masmorra(&l);
        assert!((cor.x - 0.2158).abs() < 1e-3);
        assert!((borda[0] - 30.0).abs() < 1e-3 && (borda[1] - 150.0).abs() < 1e-3);
        assert_eq!(de_masmorra(&LuzDoMapa::default()).1, [6.0, 220.0]);
    }

    #[test]
    fn as_22h_ainda_e_leve() {
        assert!((automatico(22.0).densidade - 0.005).abs() < 1e-6);
        assert!(automatico(2.0).densidade < 0.003);
    }
}
