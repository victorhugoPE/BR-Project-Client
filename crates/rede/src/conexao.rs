//! Estado da ligação, vigia de silêncio, ping e retomada, como o cliente anterior
//! (`net.js` e `app/connection.js`). O tempo entra por argumento, em segundos.
//! Como no cliente anterior, não há religação sozinha: quem pede é o jogador (`reconectar`).
use crate::mensagem::{Recebida, Servidor, interpretar};
use crate::pedido::Pedido;
use crate::transporte::{EventoTransporte, Transporte};
use contratos::pagina::EstadoConexao;
pub use contratos::pagina::Retomada;

/// Silêncio que derruba a ligação, depois que o gateway começou a bater (`hb` a cada 5 s).
pub const LIMITE_SILENCIO_S: f64 = 15.0;
const PASSO_VIGIA_S: f64 = 2.0;

#[derive(Clone, PartialEq)]
pub enum Evento {
    Estado(EstadoConexao),
    /// `texto` segue sem mudança para a página; `msg` é o que o mundo entende dele.
    Recebido {
        texto: String,
        msg: Recebida,
    },
    /// O socket deu erro (o fechamento vem em seguida).
    Falha,
    /// Silêncio além do limite: a ligação foi fechada.
    Silencio,
}

/// O texto cru pode trazer a chave de retomada: fica fora do registro.
impl std::fmt::Debug for Evento {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Estado(e) => write!(f, "Estado({e:?})"),
            Self::Recebido { msg, .. } => write!(f, "Recebido {{ msg: {msg:?} }}"),
            Self::Falha => f.write_str("Falha"),
            Self::Silencio => f.write_str("Silencio"),
        }
    }
}

#[derive(Debug)]
pub struct Conexao<T: Transporte> {
    pub transporte: T,
    url: String,
    device_id: String,
    estado: EstadoConexao,
    ultimo_recado: f64,
    batendo: bool,
    proxima_vigia: f64,
    retomada: Option<Retomada>,
    retomar_ao_abrir: bool,
    motivo_do_gateway: Option<String>,
}

impl<T: Transporte> Conexao<T> {
    pub fn nova(transporte: T, device_id: impl Into<String>) -> Self {
        Self {
            transporte,
            url: String::new(),
            device_id: device_id.into(),
            estado: EstadoConexao::Fechada,
            ultimo_recado: 0.0,
            batendo: false,
            proxima_vigia: 0.0,
            retomada: None,
            retomar_ao_abrir: false,
            motivo_do_gateway: None,
        }
    }

    pub fn estado(&self) -> EstadoConexao {
        self.estado
    }

    pub fn url(&self) -> &str {
        &self.url
    }

    pub fn retomada(&self) -> Option<&Retomada> {
        self.retomada.as_ref()
    }

    /// Motivo que o gateway deu antes de fechar (`duplicate`, `logout`, ...).
    pub fn motivo_do_gateway(&self) -> Option<&str> {
        self.motivo_do_gateway.as_deref()
    }

    /// Chave guardada de antes (F5): a próxima abertura manda `resume` no lugar do login.
    pub fn definir_retomada(&mut self, r: Option<Retomada>) {
        self.retomar_ao_abrir = r.is_some();
        self.retomada = r;
    }

    pub fn conectar(&mut self, url: &str, agora: f64) {
        self.desconectar();
        url.clone_into(&mut self.url);
        self.motivo_do_gateway = None;
        self.estado = EstadoConexao::Abrindo;
        self.ultimo_recado = agora;
        self.transporte.abrir(url);
    }

    /// Abre de novo o mesmo endereço, entrando pela chave quando houver.
    pub fn reconectar(&mut self, agora: f64) {
        let url = self.url.clone();
        self.retomar_ao_abrir = self.retomada.is_some();
        self.conectar(&url, agora);
    }

    pub fn desconectar(&mut self) {
        self.batendo = false;
        if self.estado != EstadoConexao::Fechada {
            self.estado = EstadoConexao::Fechada;
            self.transporte.fechar();
        }
    }

    /// Texto de uma janela, sem olhar nem guardar (pode levar senha).
    pub fn enviar(&mut self, texto: &str) -> bool {
        self.estado == EstadoConexao::Aberta && self.transporte.enviar(texto)
    }

    pub fn pedir(&mut self, p: &Pedido) -> bool {
        self.enviar(&p.texto())
    }

    /// Ida e volta até o gateway: a resposta é `pong`.
    pub fn pingar(&mut self, agora: f64) -> bool {
        self.pedir(&Pedido::Ping { t: agora * 1000.0 })
    }

    /// Chame até devolver `None`. `visivel` falso: a aba escondida não conta como silêncio.
    pub fn proximo(&mut self, agora: f64, visivel: bool) -> Option<Evento> {
        if self.estado == EstadoConexao::Fechada {
            return None;
        }
        while let Some(e) = self.transporte.proximo() {
            match e {
                EventoTransporte::Abriu => return Some(self.abriu(agora)),
                EventoTransporte::Fechou => {
                    self.estado = EstadoConexao::Fechada;
                    self.batendo = false;
                    return Some(Evento::Estado(EstadoConexao::Fechada));
                }
                EventoTransporte::Erro => return Some(Evento::Falha),
                EventoTransporte::Texto(texto) => {
                    self.ultimo_recado = agora;
                    let msg = interpretar(&texto);
                    if msg == Recebida::Batida {
                        self.batendo = true;
                        continue;
                    }
                    self.anotar(&msg);
                    return Some(Evento::Recebido { texto, msg });
                }
            }
        }
        self.vigiar(agora, visivel)
    }

    fn abriu(&mut self, agora: f64) -> Evento {
        self.estado = EstadoConexao::Aberta;
        self.ultimo_recado = agora;
        self.proxima_vigia = agora + PASSO_VIGIA_S;
        if std::mem::take(&mut self.retomar_ao_abrir)
            && let Some(r) = self.retomada.take()
        {
            // A chave é de uso único: a próxima chega quando o personagem entrar.
            let p = Pedido::Resume {
                token: r.token,
                device_id: self.device_id.clone(),
            };
            self.pedir(&p);
        }
        Evento::Estado(EstadoConexao::Aberta)
    }

    fn anotar(&mut self, msg: &Recebida) {
        let Recebida::Mensagem(m) = msg else { return };
        match m {
            Servidor::Sessao(s) if !s.token.is_empty() => {
                self.retomada = Some(Retomada {
                    token: s.token.clone(),
                    slot: s.slot,
                });
            }
            Servidor::Desconectar(m) => {
                if m.reason == "duplicate" || m.reason == "logout" {
                    self.retomada = None;
                }
                self.motivo_do_gateway = Some(m.reason.clone());
            }
            _ => {}
        }
    }

    fn vigiar(&mut self, agora: f64, visivel: bool) -> Option<Evento> {
        if !self.batendo || agora < self.proxima_vigia {
            return None;
        }
        self.proxima_vigia = agora + PASSO_VIGIA_S;
        // Aba escondida pode ser congelada pelo navegador: ganha prazo novo ao voltar.
        if !visivel {
            self.ultimo_recado = agora;
            return None;
        }
        if agora - self.ultimo_recado <= LIMITE_SILENCIO_S {
            return None;
        }
        self.desconectar();
        Some(Evento::Silencio)
    }
}

#[cfg(test)]
mod testes;
