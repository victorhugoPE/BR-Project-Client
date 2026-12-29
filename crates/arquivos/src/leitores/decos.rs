//! `decolayers.json` + `decolayers.bin`: grama e enfeites por densidade (`editor/world/js/decolayers.js`).
use crate::erro::{Erro, json};
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CamadaDeco {
    pub static_mesh: Option<String>,
    pub gltf: String,
    pub density_offset: usize,
    pub density_multiplier: [f32; 2],
    pub max_per_quad: u32,
    pub scale_multiplier: [[f32; 2]; 3],
    pub fadeout_radius: [f32; 2],
    pub seed: i64,
    #[serde(default)]
    pub random_yaw: bool,
    #[serde(default)]
    pub align_to_terrain: bool,
    #[serde(default)]
    pub show_on_invisible_terrain: bool,
    #[serde(default)]
    pub draw_order: i32,
}

#[derive(Debug, Clone, Deserialize)]
struct Densidade {
    file: Option<String>,
    format: String,
    width: usize,
    height: usize,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Terreno {
    pub location: [f32; 3],
    pub scale: [f32; 3],
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Decos {
    format: String,
    pub grid_size: usize,
    density: Densidade,
    pub terrain: Terreno,
    pub layers: Vec<CamadaDeco>,
}

impl Decos {
    pub fn ler(onde: &str, bytes: &[u8]) -> Result<Self, Erro> {
        let d: Self = json(onde, bytes)?;
        let g = d.grid_size;
        if d.format != "elbera-decolayers-v1"
            || !(1..=1024).contains(&g)
            || d.density.width != g
            || d.density.height != g
            || d.density.format != "r8"
        {
            return Err(Erro::formato(onde, "plano de densidade inválido"));
        }
        Ok(d)
    }

    #[must_use]
    pub fn arquivo_de_densidade(&self) -> &str {
        self.density.file.as_deref().unwrap_or("decolayers.bin")
    }

    pub fn conferir_densidade(&self, onde: &str, bytes: usize) -> Result<(), Erro> {
        let area = self.grid_size * self.grid_size;
        let cabe = |c: &CamadaDeco| {
            c.density_offset
                .checked_add(area)
                .is_some_and(|f| f <= bytes)
        };
        if self.layers.iter().all(cabe) {
            Ok(())
        } else {
            Err(Erro::formato(onde, "densidade fora do arquivo"))
        }
    }
}
