//! HTTP/1.1 mínimo para rodar fora do navegador (testes contra o servidor de arquivos local).
use super::{Parte, Resposta, Transporte, codificar};
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use futures_channel::{mpsc, oneshot};
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use futures_util::stream::StreamExt;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

const PRAZO: Duration = Duration::from_secs(30);
const MAXIMO: u64 = 256 * 1024 * 1024;

enum Aviso {
    Pedaco(Vec<u8>),
    Fim(Resposta),
}

pub struct Http {
    /// "127.0.0.1:8530"
    host: String,
}

impl Http {
    #[must_use]
    pub fn novo(host: impl Into<String>) -> Self {
        Self { host: host.into() }
    }
}

fn pedir(host: &str, caminho: &str, avisar: &dyn Fn(&[u8])) -> Result<Resposta, Erro> {
    let rede = |e: std::io::Error| Erro::Rede {
        url: caminho.to_string(),
        detalhe: e.to_string(),
    };
    let ruim = |d: &str| Erro::Rede {
        url: caminho.to_string(),
        detalhe: d.to_string(),
    };
    let mut fio = TcpStream::connect(host).map_err(rede)?;
    fio.set_read_timeout(Some(PRAZO)).map_err(rede)?;
    fio.set_write_timeout(Some(PRAZO)).map_err(rede)?;
    let alvo = codificar(caminho);
    write!(
        fio,
        "GET {alvo} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\nAccept-Encoding: identity\r\n\r\n"
    )
    .map_err(rede)?;
    let mut leitor = BufReader::new(fio);
    let mut linha = String::new();
    leitor.read_line(&mut linha).map_err(rede)?;
    let status: u16 = linha
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| ruim("resposta sem status"))?;
    let (mut tamanho, mut em_pedacos) = (None::<u64>, false);
    loop {
        linha.clear();
        if leitor.read_line(&mut linha).map_err(rede)? == 0 {
            return Err(ruim("cabeçalho cortado"));
        }
        let l = linha.trim().to_ascii_lowercase();
        if l.is_empty() {
            break;
        }
        if let Some(v) = l.strip_prefix("content-length:") {
            tamanho = v.trim().parse().ok();
        }
        em_pedacos |= l.starts_with("transfer-encoding:") && l.contains("chunked");
    }
    let mut corpo = Vec::new();
    if em_pedacos {
        loop {
            linha.clear();
            leitor.read_line(&mut linha).map_err(rede)?;
            let n = u64::from_str_radix(linha.trim(), 16).map_err(|_| ruim("pedaço inválido"))?;
            if n == 0 {
                break;
            }
            if n > MAXIMO - corpo.len() as u64 {
                return Err(ruim("resposta grande demais"));
            }
            (&mut leitor)
                .take(n)
                .read_to_end(&mut corpo)
                .map_err(rede)?;
            linha.clear();
            leitor.read_line(&mut linha).map_err(rede)?;
        }
    } else {
        let n = tamanho.unwrap_or(MAXIMO).min(MAXIMO);
        corpo.reserve(usize::try_from(n.min(32 << 20)).unwrap_or(0));
        let mut resto = leitor.take(n);
        let mut pedaco = vec![0; 64 << 10];
        loop {
            let lido = resto.read(&mut pedaco).map_err(rede)?;
            if lido == 0 {
                break;
            }
            corpo.extend_from_slice(&pedaco[..lido]);
            if status == 200 {
                avisar(&pedaco[..lido]);
            }
        }
        if tamanho.is_some_and(|t| t != corpo.len() as u64) {
            return Err(ruim("corpo cortado"));
        }
    }
    Ok(Resposta {
        status,
        corpo: corpo.into(),
    })
}

impl Transporte for Http {
    fn get(
        &self,
        url: &str,
        _prioridade: Prioridade,
        cancelar: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let (envia, recebe) = oneshot::channel();
        let (host, caminho, cancelar) = (self.host.clone(), url.to_string(), cancelar.clone());
        async move {
            cancelar.conferir()?;
            let url = caminho.clone();
            std::thread::spawn(move || {
                let _ = envia.send(pedir(&host, &caminho, &|_| {}));
            });
            cancelar
                .correr(async move {
                    recebe.await.unwrap_or(Err(Erro::Rede {
                        url,
                        detalhe: "a linha de download morreu".into(),
                    }))
                })
                .await
        }
        .boxed_local()
    }

    fn get_continuo(
        &self,
        url: &str,
        _prioridade: Prioridade,
        cancelar: &Cancelamento,
        parte: Parte,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let (envia, mut recebe) = mpsc::unbounded::<Result<Aviso, Erro>>();
        let (host, caminho, cancelar) = (self.host.clone(), url.to_string(), cancelar.clone());
        async move {
            cancelar.conferir()?;
            let url = caminho.clone();
            std::thread::spawn(move || {
                let pedaco = |d: &[u8]| {
                    let _ = envia.unbounded_send(Ok(Aviso::Pedaco(d.to_vec())));
                };
                let fim = pedir(&host, &caminho, &pedaco).map(Aviso::Fim);
                let _ = envia.unbounded_send(fim);
            });
            cancelar
                .correr(async move {
                    while let Some(aviso) = recebe.next().await {
                        match aviso? {
                            Aviso::Pedaco(d) => parte(&d),
                            Aviso::Fim(r) => return Ok(r),
                        }
                    }
                    Err(Erro::Rede {
                        url,
                        detalhe: "a linha de download morreu".into(),
                    })
                })
                .await
        }
        .boxed_local()
    }

    fn dormir(&self, ms: u32) -> LocalBoxFuture<'static, ()> {
        let (envia, recebe) = oneshot::channel::<()>();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(u64::from(ms)));
            let _ = envia.send(());
        });
        async move {
            let _ = recebe.await;
        }
        .boxed_local()
    }
}
