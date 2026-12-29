//! As três câmeras do cliente anterior, sem placa. Profundidade invertida (perto vale 1), sem o espelho do
//! mundo: os palcos do cliente anterior usam uma câmera comum do three.js.
use contratos::saguao::Cenario;
use glam::{Mat4, Vec3, Vec4};

/// `createStage`: deslocamento do 3D (px de projeto) para o vão entre a janela e os botões.
pub const DESLOCAMENTO_DO_PALCO: f32 = 67.0;
pub const DISTANCIA_PADRAO_DA_VITRINE: f32 = 1.25;
pub const DISTANCIA_MINIMA_DA_VITRINE: f32 = 0.55;
pub const DISTANCIA_MAXIMA_DA_VITRINE: f32 = 2.40;
const PERTO: f32 = 0.05;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Enquadre {
    pub vista_projecao: Mat4,
    pub olho: Vec3,
}

impl Enquadre {
    fn olhando(olho: Vec3, alvo: Vec3, abertura_graus: f32, aspecto: f32) -> Self {
        let projecao = glam::camera::rh::proj::directx::perspective_infinite_reverse(
            abertura_graus.to_radians(),
            aspecto,
            PERTO,
        );
        let vista = glam::camera::rh::view::look_at_mat4(olho, alvo, Vec3::Y);
        Self {
            vista_projecao: projecao * vista,
            olho,
        }
    }

    /// Ponto da cena em pontos CSS de uma tela `largura` x `altura`.
    #[must_use]
    pub fn na_tela(&self, p: Vec3, largura: f32, altura: f32) -> [f32; 2] {
        let n = self.vista_projecao.project_point3(p);
        [(n.x * 0.5 + 0.5) * largura, (-n.y * 0.5 + 0.5) * altura]
    }
}

/// `--cs-s`: as janelas são desenhadas em 1100x620 e encolhem em telas menores.
#[must_use]
pub fn escala_do_palco(largura: f32, altura: f32) -> f32 {
    (largura / 1100.0).min(altura / 620.0).clamp(0.5, 1.15)
}

/// `frame()` e `layout()` do `createStage`. `aproximacao`: 0 corpo inteiro, 1 busto.
#[must_use]
pub fn palco(altura_m: f32, aproximacao: f32, largura: f32, altura: f32) -> Enquadre {
    const INCLINACAO: f32 = 0.22;
    let t = 15.0_f32.to_radians().tan();
    let longe = altura_m / (1.12 * t);
    let alvo_longe = altura_m / 2.0 - 0.18 * longe * t;
    let d = longe * (1.0 + (0.38 - 1.0) * aproximacao);
    let alvo = alvo_longe + (altura_m * 0.78 - alvo_longe) * aproximacao;
    let olho = Vec3::new(0.0, alvo + d * INCLINACAO.sin(), d * INCLINACAO.cos());
    let mut e = Enquadre::olhando(olho, Vec3::Y * alvo, 30.0, largura / altura);
    // `setViewOffset(w, h, -67 s, ...)`: a imagem anda 67 s pontos para a direita.
    let dx = 2.0 * DESLOCAMENTO_DO_PALCO * escala_do_palco(largura, altura) / largura;
    e.vista_projecao = Mat4::from_translation(Vec3::new(dx, 0.0, 0.0)) * e.vista_projecao;
    e
}

/// `setZoom` da vitrine: aproximando, a mira sobe do meio do corpo ao busto.
#[must_use]
pub fn vitrine(altura_m: f32, distancia: f32, aspecto: f32) -> Enquadre {
    let d = distancia.clamp(DISTANCIA_MINIMA_DA_VITRINE, DISTANCIA_MAXIMA_DA_VITRINE);
    let t = ((DISTANCIA_PADRAO_DA_VITRINE - d)
        / (DISTANCIA_PADRAO_DA_VITRINE - DISTANCIA_MINIMA_DA_VITRINE))
        .clamp(0.0, 1.0);
    let alvo = altura_m * (0.50 + 0.24 * t);
    Enquadre::olhando(Vec3::new(0.0, alvo, d), Vec3::Y * alvo, 32.0, aspecto)
}

/// `_snap` do retrato: rosto e começo dos ombros, a partir do osso da cabeça.
#[must_use]
pub fn retrato(cabeca: Vec3, altura_m: f32, aspecto: f32) -> Enquadre {
    let escala = altura_m / 0.45;
    let alvo = cabeca + Vec3::Y * (0.012 * escala);
    Enquadre::olhando(alvo + Vec3::Z * (0.16 * escala), alvo, 32.0, aspecto)
}

/// A câmera da paisagem, só com o pedaço da imagem que está na tela. `None`: números que não dão uma câmera.
#[must_use]
pub fn cenario(c: &Cenario) -> Option<Enquadre> {
    let [largura, altura, meio_x, meio_y] = c.recorte;
    let olho = Vec3::from_array(c.olho);
    let numeros = [
        c.inclinacao,
        c.tan,
        c.aspecto,
        largura,
        altura,
        meio_x,
        meio_y,
    ];
    if !olho.is_finite()
        || numeros.iter().any(|v| !v.is_finite())
        || [c.tan, c.aspecto, largura, altura]
            .iter()
            .any(|&v| v <= 0.0)
    {
        return None;
    }
    let frente = Vec3::new(0.0, c.inclinacao.sin(), -c.inclinacao.cos());
    let vista = glam::camera::rh::view::look_at_mat4(olho, olho + frente, Vec3::Y);
    // Profundidade infinita invertida, como `perspective_infinite_reverse`, ampliada e deslocada para o recorte.
    let projecao = Mat4::from_cols(
        Vec4::new(1.0 / (c.tan * c.aspecto * largura), 0.0, 0.0, 0.0),
        Vec4::new(0.0, 1.0 / (c.tan * altura), 0.0, 0.0),
        Vec4::new(
            (2.0 * meio_x - 1.0) / largura,
            (1.0 - 2.0 * meio_y) / altura,
            0.0,
            -1.0,
        ),
        Vec4::new(0.0, 0.0, PERTO, 0.0),
    );
    Some(Enquadre {
        vista_projecao: projecao * vista,
        olho,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    fn praca(recorte: [f32; 4]) -> Cenario {
        Cenario {
            olho: [-0.1, 0.27, 1.3],
            inclinacao: 0.03,
            tan: 20.0_f32.to_radians().tan(),
            aspecto: 16.0 / 9.0,
            recorte,
            sol: [-0.5, 0.8, -0.3],
            tarde: 0.0,
            noite: 0.0,
        }
    }

    #[test]
    fn imagem_inteira_e_a_camera_comum() {
        let e = cenario(&praca([1.0, 1.0, 0.5, 0.5])).unwrap();
        let olho = Vec3::new(-0.1, 0.27, 1.3);
        let frente = Vec3::new(0.0, 0.03_f32.sin(), -0.03_f32.cos());
        let igual = Enquadre::olhando(olho, olho + frente, 40.0, 16.0 / 9.0);
        for p in [
            Vec3::ZERO,
            Vec3::new(0.2, 0.4, 0.1),
            Vec3::new(-1.0, 0.0, -3.0),
        ] {
            let (a, b) = (e.na_tela(p, 1600.0, 900.0), igual.na_tela(p, 1600.0, 900.0));
            assert!(
                (a[0] - b[0]).abs() < 0.01 && (a[1] - b[1]).abs() < 0.01,
                "{a:?} {b:?}"
            );
        }
    }

    #[test]
    fn os_pes_ficam_no_mesmo_ponto_da_imagem_em_qualquer_recorte() {
        let pe = |r| cenario(&praca(r)).unwrap().na_tela(Vec3::ZERO, 1.0, 1.0);
        let inteira = pe([1.0, 1.0, 0.5, 0.5]);
        for r in [[0.8, 0.6, 0.55, 0.6], [0.4, 1.0, 0.5, 0.5]] {
            let p = pe(r);
            // da tela de volta para a imagem
            let volta = [(p[0] - 0.5) * r[0] + r[2], (p[1] - 0.5) * r[1] + r[3]];
            assert!((volta[0] - inteira[0]).abs() < 1e-4 && (volta[1] - inteira[1]).abs() < 1e-4);
        }
    }

    #[test]
    fn numero_ruim_nao_vira_camera() {
        assert!(cenario(&praca([0.0, 1.0, 0.5, 0.5])).is_none());
        assert!(cenario(&praca([f32::NAN, 1.0, 0.5, 0.5])).is_none());
    }

    #[test]
    fn palco_enquadra_como_o_referencia() {
        let (w, h) = (1280.0, 720.0);
        let e = palco(0.45, 0.0, w, h);
        let s = escala_do_palco(w, h);
        let meio = e.na_tela(Vec3::Y * 0.225, w, h);
        assert!((meio[0] - (w / 2.0 + 67.0 * s)).abs() < 0.5);
        // "corpo ocupando ~56% da altura, com o centro a 41% do topo"
        let (pes, topo) = (e.na_tela(Vec3::ZERO, w, h), e.na_tela(Vec3::Y * 0.45, w, h));
        assert!(((pes[1] - topo[1]) / h - 0.56).abs() < 0.04);
        assert!((meio[1] / h - 0.41).abs() < 0.03);
    }

    #[test]
    fn aproximar_chega_no_busto() {
        let de_longe = palco(0.45, 0.0, 915.0, 412.0);
        let de_perto = palco(0.45, 1.0, 915.0, 412.0);
        assert!(de_perto.olho.z < de_longe.olho.z * 0.4);
        assert_eq!(vitrine(0.45, 9.0, 0.7).olho.z, DISTANCIA_MAXIMA_DA_VITRINE);
        let perto = vitrine(0.45, 0.55, 0.7);
        assert!((perto.olho.y - 0.45 * 0.74).abs() < 1e-5);
    }

    #[test]
    fn a_direita_fica_a_direita() {
        let e = vitrine(0.45, 1.25, 1.0);
        assert!(e.vista_projecao.project_point3(Vec3::new(0.1, 0.2, 0.0)).x > 0.0);
    }
}
