//! O que as regras perguntam à cena desenhada. Metros, Y para cima.
//! Tudo tem resposta padrão: sem cena, vale a geodata e nada é coberto.
use glam::Vec3;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Toque {
    pub distancia: f32,
    pub ponto: Vec3,
    pub normal: Option<Vec3>,
}

pub trait Cenario {
    /// Altura da malha do terreno em (x, z). Pisos de prédios e objetos são das regras
    /// (`piso_bsp.rs`), que escolhem entre eles e o terreno como o cliente anterior.
    fn altura_desenhada(&self, _x: f64, _y: f64, _z: f64) -> Option<f64> {
        None
    }

    /// Primeiro obstáculo sólido (chão, prédio, pedra; não folhagem, chama nem água).
    fn tracar(&self, _origem: Vec3, _direcao: Vec3, _alcance: f32) -> Option<Toque> {
        None
    }

    /// Masmorra: lá não chega chuva.
    fn interior(&self) -> bool {
        false
    }

    /// Muda quando a geometria carregada muda, para a câmera parada traçar de novo.
    fn revisao(&self) -> u64 {
        0
    }

    /// A cena desenhada tapa todos os `pontos` vistos de `olho`?
    fn encoberto(&self, _olho: Vec3, _pontos: &[Vec3; 3]) -> bool {
        true
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct SemCena;

impl Cenario for SemCena {}
