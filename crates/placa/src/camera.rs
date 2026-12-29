//! Câmera em Z invertido: perto vale 1, o infinito vale 0 (mais precisão longe em `f32`).
use glam::{Mat4, Vec3};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Camera {
    pub vista_projecao: Mat4,
    pub olho: Vec3,
    /// Segundos, para animações nos shaders.
    pub tempo: f32,
}

/// A opção "ACES" do jogador, com os valores do `optionwnd.js` do cliente anterior. Desligada por padrão.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Tom {
    pub aces: bool,
    pub exposicao: f32,
    pub contraste: f32,
    pub saturacao: f32,
}

impl Default for Tom {
    fn default() -> Self {
        Self {
            aces: false,
            exposicao: 1.45,
            contraste: 1.0,
            saturacao: 1.0,
        }
    }
}

/// O que o shader lê em `@group(0) @binding(0)`.
#[repr(C)]
#[derive(Debug, Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct CameraUniforme {
    vista_projecao: [[f32; 4]; 4],
    olho: [f32; 3],
    tempo: f32,
    tom: [f32; 4],
}

impl Camera {
    /// O cliente mostra a imagem espelhada na horizontal; aqui o espelho já entra na projeção, e os pipelines
    /// contam a frente das faces ao contrário.
    /// `abertura` é o ângulo vertical em radianos; `aspecto` é largura sobre altura.
    #[must_use]
    pub fn olhando(
        olho: Vec3,
        alvo: Vec3,
        abertura: f32,
        aspecto: f32,
        perto: f32,
        tempo: f32,
    ) -> Self {
        let projecao =
            glam::camera::rh::proj::directx::perspective_infinite_reverse(abertura, aspecto, perto);
        let vista = glam::camera::rh::view::look_at_mat4(olho, alvo, Vec3::Y);
        Self {
            vista_projecao: Mat4::from_scale(Vec3::new(-1.0, 1.0, 1.0)) * projecao * vista,
            olho,
            tempo,
        }
    }

    pub(crate) fn uniforme(&self, tom: Tom) -> CameraUniforme {
        CameraUniforme {
            vista_projecao: self.vista_projecao.to_cols_array_2d(),
            olho: self.olho.to_array(),
            tempo: self.tempo,
            tom: [
                f32::from(u8::from(tom.aces)),
                tom.exposicao,
                tom.contraste,
                tom.saturacao,
            ],
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn curva_desligada_por_padrao() {
        let c = Camera::olhando(Vec3::ZERO, Vec3::NEG_Z, 1.0, 1.0, 0.5, 0.0);
        assert_eq!(c.uniforme(Tom::default()).tom[0], 0.0);
        assert_eq!(size_of::<CameraUniforme>(), 96);
    }

    #[test]
    fn z_invertido() {
        let c = Camera::olhando(Vec3::ZERO, Vec3::NEG_Z, 1.0, 2.0, 0.5, 0.0);
        let z = |d: f32| c.vista_projecao.project_point3(Vec3::new(0.0, 0.0, -d)).z;
        assert!((z(0.5) - 1.0).abs() < 1e-5);
        assert!(z(10.0) < z(1.0));
        assert!(z(100_000.0) > 0.0);
    }

    #[test]
    fn cima_e_espelhado_como_no_referencia() {
        let c = Camera::olhando(Vec3::ZERO, Vec3::NEG_Z, 1.0, 1.0, 0.5, 0.0);
        let p = c.vista_projecao.project_point3(Vec3::new(1.0, 2.0, -10.0));
        assert!(p.x < 0.0 && p.y > 0.0);
    }
}
