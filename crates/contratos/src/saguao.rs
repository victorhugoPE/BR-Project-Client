//! Recados entre a página (janelas do cliente anterior) e o saguão. Vão dentro de `ParaMotor::Saguao` e `DoMotor::Saguao`.
//! A tela em si (`OffscreenCanvas`) não cabe em JSON: vai transferida junto de `TelaNova`.
use crate::pagina::FasePonteiro;
use serde::{Deserialize, Serialize};

/// Para que serve a tela; cada uso tem a câmera e a luz do arquivo do cliente anterior correspondente.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Uso {
    /// Seleção e criação (`cs-common.js`, `createStage`): a janela inteira, com o losango.
    Palco,
    /// Boneco do inventário do celular (`character-showcase-viewport.js`).
    Vitrine,
    /// Rosto da janela Personagem do celular (`char-portrait.js`).
    Retrato,
}

/// O que o personagem veste, com os nomes do `paperdoll` do gateway. 0 é nada.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(default)]
pub struct Vestes {
    pub chest: i32,
    pub legs: i32,
    pub gloves: i32,
    pub feet: i32,
    pub rhand: i32,
    pub lhand: i32,
    pub lrhand: i32,
    pub hair: i32,
    pub hairall: i32,
    pub face: i32,
}

/// Quem mostrar: os campos de `chars[i]` do `auth_ok`, ou a escolha da tela de criação.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Ficha {
    pub race: i32,
    pub class_id: i32,
    pub sex: u8,
    pub face: Option<u8>,
    pub paperdoll: Vestes,
    /// Prévia da criação: a roupa inicial sai da raça e da classe, `paperdoll` é ignorado.
    pub criacao: bool,
}

/// Medida da tela em pontos CSS e a densidade do aparelho.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Medida {
    pub largura: f32,
    pub altura: f32,
    pub dpr: f32,
}

/// A paisagem da página em que o personagem está de pé. Tudo em metros a partir dos pés dele, nos eixos da imagem:
/// x para a direita, y para cima, z para quem olha. Assim ele e a imagem têm a mesma câmera e o mesmo sol.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cenario {
    pub olho: [f32; 3],
    /// Quanto a câmera olha para cima, em radianos.
    pub inclinacao: f32,
    /// Tangente de meia abertura vertical, e largura sobre altura, da imagem inteira.
    pub tan: f32,
    pub aspecto: f32,
    /// O pedaço da imagem que está na tela: largura, altura, centro x e centro y, em frações dela.
    pub recorte: [f32; 4],
    /// De onde vem o sol (ou a lua).
    pub sol: [f32; 3],
    /// Quanto é fim de tarde e quanto é noite, de 0 a 1; o resto é dia.
    #[serde(default)]
    pub tarde: f32,
    #[serde(default)]
    pub noite: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "tipo", rename_all = "camelCase")]
pub enum ParaSaguao {
    TelaNova {
        tela: u32,
        uso: Uso,
        #[serde(flatten)]
        medida: Medida,
    },
    TelaTamanho {
        tela: u32,
        #[serde(flatten)]
        medida: Medida,
    },
    TelaFechada {
        tela: u32,
    },
    /// Troca o personagem (e repõe giro e aproximação, como o cliente anterior). `None`: tela vazia.
    Mostrar {
        tela: u32,
        ficha: Option<Ficha>,
    },
    /// `None`: o palco do cliente anterior, com o losango.
    Cenario {
        tela: u32,
        cenario: Option<Cenario>,
    },
    /// `start()`/`stop()` da vitrine: parada, a tela não é redesenhada.
    Ativa {
        tela: u32,
        ativa: bool,
    },
    /// Dedo ou mouse sobre a tela, em pontos CSS. Mouse: só o botão principal.
    Toque {
        tela: u32,
        fase: FasePonteiro,
        dedo: i32,
        x: f32,
        y: f32,
    },
    /// `deltaY` do evento `wheel`.
    Roda {
        tela: u32,
        delta: f32,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Situacao {
    Carregando,
    Pronto,
    Erro,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "tipo", rename_all = "camelCase")]
pub enum DoSaguao {
    /// O aviso "Carregando…" e o erro da tela.
    Palco { tela: u32, situacao: Situacao },
    /// Onde a página põe o `.cs-nametag` (pontos CSS da tela); `None` esconde.
    Nome { tela: u32, lugar: Option<[f32; 2]> },
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn le_a_ficha_como_a_pagina_manda() -> Result<(), serde_json::Error> {
        let r: ParaSaguao = serde_json::from_str(
            r#"{"tipo":"mostrar","tela":1,"ficha":{"race":1,"classId":25,"sex":1,"face":2,
               "paperdoll":{"chest":425,"rhand":6,"underwear":9}}}"#,
        )?;
        let ficha = match r {
            ParaSaguao::Mostrar { ficha, .. } => ficha,
            _ => None,
        };
        let f = ficha.unwrap();
        assert_eq!((f.class_id, f.face, f.criacao), (25, Some(2), false));
        assert_eq!((f.paperdoll.chest, f.paperdoll.legs), (425, 0));
        let r: ParaSaguao = serde_json::from_str(
            r#"{"tipo":"telaNova","tela":2,"uso":"retrato","largura":240,"altura":320,"dpr":2}"#,
        )?;
        assert!(matches!(
            r,
            ParaSaguao::TelaNova {
                uso: Uso::Retrato,
                ..
            }
        ));
        Ok(())
    }
}
