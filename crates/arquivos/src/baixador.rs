//! Junta fila, transporte e cache: um arquivo pedido por muitos baixa uma vez só.
use crate::agendador::{Fila, Limites, Pressao, Prioridade};
use crate::cache::Cache;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::transporte::{Parte, Transporte, versionada};
use bytes::Bytes;
use futures_util::FutureExt;
use futures_util::future::{LocalBoxFuture, Shared, WeakShared};
use sha2::{Digest, Sha256};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

const TENTATIVAS: u32 = 3;
/// Sem rede, insiste mais: com a pausa dobrando são 9,3 s, o que cobre a troca de antena.
const TENTATIVAS_SEM_REDE: u32 = 6;
const PAUSA_MS: u32 = 300;

fn tentativas(e: &Erro) -> u32 {
    match e {
        Erro::Rede { .. } | Erro::Tempo(_) => TENTATIVAS_SEM_REDE,
        _ => TENTATIVAS,
    }
}

/// Como saber que os bytes são os certos.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Conferir {
    Nada,
    /// Começo do SHA-256, como os manifestos de cena publicam em `v`.
    Versao(String),
    /// SHA-256 inteiro dos chunks: diferente disso é erro.
    Sha256(String),
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Metricas {
    pub pedidos_na_rede: u64,
    pub bytes_da_rede: u64,
    pub acertos_de_cache: u64,
    pub bytes_do_cache: u64,
    pub corrompidos: u64,
    pub repeticoes: u64,
}

type Baixando = LocalBoxFuture<'static, Result<Bytes, Erro>>;
type Voo = Shared<Baixando>;
/// Download em andamento e a senha dele na fila.
type NoAr = (WeakShared<Baixando>, u64);

struct Interno<T> {
    transporte: T,
    fila: Fila,
    cache: Rc<dyn Cache>,
    voando: RefCell<HashMap<String, NoAr>>,
    /// Pressa pedida antes de o download entrar na fila.
    pressa: RefCell<HashMap<String, Prioridade>>,
    ausentes: RefCell<HashSet<String>>,
    metricas: Cell<Metricas>,
}

pub struct Baixador<T>(Rc<Interno<T>>);

impl<T> Clone for Baixador<T> {
    fn clone(&self) -> Self {
        Self(Rc::clone(&self.0))
    }
}

#[must_use]
pub fn sha256_hex(dados: &[u8]) -> String {
    Sha256::digest(dados)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn confere(dados: &[u8], como: &Conferir) -> bool {
    match como {
        Conferir::Nada => true,
        Conferir::Versao(v) => sha256_hex(dados).starts_with(&v.to_ascii_lowercase()),
        Conferir::Sha256(h) => sha256_hex(dados).eq_ignore_ascii_case(h),
    }
}

impl<T: Transporte + 'static> Baixador<T> {
    /// A espera do transporte (`setTimeout` no navegador), para quem insiste num pedido.
    pub async fn dormir(&self, ms: u32) {
        self.0.transporte.dormir(ms).await;
    }

    #[must_use]
    pub fn novo(transporte: T, cache: Rc<dyn Cache>, limites: Limites) -> Self {
        Self(Rc::new(Interno {
            transporte,
            fila: Fila::nova(limites),
            cache,
            voando: RefCell::default(),
            pressa: RefCell::default(),
            ausentes: RefCell::default(),
            metricas: Cell::default(),
        }))
    }

    pub fn pressao(&self, pressao: Pressao) {
        self.0.fila.pressao(pressao);
    }

    #[must_use]
    pub fn metricas(&self) -> Metricas {
        self.0.metricas.get()
    }

    #[must_use]
    pub fn cache(&self) -> &Rc<dyn Cache> {
        &self.0.cache
    }

    fn contar(&self, f: impl FnOnce(&mut Metricas)) {
        let mut m = self.0.metricas.get();
        f(&mut m);
        self.0.metricas.set(m);
    }

    /// Bytes de `url`, do cache ou da rede. `tamanho` (0 se não souber) pesa no limite em voo.
    pub async fn baixar(
        &self,
        url: &str,
        prioridade: Prioridade,
        cancelar: &Cancelamento,
        conferir: Conferir,
        tamanho: u64,
    ) -> Result<Bytes, Erro> {
        cancelar.conferir()?;
        if self.0.ausentes.borrow().contains(url) {
            return Err(Erro::Http {
                status: 404,
                url: url.to_string(),
            });
        }
        let guardar = conferir != Conferir::Nada || versionada(url);
        if guardar && let Some(dados) = self.0.cache.ler(url).await {
            if confere(&dados, &conferir) {
                self.contar(|m| {
                    m.acertos_de_cache += 1;
                    m.bytes_do_cache += dados.len() as u64;
                });
                return Ok(dados);
            }
            self.contar(|m| m.corrompidos += 1);
            self.0.cache.apagar(url).await;
        }
        let voo = self.voo(url, prioridade, conferir, guardar, tamanho);
        cancelar.correr(voo).await
    }

    /// Quem já pediu `url` com menos pressa passa a esperar com `para` (nunca rebaixa).
    pub fn promover(&self, url: &str, para: Prioridade) {
        if let Some((_, senha)) = self.0.voando.borrow().get(url) {
            self.0.fila.promover(*senha, para);
            return;
        }
        let mut pressa = self.0.pressa.borrow_mut();
        let p = pressa.entry(url.to_string()).or_insert(para);
        *p = (*p).min(para);
    }

    /// Como `baixar`, avisando `parte` a cada pedaço que desce da rede, para quem pode usar o
    /// começo antes do fim (o pacote de objetos). Do cache não há pedaços: vale o retorno, que é
    /// sempre o arquivo inteiro. Queda no meio cai no caminho comum, com as repetições.
    pub(crate) async fn baixar_continuo(
        &self,
        url: &str,
        prioridade: Prioridade,
        cancelar: &Cancelamento,
        conferir: Conferir,
        tamanho: u64,
        parte: Parte,
    ) -> Result<Bytes, Erro> {
        cancelar.conferir()?;
        let guardar = conferir != Conferir::Nada || versionada(url);
        if guardar && let Some(dados) = self.0.cache.ler(url).await {
            if confere(&dados, &conferir) {
                self.contar(|m| {
                    m.acertos_de_cache += 1;
                    m.bytes_do_cache += dados.len() as u64;
                });
                return Ok(dados);
            }
            self.contar(|m| m.corrompidos += 1);
            self.0.cache.apagar(url).await;
        }
        let vaga = self.0.fila.entrar(prioridade, tamanho);
        let resposta = cancelar
            .correr(async {
                vaga.vez().await;
                self.contar(|m| m.pedidos_na_rede += 1);
                self.0
                    .transporte
                    .get_continuo(url, prioridade, cancelar, parte)
                    .await
            })
            .await;
        drop(vaga);
        match resposta {
            Ok(r) if r.status == 200 => {
                self.contar(|m| m.bytes_da_rede += r.corpo.len() as u64);
                if guardar && confere(&r.corpo, &conferir) {
                    self.0.cache.gravar(url, r.corpo.clone()).await;
                }
                Ok(r.corpo)
            }
            Err(Erro::Cancelado) => Err(Erro::Cancelado),
            _ => {
                self.baixar(url, prioridade, cancelar, conferir, tamanho)
                    .await
            }
        }
    }

    fn voo(
        &self,
        url: &str,
        prioridade: Prioridade,
        conferir: Conferir,
        guardar: bool,
        tamanho: u64,
    ) -> Voo {
        if let Some((fraco, senha)) = self.0.voando.borrow().get(url)
            && let Some(voo) = fraco.upgrade()
        {
            self.0.fila.promover(*senha, prioridade);
            return voo;
        }
        let pressa = self.0.pressa.borrow_mut().remove(url);
        let prioridade = pressa.map_or(prioridade, |p| p.min(prioridade));
        let vaga = self.0.fila.entrar(prioridade, tamanho);
        let senha = vaga.senha();
        let eu = self.clone();
        let chave = url.to_string();
        let voo = async move {
            vaga.vez().await;
            let resultado = eu.rede(&chave, prioridade, &conferir, guardar).await;
            eu.0.voando.borrow_mut().remove(&chave);
            drop(vaga);
            resultado
        }
        .boxed_local()
        .shared();
        if let Some(fraco) = voo.downgrade() {
            self.0
                .voando
                .borrow_mut()
                .insert(url.to_string(), (fraco, senha));
        }
        voo
    }

    async fn rede(
        &self,
        url: &str,
        prioridade: Prioridade,
        conferir: &Conferir,
        guardar: bool,
    ) -> Result<Bytes, Erro> {
        // Quem cancela é quem espera: se todos largarem, este future é largado junto.
        let nunca = Cancelamento::novo();
        let mut tentativa = 1;
        loop {
            self.contar(|m| m.pedidos_na_rede += 1);
            let resultado = match self.0.transporte.get(url, prioridade, &nunca).await {
                Ok(r) if r.status == 200 => Ok(r.corpo),
                Ok(r) => Err(Erro::Http {
                    status: r.status,
                    url: url.to_string(),
                }),
                Err(e) => Err(e),
            };
            let resultado = resultado.and_then(|d| {
                if matches!(conferir, Conferir::Sha256(_)) && !confere(&d, conferir) {
                    return Err(Erro::Integridade(url.to_string()));
                }
                Ok(d)
            });
            match resultado {
                Ok(dados) => {
                    self.contar(|m| m.bytes_da_rede += dados.len() as u64);
                    if guardar {
                        if confere(&dados, conferir) {
                            self.0.cache.gravar(url, dados.clone()).await;
                        } else {
                            log::warn!(
                                "{url}: conteúdo diferente da versão publicada; não guardado"
                            );
                        }
                    }
                    return Ok(dados);
                }
                Err(e) if e.passageiro() && tentativa < tentativas(&e) => {
                    self.contar(|m| m.repeticoes += 1);
                    self.0.transporte.dormir(PAUSA_MS << (tentativa - 1)).await;
                    tentativa += 1;
                }
                Err(e) => {
                    if matches!(e, Erro::Http { status: 404, .. }) {
                        self.0.ausentes.borrow_mut().insert(url.to_string());
                    }
                    return Err(e);
                }
            }
        }
    }
}
