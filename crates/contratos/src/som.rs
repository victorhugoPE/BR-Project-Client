//! O que o motor (num Worker) manda a página tocar: não há áudio dentro de Worker.
//! Posições em metros da cena. A página resolve o nome do som pelo `/audio/manifest.json`.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Canal {
    Music,
    Sfx,
    Ambient,
    Ui,
    Voice,
}

/// Volumes já com o mudo aplicado, 0 a 1.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Volumes {
    pub master: f32,
    pub music: f32,
    pub sfx: f32,
    pub ambient: f32,
    pub ui: f32,
    pub voice: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "c", rename_all = "camelCase")]
pub enum Comando {
    Volumes {
        volumes: Volumes,
    },
    /// A câmera: quem ouve.
    Ouvinte {
        pos: [f32; 3],
        frente: [f32; 3],
        cima: [f32; 3],
    },
    /// `ganho` é `volume/255`; `alcance` é o `maxDistance` do panner linear. Sem `pos`, toca em 2D.
    Tocar {
        som: String,
        pos: Option<[f32; 3]>,
        ganho: f32,
        alcance: f32,
        tom: f32,
        canal: Canal,
        /// Para parar depois (conjuração cancelada).
        id: Option<u32>,
    },
    Parar {
        id: u32,
    },
    /// `None` apaga a música com o mesmo fade.
    Musica {
        arquivo: Option<String>,
        fade: f32,
    },
    AmbienteIniciar {
        chave: String,
        som: String,
        /// Sem lugar, soa igual por todo lado (a chuva).
        pos: Option<[f32; 3]>,
        ganho: f32,
        alcance: f32,
        fade: f32,
        /// Velocidade: 1 é como foi gravado.
        tom: f32,
    },
    AmbienteParar {
        chave: String,
        fade: f32,
    },
    AmbientePararTudo,
    /// Baixar antes, sem tocar.
    Precarregar {
        sons: Vec<String>,
    },
    /// Fala de `SystemMessage` (`/audio/voice/systemmsg/<nome>.ogg`).
    Voz {
        nome: String,
    },
}
