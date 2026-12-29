//! `scene.json` de um mapa e a posição dos objetos já em medidas da cena.
use crate::erro::{Erro, json};
use contratos::medidas::l2_para_cena;
use glam::{Quat, Vec3};
use serde::Deserialize;
use std::f32::consts::TAU;

#[derive(Debug, Clone, Deserialize)]
pub struct Camada {
    pub name: Option<String>,
    pub diffuse: Option<String>,
    pub splat: Option<String>,
    pub uscale: Option<f32>,
    pub vscale: Option<f32>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Agua {
    /// Altura da superfície, L2.
    pub height: f32,
    /// [x0, y0, x1, y1], L2.
    pub rect: [f32; 4],
    pub texture: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Objeto {
    pub mesh: Option<String>,
    pub gltf: Option<String>,
    pub position: Option<[f32; 3]>,
    pub rotation: Option<[f32; 3]>,
    pub scale: Option<[f32; 3]>,
}

fn lado_padrao() -> usize {
    256
}
fn espacamento_padrao() -> f32 {
    128.0
}
fn escala_padrao() -> f32 {
    0.296_875
}

/// Há mapas com `"water": null`.
fn ou_vazio<'de, D: serde::Deserializer<'de>, V: Deserialize<'de> + Default>(
    d: D,
) -> Result<V, D::Error> {
    Option::<V>::deserialize(d).map(Option::unwrap_or_default)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cena {
    pub tile: String,
    #[serde(default)]
    pub origin: [f32; 3],
    #[serde(default = "lado_padrao")]
    pub grid_size: usize,
    #[serde(default = "espacamento_padrao")]
    pub spacing: f32,
    #[serde(default = "escala_padrao")]
    pub height_scale: f32,
    pub heightmap: Option<String>,
    #[serde(default, deserialize_with = "ou_vazio")]
    pub layers: Vec<Camada>,
    #[serde(default, deserialize_with = "ou_vazio")]
    pub water: Vec<Agua>,
    #[serde(default, deserialize_with = "ou_vazio")]
    pub props: Vec<Objeto>,
    pub topology: Option<String>,
    pub terrain_edges: Option<String>,
    pub geodata: Option<String>,
    #[serde(default)]
    pub interior: bool,
}

impl Cena {
    pub fn ler(onde: &str, bytes: &[u8]) -> Result<Self, Erro> {
        let c: Self = json(onde, bytes)?;
        if !(2..=1024).contains(&c.grid_size) || c.spacing.is_nan() || c.spacing <= 0.0 {
            return Err(Erro::formato(onde, "grade do chão inválida"));
        }
        Ok(c)
    }
}

/// Uma colocação de um objeto, em metros, Y para cima.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Instancia {
    pub posicao: Vec3,
    pub giro: Quat,
    pub escala: Vec3,
    /// Posição original, L2 (para o alcance e para as regras).
    pub l2: [f32; 3],
}

impl Instancia {
    /// Mesma conta de `Terrain.ueQuaternion`, `propScale` e `l2ToThree`.
    #[must_use]
    pub fn de(o: &Objeto) -> Option<Self> {
        let l2 = o.position?;
        let [pitch, yaw, roll] = o.rotation.unwrap_or_default().map(|v| v * TAU / 65536.0);
        let [x, y, z] = o.scale.unwrap_or([1.0; 3]);
        Some(Self {
            posicao: l2_para_cena(l2[0], l2[1], l2[2]),
            giro: Quat::from_rotation_y(yaw)
                * Quat::from_rotation_z(pitch)
                * Quat::from_rotation_x(-roll),
            escala: Vec3::new(x, z, y),
            l2,
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn colocacao_como_no_referencia() {
        let o: Objeto = serde_json::from_str(
            r#"{"position":[100,200,300],"rotation":[0,16384,0],"scale":[1,2,3]}"#,
        )
        .unwrap();
        let i = Instancia::de(&o).unwrap();
        assert!((i.posicao - Vec3::new(1.0, 3.0, -2.0)).length() < 1e-5);
        assert_eq!(i.escala, Vec3::new(1.0, 3.0, 2.0));
        assert!((i.giro * Vec3::X - Vec3::NEG_Z).length() < 1e-5);
        assert!(Cena::ler("c", b"{}").is_err());
        let seco = Cena::ler("c", br#"{"tile":"1_1","water":null}"#).unwrap();
        assert!(seco.water.is_empty());
        assert!(Cena::ler("c", br#"{"tile":"1_1","gridSize":100000}"#).is_err());
    }
}
