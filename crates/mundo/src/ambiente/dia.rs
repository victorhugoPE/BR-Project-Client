//! Luzes da cena pela hora: o meio-dia é o visual aprovado; cada rampa entra como razão sobre ele.
use super::linear;
use super::rampas::{self, Ambientes};
use glam::Vec3;

/// Ângulo mínimo do sol para a luz (não para o céu).
const ALTURA_MINIMA: f32 = 0.173_648_18;
/// Com o céu fechado o sol quase some e a luz que sobra é mais fria.
const CHUVA_LUZ: f32 = 0.42;
const CHUVA_AMBIENTE: Vec3 = Vec3::new(0.74, 0.79, 0.86);
/// De noite já não há o que tirar: a chuva escureceria o que se precisa ver.
const CHUVA_DE_NOITE: f32 = 0.15;

/// Luzes já multiplicadas pela intensidade, em linear.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Luzes {
    pub ambiente: Vec3,
    pub hemisferio_ceu: Vec3,
    pub hemisferio_chao: Vec3,
    pub sol: Vec3,
    /// Para onde está o sol (ou a lua).
    pub sol_dir: Vec3,
    /// Fator da noite para as luzes feitas à mão (folhas, piso das casas).
    pub tinta: Vec3,
}

fn razao(cor: Vec3, meio_dia: Vec3) -> Vec3 {
    Vec3::from_array(std::array::from_fn(|i| {
        let v = if meio_dia[i] > 1e-4 {
            cor[i] / meio_dia[i]
        } else {
            1.0
        };
        v.max(0.0).powf(2.2).min(1.0)
    }))
}

/// Quanto a hora escurece a neblina do mapa (`HazeringColor`).
#[must_use]
pub fn fator_da_neblina(env: Option<&Ambientes>, hora: f32) -> Vec3 {
    env.map_or(Vec3::ONE, |e| {
        razao(
            e.cor("HazeringColor", hora),
            e.cor_de_referencia("HazeringColor"),
        )
    })
}

/// Quanto da luz das folhas fica de noite: as rampas do original as deixam mais claras que o chão.
const FOLHAS_DE_NOITE: f32 = 0.42;

/// Como o `luar` do `comum.wgsl`, para a neblina, que não passa por ele.
#[must_use]
pub fn luar(cor: Vec3, noite: f32) -> Vec3 {
    let l = cor.dot(Vec3::new(0.2126, 0.7152, 0.0722));
    let t = ((l - 0.08) / 0.27).clamp(0.0, 1.0);
    let quanto = noite * (0.55 + (0.15 - 0.55) * t * t * (3.0 - 2.0 * t));
    cor.lerp(l * Vec3::new(0.62, 1.0, 1.85), quanto)
}

/// Menos luz do céu e a mesma lua: as sombras fecham e o que ela toca aparece.
const CEU_DE_NOITE: f32 = 0.62;

/// As luzes do original com `noite` (0 a 1) de escuro nosso.
#[must_use]
pub fn anoitecer(l: Luzes, noite: f32) -> Luzes {
    let rumo = |k: f32| 1.0 + (k - 1.0) * noite;
    Luzes {
        ambiente: l.ambiente * rumo(CEU_DE_NOITE),
        hemisferio_ceu: l.hemisferio_ceu * rumo(CEU_DE_NOITE),
        hemisferio_chao: l.hemisferio_chao * rumo(CEU_DE_NOITE),
        tinta: l.tinta * rumo(FOLHAS_DE_NOITE),
        ..l
    }
}

/// Cor da luz ambiente onde o `light.json` não traz a do mapa.
const AMBIENTE: u32 = 0x00dd_e3ed;

#[must_use]
pub fn luzes(env: Option<&Ambientes>, do_mapa: Option<Vec3>, hora: f32, chuva: f32) -> Luzes {
    let chuva = chuva * (1.0 + (CHUVA_DE_NOITE - 1.0) * super::lampadas::noite(hora));
    let fator = |nome: &str| {
        env.map_or(Vec3::ONE, |e| {
            razao(e.cor(nome, hora), e.cor_de_referencia(nome))
        })
    };
    let amb = fator("StaticMeshAmbient");
    let hemi = fator("TerrainAmbient");
    let sol_f = env.map_or(Vec3::ONE, |e| {
        razao(
            e.luz("HSVStaticMeshLight", hora),
            e.luz_de_referencia("HSVStaticMeshLight"),
        )
    });
    let molhado = Vec3::ONE.lerp(CHUVA_AMBIENTE, chuva);
    let luz = 1.0 + (CHUVA_LUZ - 1.0) * chuva;
    let mut dir = if rampas::hora_de_lua(hora) {
        rampas::lua(hora)
    } else {
        rampas::sol(hora)
    };
    if dir.y < ALTURA_MINIMA {
        let plano = dir.x.hypot(dir.z).max(1e-6);
        let k = (1.0 - ALTURA_MINIMA * ALTURA_MINIMA).sqrt() / plano;
        dir = Vec3::new(dir.x * k, ALTURA_MINIMA, dir.z * k);
    }
    Luzes {
        ambiente: do_mapa.unwrap_or_else(|| linear(AMBIENTE)) * 1.15 * amb * molhado,
        hemisferio_ceu: linear(0x00e4_edfc) * 1.10 * hemi * molhado,
        hemisferio_chao: linear(0x0090_8575) * 1.10 * hemi * molhado,
        sol: linear(0x00ff_f2dc) * 1.65 * sol_f * luz,
        sol_dir: dir,
        tinta: amb,
    }
}

/// Masmorra (`applyInteriorMode`): sem sol nem hora. A ambiente quente de lá não vale no jogo:
/// o `light.json` chega depois e põe a do mapa (ou a de fora) por cima (`worldlight.js`).
#[must_use]
pub fn masmorra(do_mapa: Option<Vec3>) -> Luzes {
    Luzes {
        ambiente: do_mapa.unwrap_or_else(|| linear(AMBIENTE)) * 1.15,
        hemisferio_ceu: linear(0x005a_4630) * 1.7,
        hemisferio_chao: linear(0x001a_140e) * 1.7,
        sol: Vec3::ZERO,
        sol_dir: Vec3::Y,
        tinta: Vec3::ONE,
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn o_ceu_dos_sete_selos_escurece_em_razao_do_comum() -> Result<(), serde_json::Error> {
        let mut e = Ambientes::ler(
            br#"{"envTypes":[{"ramps":{"StaticMeshAmbient":{"stops":[[0,200,200,200]]}}},
                {"ramps":{"StaticMeshAmbient":{"stops":[[0,100,100,100]]}}}]}"#,
        )?;
        let tinta = |e: &Ambientes| luzes(Some(e), None, 12.0, 0.0).tinta.x;
        assert!((tinta(&e) - 1.0).abs() < 1e-5);
        e.definir_tipo(1);
        assert!((tinta(&e) - 0.5f32.powf(2.2)).abs() < 1e-4);
        e.definir_tipo(9);
        assert!((tinta(&e) - 1.0).abs() < 1e-5, "tipo que não existe");
        Ok(())
    }

    #[test]
    fn meio_dia_sem_rampas_e_o_visual_base() {
        let l = luzes(None, None, 12.0, 0.0);
        assert!((l.ambiente - Vec3::new(0.8315, 0.8834, 0.9739)).length() < 1e-3);
        assert!((l.sol - Vec3::new(1.65, 1.4651, 1.1809)).length() < 1e-3);
        assert_eq!(l.tinta, Vec3::ONE);
    }

    #[test]
    fn a_masmorra_usa_a_ambiente_de_fora_ou_a_do_mapa() {
        let fora = luzes(None, None, 12.0, 0.0).ambiente;
        assert_eq!(masmorra(None).ambiente, fora);
        assert!((masmorra(Some(Vec3::splat(0.2))).ambiente.x - 0.23).abs() < 1e-6);
    }

    #[test]
    fn o_luar_tira_a_cor_e_guarda_o_brilho() {
        let verde = Vec3::new(0.01, 0.06, 0.01);
        assert_eq!(luar(verde, 0.0), verde, "de dia não muda");
        let l = |c: Vec3| c.dot(Vec3::new(0.2126, 0.7152, 0.0722));
        let v = luar(verde, 1.0);
        assert!((l(v) / l(verde) - 1.0).abs() < 0.02);
        assert!(v.y / v.x < 4.0 && v.z > verde.z);
        let vela = Vec3::new(0.9, 0.5, 0.2);
        assert!((luar(vela, 1.0) - vela).length() < 0.25, "a luz acesa fica");
    }

    #[test]
    fn razao_nunca_passa_de_um() {
        let r = razao(Vec3::new(0.2, 0.9, 0.5), Vec3::new(0.4, 0.3, 0.5));
        assert!((r.x - 0.5f32.powf(2.2)).abs() < 1e-5);
        assert_eq!((r.y, r.z), (1.0, 1.0));
    }
}
