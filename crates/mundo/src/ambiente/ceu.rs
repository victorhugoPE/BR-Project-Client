//! O céu dinâmico (`sky-dynamic.js`): paleta pela altura do sol, nuvens, estrelas e lua.
use super::{linear, rampas, suave};
use glam::{Mat3, Vec3, Vec4};

pub const RAIO_DA_LUA: f32 = 0.032;
pub const RAIO_DO_SOL: f32 = 0.020;

/// Altura do sol, depois: zênite, horizonte, brilho, nuvem clara, nuvem escura, sol.
const CHAVES: [(f32, [u32; 6]); 8] = [
    (
        -0.40,
        [0x02040b, 0x070c1a, 0x05060c, 0x141a2a, 0x07090f, 0x000000],
    ),
    (
        -0.20,
        [0x050b22, 0x121b38, 0x1a1428, 0x222a42, 0x0c0f1b, 0x000000],
    ),
    (
        -0.09,
        [0x11234f, 0x3d3c5e, 0x9a4a3a, 0x55506a, 0x20223a, 0xff5a20],
    ),
    (
        -0.02,
        [0x21407a, 0xc77a56, 0xff6a30, 0xd8987a, 0x4c4052, 0xff7a30],
    ),
    (
        0.05,
        [0x2d5a9c, 0xeeb282, 0xff9a4a, 0xffd0a4, 0x857684, 0xffb060],
    ),
    (
        0.14,
        [0x3870c0, 0xe6d4bc, 0xffd294, 0xfff1de, 0xa0a3b4, 0xffe0b0],
    ),
    (
        0.32,
        [0x3277cf, 0xb6d4ee, 0xfff3da, 0xffffff, 0xb6c0d2, 0xfff4e0],
    ),
    (
        0.70,
        [0x2869cb, 0xa6cbee, 0xfff8ee, 0xffffff, 0xbcc6d6, 0xfffaf0],
    ),
];
const NUBLADO_DIA: [u32; 5] = [0x7f8a96, 0xa3abb3, 0xb0b4b8, 0x9da3aa, 0x5c636c];
const NUBLADO_NOITE: [u32; 5] = [0x05070b, 0x0b0e14, 0x0d0f14, 0x15181f, 0x07080b];

/// Cores lineares pela altura do sol (e pelo céu nublado).
#[must_use]
pub fn paleta(altura: f32, nublado: f32) -> [Vec3; 6] {
    let mut i = 0;
    while i < CHAVES.len() - 2 && altura > CHAVES[i + 1].0 {
        i += 1;
    }
    let (a, b) = (&CHAVES[i], &CHAVES[i + 1]);
    let t = suave(a.0, b.0, altura);
    let dia = suave(-0.12, 0.08, altura);
    std::array::from_fn(|k| {
        let mut c = linear(a.1[k]).lerp(linear(b.1[k]), t);
        if k < 5 && nublado > 0.0 {
            let n = linear(NUBLADO_NOITE[k]).lerp(linear(NUBLADO_DIA[k]), dia);
            c = c.lerp(n, nublado * 0.92);
        }
        c
    })
}

/// `atmoClouds`: cobertura fixa, ou `None` no modo `auto`.
#[must_use]
pub fn nuvens(nome: &str) -> Option<f32> {
    match nome {
        "limpo" => Some(0.0),
        "poucas" => Some(0.32),
        "muitas" => Some(0.55),
        "nublado" => Some(0.85),
        _ => None,
    }
}

/// Cobertura de nuvens: a escolhida (ou a que passeia, no `auto`), por minutos de céu.
#[must_use]
pub fn cobertura(segundos: f32, nublado: f32, escolhida: Option<f32>) -> f32 {
    let t = segundos / 60.0;
    let quer =
        escolhida.unwrap_or_else(|| 0.40 + 0.20 * (t / 7.3).sin() + 0.08 * (t / 2.1 + 1.3).sin());
    quer.max((nublado * 1.15).min(0.97))
}

/// Cirros: poucos quando se pede céu limpo.
#[must_use]
pub fn cirros(nublado: f32, escolhida: Option<f32>) -> f32 {
    let base = if escolhida == Some(0.0) { 0.35 } else { 0.75 };
    base * (1.0 - nublado)
}

/// Valores do shader do céu, menos o que vem da neblina.
#[derive(Debug, Clone, Copy)]
pub struct Ceu {
    pub cores: [Vec3; 6],
    pub sol: Vec3,
    pub lua: Vec3,
    pub lua_direita: Vec3,
    pub lua_cima: Vec3,
    pub estrelas: Mat3,
    pub desvios_a: Vec4,
    pub desvios_b: Vec4,
    pub desvio_c: [f32; 2],
    pub cobertura: f32,
    pub cirros: f32,
    pub noite: f32,
    pub sol_visivel: f32,
    pub lua_visivel: f32,
    pub lua_fase: f32,
    pub por_do_sol: f32,
    pub nublado: f32,
}

impl Ceu {
    #[must_use]
    pub fn horizonte(&self) -> Vec3 {
        self.cores[1]
    }
}

fn embrulhar(v: f32) -> f32 {
    v - v.floor()
}

/// `segundos`: relógio do céu; `dias_de_jogo`: para a fase da lua.
#[must_use]
pub fn calcular(hora: f32, segundos: f32, nublado: f32, dias_de_jogo: f32) -> Ceu {
    let sol = rampas::sol(hora);
    let lua = rampas::lua(hora);
    let altura = sol.y;
    let inclinacao = rampas::INCLINACAO_DO_SOL.to_radians();
    let polo = Vec3::new(0.0, inclinacao.sin(), inclinacao.cos()).normalize();
    let h = hora.rem_euclid(24.0);
    let angulo = if h >= 6.0 {
        (h - 6.0) * 10.0
    } else {
        180.0 + h * 30.0
    };
    let noite = suave(0.02, -0.16, altura);
    let direita = lua.cross(Vec3::Y);
    let direita = if direita.length_squared() < 1e-6 {
        Vec3::X
    } else {
        direita.normalize()
    };
    let lua_visivel = if rampas::hora_de_lua(hora) {
        suave(-0.02, 0.06, lua.y) * (0.35 + 0.65 * noite) * (1.0 - nublado)
    } else {
        0.0
    };

    let vento = 0.4 + 0.5 * (segundos / 60.0 / 11.0).sin();
    let desvio = |velocidade: f32, a: f32| {
        [
            embrulhar(a.cos() * velocidade * segundos),
            embrulhar(a.sin() * velocidade * segundos),
        ]
    };
    let [a0, a1] = desvio(0.0040, vento);
    let [a2, a3] = desvio(0.0075, vento + 0.55);
    let [b0, b1] = desvio(0.0150, vento - 0.45);
    let [b2, b3] = desvio(0.0006, vento + 0.2);

    Ceu {
        cores: paleta(altura, nublado),
        sol,
        lua,
        lua_direita: direita,
        lua_cima: direita.cross(lua).normalize(),
        estrelas: Mat3::from_axis_angle(polo, -angulo.to_radians()),
        desvios_a: Vec4::new(a0, a1, a2, a3),
        desvios_b: Vec4::new(b0, b1, b2, b3),
        desvio_c: desvio(0.0030, vento + 2.1),
        cobertura: cobertura(segundos, nublado, None),
        cirros: cirros(nublado, None),
        noite,
        sol_visivel: suave(-0.05, 0.02, altura) * (1.0 - nublado),
        lua_visivel,
        lua_fase: 0.18 + 0.64 * (0.5 + 0.5 * (dias_de_jogo / 8.0 * std::f32::consts::TAU).sin()),
        por_do_sol: (-((altura - 0.01) / 0.11).powi(2)).exp(),
        nublado,
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn horizonte_igual_ao_referencia() {
        let c = calcular(12.017, 23.7, 0.0, 0.0);
        assert!((c.horizonte() - Vec3::new(0.3813, 0.5972, 0.8550)).length() < 2e-3);
        assert!((c.cobertura - 0.490).abs() < 3e-3);
        assert!((c.cores[0] - Vec3::new(0.0212, 0.1413, 0.5972)).length() < 2e-3);
        let n = calcular(22.017, 34.3, 0.0, 0.0);
        assert!((n.horizonte() - Vec3::new(0.4865, 0.6584, 0.8347)).length() < 3e-3);
    }
}
