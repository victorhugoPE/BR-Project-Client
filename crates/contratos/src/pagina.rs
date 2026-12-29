//! Recados entre a página (janelas, toque) e o motor (tarefa separada). JSON, campo `tipo`.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "tipo", rename_all = "camelCase")]
pub enum ParaMotor {
    /// Outra tela para o mundo, transferida ao lado: a antiga morreu com a placa de vídeo.
    TelaDoJogo,
    /// Tamanho do quadro em pontos reais da tela, já com a resolução aplicada.
    Tamanho {
        largura: u32,
        altura: u32,
    },
    /// Pixels do quadro por ponto da página (o teto de resolução já aplicado), para os tamanhos
    /// em pontos (nomes, números de dano).
    Densidade {
        dpr: f32,
    },
    /// A aba foi escondida ou voltou.
    Visivel {
        visivel: bool,
    },
    /// Abre a conexão com o gateway. Quem tem a conexão é o motor.
    Conectar {
        url: String,
        /// Identidade deste aparelho, guardada pela página.
        aparelho: String,
        /// O que o último `Retomada` trouxe: volta ao mundo depois de atualizar a página.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        retomada: Option<Retomada>,
    },
    /// Lugar (L2) do personagem marcado na seleção: o mapa dele já começa a descer.
    Adiantar {
        x: f64,
        y: f64,
    },
    /// O jogador saiu: fecha a conexão e esquece a retomada.
    Desconectar,
    /// Pedido de uma janela, igual ao que o cliente anterior manda: `{"op":"attack","id":1}`.
    Enviar {
        texto: String,
    },
    /// Dedo ou mouse no mundo (o que caiu numa janela não chega aqui). Pontos do quadro, origem no alto à esquerda.
    Ponteiro {
        fase: FasePonteiro,
        id: i32,
        x: f32,
        y: f32,
        botao: u8,
        /// Dedo (verdadeiro) ou mouse.
        toque: bool,
    },
    Roda {
        delta: f32,
    },
    /// Tecla do mundo, no nome de `KeyboardEvent.code`.
    Tecla {
        codigo: String,
        apertada: bool,
    },
    /// Direcional do celular, de -1 a 1; zero ao soltar.
    Direcional {
        x: f32,
        y: f32,
    },
    /// Alvo escolhido ou tirado por uma janela, só na tela; o pedido ao servidor vai em `Enviar`.
    Alvo {
        id: Option<i32>,
    },
    /// Magia de área: o dedo ou o mouse soltou em `(x, y)` do quadro (como em `Ponteiro`) durante a
    /// mira. O motor acha o ponto do chão e responde `miraNoChao`.
    HabilidadeNoChao {
        habilidade: i32,
        x: f32,
        y: f32,
        ctrl: bool,
        shift: bool,
    },
    /// O jogador pulou a cena de câmera.
    PularCena,
    /// O jogador saiu do modo de observar.
    PararDeObservar,
    /// Opção da janela de opções, com a chave que o cliente anterior usa.
    Opcao {
        chave: String,
        valor: serde_json::Value,
    },
    /// Telas da seleção, criação, vitrine e retrato. A tela vai transferida junto de `telaNova`.
    Saguao {
        recado: crate::saguao::ParaSaguao,
    },
    /// Pede as posições na tela destes seres a cada quadro (balões de fala, placas de loja).
    SeguirNaTela {
        ids: Vec<i32>,
    },
}

/// Chave para voltar à sessão. É segredo: nunca vai para registro.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Retomada {
    pub token: String,
    pub slot: i32,
}

impl std::fmt::Debug for Retomada {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Retomada {{ slot: {} }}", self.slot)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FasePonteiro {
    Baixou,
    Moveu,
    Soltou,
    Cancelou,
}

/// Onde está um ser, para o radar e as janelas. Medidas do L2.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Lugar {
    pub id: i32,
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub rumo: i32,
}

/// Cabeça de um ser na tela. `visivel` falso: fora da tela ou atrás de parede.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NaTela {
    pub id: i32,
    pub x: f32,
    pub y: f32,
    pub distancia: f32,
    pub visivel: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "tipo", rename_all = "camelCase")]
pub enum DoMotor {
    Pronto {
        placa: String,
        comprimidas: Vec<String>,
    },
    /// A placa de vídeo caiu e o motor vai montar de novo: as telas entregues morreram com ela.
    PlacaCaiu,
    /// Linha para o registro de problemas (`/client-log`).
    Diario {
        texto: String,
    },
    Quadros {
        fps: f32,
        ms_cpu: f32,
        ms_gpu: Option<f32>,
    },
    Conexao {
        estado: EstadoConexao,
    },
    /// A página guarda para a próxima abertura; `None` manda esquecer.
    Retomada {
        retomada: Option<Retomada>,
    },
    /// Mensagem do gateway, sem mudança, na ordem de chegada; a ponte entrega às janelas.
    Servidor {
        texto: String,
    },
    /// Uns 10 por segundo: o que as janelas leem do mundo.
    Situacao {
        eu: Option<Lugar>,
        giro_camera: f32,
        mapa: String,
        seres: Vec<Lugar>,
    },
    /// A cada quadro, só com o que `SeguirNaTela` pediu.
    Posicoes {
        itens: Vec<NaTela>,
    },
    /// O jogador tocou num ser (ou em nada). O motor já mandou o pedido ao servidor.
    Tocou {
        id: Option<i32>,
    },
    /// Mundo em volta pronto (0 a 1); em 1 a cortina sai.
    Carregando {
        parte: f32,
    },
    Saguao {
        recado: crate::saguao::DoSaguao,
    },
    /// Resposta a `habilidadeNoChao`. Sem ponto nada vai ao servidor e a mira continua.
    MiraNoChao {
        habilidade: i32,
        acertou: bool,
    },
    /// O que o mouse tem por baixo; só vai quando muda, nunca para o dedo.
    Cursor {
        qual: QualCursor,
    },
    /// Sons deste passo, na ordem; quem toca é `som.js` na página.
    Sons {
        comandos: Vec<crate::som::Comando>,
    },
    /// Mensagem em português, pronta para o jogador.
    Erro {
        mensagem: String,
    },
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum QualCursor {
    #[default]
    Nenhum,
    Atacar,
    Interagir,
    Pegar,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EstadoConexao {
    Abrindo,
    Aberta,
    Fechada,
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn magia_no_chao_e_cursor() -> Result<(), serde_json::Error> {
        let texto = r#"{"tipo":"habilidadeNoChao","habilidade":1225,"x":10.5,"y":20.0,"ctrl":true,"shift":false}"#;
        let recado = ParaMotor::HabilidadeNoChao {
            habilidade: 1225,
            x: 10.5,
            y: 20.0,
            ctrl: true,
            shift: false,
        };
        assert_eq!(serde_json::from_str::<ParaMotor>(texto)?, recado);
        assert_eq!(serde_json::to_string(&recado)?, texto);
        assert_eq!(
            serde_json::to_string(&DoMotor::MiraNoChao {
                habilidade: 1225,
                acertou: false
            })?,
            r#"{"tipo":"miraNoChao","habilidade":1225,"acertou":false}"#
        );
        for (qual, nome) in [
            (QualCursor::Nenhum, "nenhum"),
            (QualCursor::Atacar, "atacar"),
            (QualCursor::Interagir, "interagir"),
            (QualCursor::Pegar, "pegar"),
        ] {
            assert_eq!(
                serde_json::to_string(&DoMotor::Cursor { qual })?,
                format!(r#"{{"tipo":"cursor","qual":"{nome}"}}"#)
            );
        }
        Ok(())
    }

    #[test]
    fn formato_do_recado() -> Result<(), serde_json::Error> {
        let recado: ParaMotor =
            serde_json::from_str(r#"{"tipo":"tamanho","largura":915,"altura":412}"#)?;
        assert_eq!(
            recado,
            ParaMotor::Tamanho {
                largura: 915,
                altura: 412
            }
        );
        Ok(())
    }
}
