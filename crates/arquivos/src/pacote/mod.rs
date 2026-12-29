//! O pacote de arquivos do jogo, como o `streamer` do cliente anterior o vê: perfil de textura,
//! manifestos, chunks cifrados, apelidos de textura e arquivos soltos versionados.
pub mod camada;
pub mod cifra;
#[cfg(target_arch = "wasm32")]
pub mod cifra_web;
pub mod manifesto;
pub(crate) mod mapas;

use crate::agendador::Prioridade;
use crate::baixador::{Baixador, Conferir};
use crate::cache::CHAVE_DA_EPOCA;
use crate::cancelar::Cancelamento;
use crate::erro::{Erro, json};
use crate::textura::{self, Formato, Textura};
use crate::transporte::{Parte, Transporte, decodificar};
use bytes::Bytes;
use camada::{Camada, falta};
use futures_util::FutureExt;
use futures_util::future::{LocalBoxFuture, WeakShared, join, join_all};
use manifesto::{Apelido, Arquivo, Chunk, IndiceCenas, ManifestoCena};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet, VecDeque};
use std::rc::Rc;
use std::sync::{Arc, Weak};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Perfil {
    Astc,
    Bc7,
}

impl Perfil {
    /// BC7 ganha quando a placa tem os dois, como no cliente anterior. Sem nenhum, o jogo novo não atende.
    #[must_use]
    pub fn de_suporte(astc: bool, bc7: bool) -> Option<Self> {
        if bc7 {
            Some(Self::Bc7)
        } else if astc {
            Some(Self::Astc)
        } else {
            None
        }
    }

    #[must_use]
    pub fn formato(self) -> Formato {
        match self {
            Self::Astc => Formato::Astc4x4,
            Self::Bc7 => Formato::Bc7,
        }
    }

    #[must_use]
    pub fn nome(self) -> &'static str {
        match self {
            Self::Astc => "astc",
            Self::Bc7 => "bc7",
        }
    }
}

#[derive(Default)]
struct MemoriaDeChunks {
    itens: HashMap<u32, Bytes>,
    ordem: VecDeque<u32>,
    bytes: usize,
}

impl MemoriaDeChunks {
    fn guardar(&mut self, i: u32, dados: Bytes, teto: usize) {
        self.bytes += dados.len();
        if let Some(velho) = self.itens.insert(i, dados) {
            self.bytes -= velho.len();
        } else {
            self.ordem.push_back(i);
        }
        self.aparar(teto);
    }

    fn aparar(&mut self, teto: usize) {
        while self.bytes > teto && self.ordem.len() > 1 {
            if let Some(v) = self.ordem.pop_front()
                && let Some(d) = self.itens.remove(&v)
            {
                self.bytes -= d.len();
            }
        }
    }
}

#[derive(Default)]
struct Estado {
    indice: Option<Rc<IndiceCenas>>,
    chave: Option<cifra::Chave>,
    cenas: HashSet<String>,
    arquivos: HashMap<String, Arquivo>,
    apelidos: HashMap<String, Apelido>,
    chunks: HashMap<u32, Chunk>,
    memoria: MemoriaDeChunks,
    /// Chunk a caminho e a maior pressa com que foi pedido.
    decifrando: HashMap<u32, (WeakShared<ChunkVindo>, Prioridade)>,
    texturas: HashMap<String, Weak<Textura>>,
    /// `/asset-versions.json`.
    versoes: Option<Rc<HashMap<String, String>>>,
    /// `Some(None)`: o servidor não tem a camada comprimida.
    camada: Option<Option<Rc<Camada>>>,
    /// `Some(None)`: o servidor não tem pacotes de mapa.
    mapas: Option<Option<Rc<mapas::IndiceDeMapas>>>,
    /// Os dos mapas que estão carregando.
    abertos: mapas::Abertos,
    /// JSON de catálogo já baixado (manifestos de personagens, tabelas do jogo).
    catalogos: HashMap<String, Rc<dyn std::any::Any>>,
}

/// Onde achar uma textura que não está nos chunks.
#[derive(Debug, Clone, Copy)]
pub struct Solta<'a> {
    /// KTX2, com o `?v=` se houver; Basis é transcodificado.
    pub ktx2: Option<&'a str>,
    pub png: Option<&'a str>,
    /// Há `<nome>.<perfil>.ktx2` ao lado, já no formato da placa.
    pub irmao: bool,
    pub srgb: bool,
}

/// O que um pacote republicado causa em quem ainda tem o índice ou a chave antigos.
fn pacote_vencido(e: &Erro) -> bool {
    matches!(e, Erro::Http { status: 404, .. } | Erro::Cifra(_))
}

async fn decifrar(chave: &cifra::Chave, aad: &str, dados: &[u8]) -> Result<Vec<u8>, Erro> {
    #[cfg(target_arch = "wasm32")]
    return cifra_web::decifrar(chave, aad, dados).await;
    #[cfg(not(target_arch = "wasm32"))]
    cifra::decifrar(chave, aad, dados)
}

type ChunkVindo = LocalBoxFuture<'static, Result<Bytes, Erro>>;

pub struct Pacote<T> {
    pub baixador: Baixador<T>,
    pub perfil: Perfil,
    pub celular: bool,
    estado: Rc<RefCell<Estado>>,
}

impl<T> Clone for Pacote<T> {
    fn clone(&self) -> Self {
        Self {
            baixador: self.baixador.clone(),
            perfil: self.perfil,
            celular: self.celular,
            estado: Rc::clone(&self.estado),
        }
    }
}

/// `"/scenes/21_19/props/" + "textures/a%20b.png"` → caminho literal, sem `..`.
#[must_use]
pub fn juntar(pasta: &str, relativo: &str) -> String {
    let relativo = decodificar(relativo);
    let mut partes: Vec<&str> = if relativo.starts_with('/') {
        Vec::new()
    } else {
        pasta.split('/').filter(|p| !p.is_empty()).collect()
    };
    for p in relativo.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                partes.pop();
            }
            p => partes.push(p),
        }
    }
    format!("/{}", partes.join("/"))
}

impl<T: Transporte + 'static> Pacote<T> {
    #[must_use]
    pub fn novo(baixador: Baixador<T>, perfil: Perfil, celular: bool) -> Self {
        Self {
            baixador,
            perfil,
            celular,
            estado: Rc::default(),
        }
    }

    pub async fn indice(&self, c: &Cancelamento) -> Result<Rc<IndiceCenas>, Erro> {
        if let Some(i) = self.estado.borrow().indice.clone() {
            return Ok(i);
        }
        let url = format!("/scene-index.{}.json", self.perfil.nome());
        // A camada e o índice dos pacotes de mapa vão na mesma ida: são precisos logo depois.
        let (dados, _) = join(
            self.baixador
                .baixar(&url, Prioridade::P0, c, Conferir::Nada, 0),
            join(self.camada(c), self.indice_de_mapas(c)),
        )
        .await;
        let dados = dados?;
        let indice = Rc::new(IndiceCenas::ler(&url, &dados)?);
        self.conferir_epoca(&indice.package_id).await;
        self.estado.borrow_mut().indice = Some(Rc::clone(&indice));
        Ok(indice)
    }

    /// Pacote novo publicado desde a última visita: o cache anterior é apagado uma vez.
    async fn conferir_epoca(&self, pacote: &str) {
        let cache = self.baixador.cache();
        let anterior = cache.ler(CHAVE_DA_EPOCA).await;
        if anterior.as_deref() == Some(pacote.as_bytes()) {
            return;
        }
        if anterior.is_some() {
            cache.limpar().await;
        }
        cache
            .gravar(CHAVE_DA_EPOCA, pacote.to_string().into_bytes().into())
            .await;
    }

    /// Cenas (mapas) que o servidor tem.
    pub async fn mapas(&self, c: &Cancelamento) -> Result<Vec<String>, Erro> {
        let mut v: Vec<String> = self.indice(c).await?.scenes.keys().cloned().collect();
        v.sort();
        Ok(v)
    }

    /// Lê o manifesto da cena e junta ao que já se sabe.
    pub async fn abrir_cena(
        &self,
        tile: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<(), Erro> {
        if self.estado.borrow().cenas.contains(tile) {
            return Ok(());
        }
        match self.ler_cena(tile, prioridade, c).await {
            Err(e) if pacote_vencido(&e) => {
                self.reler(prioridade, c).await?;
                self.ler_cena(tile, prioridade, c).await
            }
            r => r,
        }
    }

    /// Descarta índice e chave e lê outra vez o manifesto de cada cena aberta. As tabelas são
    /// sobrescritas, nunca esvaziadas: quem está no meio de um pedido não fica sem a linha.
    async fn reler(&self, prioridade: Prioridade, c: &Cancelamento) -> Result<(), Erro> {
        let cenas: Vec<String> = {
            let mut e = self.estado.borrow_mut();
            e.indice = None;
            e.chave = None;
            e.memoria = MemoriaDeChunks::default();
            e.cenas.iter().cloned().collect()
        };
        self.indice(c).await?;
        for tile in cenas {
            // A cena pode ter saído do pacote novo.
            match self.ler_cena(&tile, prioridade, c).await {
                Ok(()) | Err(Erro::NaoEncontrado(_)) => {}
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }

    async fn ler_cena(
        &self,
        tile: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<(), Erro> {
        let indice = self.indice(c).await?;
        let entrada = indice
            .scenes
            .get(tile)
            .ok_or_else(|| Erro::NaoEncontrado(format!("mapa {tile}")))?;
        // O nome do manifesto já traz o hash do conteúdo.
        let url = entrada.manifest.clone();
        let dados = self
            .baixador
            .baixar(&url, prioridade, c, Conferir::Nada, 0)
            .await?;
        let m = ManifestoCena::ler(&url, &dados)?;
        let mut e = self.estado.borrow_mut();
        if let Some(v) = &entrada.scene {
            e.arquivos
                .entry(format!("/scenes/{tile}/scene.json"))
                .or_insert(Arquivo {
                    bytes: 0,
                    v: v.clone(),
                });
        }
        e.arquivos.extend(m.arquivos);
        e.apelidos
            .extend(m.apelidos.into_iter().map(|a| (a.source.clone(), a)));
        e.chunks.extend(m.chunks.into_iter().map(|c| (c.index, c)));
        e.cenas.insert(tile.to_string());
        Ok(())
    }

    #[must_use]
    pub fn listado(&self, caminho: &str) -> bool {
        self.estado.borrow().arquivos.contains_key(caminho)
    }

    /// Nomes dos arquivos conhecidos que começam com `prefixo`.
    #[must_use]
    pub fn listados(&self, prefixo: &str) -> Vec<String> {
        let e = self.estado.borrow();
        let mut v: Vec<String> = e
            .arquivos
            .keys()
            .filter(|k| k.starts_with(prefixo))
            .cloned()
            .collect();
        v.sort();
        v
    }

    /// Arquivo solto, com `?v=` do manifesto da cena ou de `/asset-versions.json` quando houver.
    pub async fn arquivo(
        &self,
        caminho: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Bytes, Erro> {
        if let Some(dados) = self.arquivo_do_mapa(caminho, prioridade, c).await? {
            return Ok(dados);
        }
        if let Some(dados) = self.arquivo_comprimido(caminho, prioridade, c).await? {
            return Ok(dados);
        }
        let (url, conferir, tamanho) = self.resolver(caminho);
        if let Some(nuvem) = self.na_nuvem(caminho) {
            let vindo = self
                .baixador
                .baixar(&nuvem, prioridade, c, conferir.clone(), tamanho)
                .await;
            if !falta(&vindo, &nuvem) {
                return vindo;
            }
        }
        self.baixador
            .baixar(&url, prioridade, c, conferir, tamanho)
            .await
    }

    fn na_nuvem(&self, caminho: &str) -> Option<String> {
        self.estado.borrow().camada.clone()??.na_nuvem(caminho)
    }

    /// `arquivo` que avisa a cada pedaço que chega.
    pub(crate) async fn arquivo_continuo(
        &self,
        caminho: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
        parte: Parte,
    ) -> Result<Bytes, Erro> {
        let (url, conferir, tamanho) = self.resolver(caminho);
        if let Some(nuvem) = self.na_nuvem(caminho) {
            let (parte, conferir) = (Rc::clone(&parte), conferir.clone());
            let vindo = self
                .baixador
                .baixar_continuo(&nuvem, prioridade, c, conferir, tamanho, parte)
                .await;
            if !falta(&vindo, &nuvem) {
                return vindo;
            }
        }
        self.baixador
            .baixar_continuo(&url, prioridade, c, conferir, tamanho, parte)
            .await
    }

    /// URL com versão, como conferir e o tamanho.
    fn resolver(&self, caminho: &str) -> (String, Conferir, u64) {
        let e = self.estado.borrow();
        if let Some(a) = e.arquivos.get(caminho) {
            (
                format!("{caminho}?v={}", a.v),
                Conferir::Versao(a.v.clone()),
                a.bytes,
            )
        } else if let Some(v) = e.versoes.as_ref().and_then(|m| m.get(caminho)) {
            (format!("{caminho}?v={v}"), Conferir::Nada, 0)
        } else {
            (caminho.to_string(), Conferir::Nada, 0)
        }
    }

    /// Carrega as versões dos arquivos sem hash no nome. Sem o mapa, as URLs ficam como estão.
    /// Só a resposta do servidor vale para a sessão: depois de falha de rede, quem chamar de
    /// novo pede de novo (as esperas entre tentativas são as do `Baixador`).
    pub async fn versoes(&self, c: &Cancelamento) {
        if self.estado.borrow().versoes.is_some() {
            return;
        }
        let (versoes, _) = join(
            self.arquivo("/asset-versions.json", Prioridade::P0, c),
            join(self.camada(c), self.indice_de_mapas(c)),
        )
        .await;
        let mapa = match versoes {
            Ok(d) => serde_json::from_slice::<HashMap<String, String>>(&d).ok(),
            // Servidor sem o arquivo: não há versões.
            Err(Erro::Http { status: 404, .. }) => Some(HashMap::new()),
            Err(_) => None,
        };
        if let Some(mapa) = mapa {
            self.estado.borrow_mut().versoes = Some(Rc::new(mapa));
        }
    }

    /// JSON de catálogo, lido uma vez só.
    pub async fn catalogo<C: serde::de::DeserializeOwned + 'static>(
        &self,
        caminho: &str,
        c: &Cancelamento,
    ) -> Result<Rc<C>, Erro> {
        self.catalogo_com(caminho, Prioridade::P0, c).await
    }

    /// `catalogo` com outra pressa, para adiantar; quem pedir com mais pressa promove o download.
    pub(crate) async fn catalogo_com<C: serde::de::DeserializeOwned + 'static>(
        &self,
        caminho: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Rc<C>, Erro> {
        if let Some(v) = self.estado.borrow().catalogos.get(caminho).cloned()
            && let Ok(v) = v.downcast::<C>()
        {
            return Ok(v);
        }
        self.versoes(c).await;
        let dados = self.arquivo(caminho, prioridade, c).await?;
        let v: Rc<C> = Rc::new(json(caminho, &dados)?);
        self.estado
            .borrow_mut()
            .catalogos
            .insert(caminho.to_string(), v.clone());
        Ok(v)
    }

    async fn chave(&self, kid: Option<&str>, c: &Cancelamento) -> Result<cifra::Chave, Erro> {
        if let Some(k) = self.estado.borrow().chave.clone() {
            return Ok(k);
        }
        let url = format!("/ktx2-pkg/{}/key", self.perfil.nome());
        // `Conferir::Nada` e sem `v=`: nunca vai para o cache.
        let dados = self
            .baixador
            .baixar(&url, Prioridade::P0, c, Conferir::Nada, 0)
            .await?;
        let chave = cifra::Chave::ler(&dados)?;
        if kid.is_some_and(|k| k != chave.kid) {
            return Err(Erro::Cifra("a chave não é deste pacote".into()));
        }
        self.estado.borrow_mut().chave = Some(chave.clone());
        Ok(chave)
    }

    /// Índices dos chunks de todas as texturas pedidas.
    #[must_use]
    pub fn chunks_de(&self, fontes: &[String]) -> Vec<u32> {
        let e = self.estado.borrow();
        let mut v: Vec<u32> = fontes
            .iter()
            .filter_map(|f| e.apelidos.get(f))
            .flat_map(|a| a.chunk_segments.iter().map(|t| t.chunk_index))
            .collect();
        v.sort_unstable();
        v.dedup();
        v
    }

    /// Chunk decifrado. O cache guarda o cifrado; quem pede junto decifra uma vez só.
    pub async fn chunk(
        &self,
        indice: u32,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Bytes, Erro> {
        let (voo, apressar) = {
            let mut e = self.estado.borrow_mut();
            if let Some(d) = e.memoria.itens.get(&indice) {
                return Ok(d.clone());
            }
            let no_ar = e
                .decifrando
                .get(&indice)
                .and_then(|(f, p)| Some((f.upgrade()?, *p)));
            match no_ar {
                Some((v, antes)) => {
                    let mais = prioridade < antes;
                    if mais && let Some((_, p)) = e.decifrando.get_mut(&indice) {
                        *p = prioridade;
                    }
                    let url = e.chunks.get(&indice).filter(|_| mais).map(|l| {
                        let novo = e.camada.iter().flatten().find_map(|k| k.chunk(&l.sha256));
                        novo.map_or_else(|| self.url_de_chunk(l), |i| self.url_do_comprimido(i))
                    });
                    (v, url)
                }
                None => {
                    let eu = self.clone();
                    let voo = async move { eu.trazer_chunk(indice, prioridade).await }
                        .boxed_local()
                        .shared();
                    if let Some(f) = voo.downgrade() {
                        e.decifrando.insert(indice, (f, prioridade));
                    }
                    (voo, None)
                }
            }
        };
        if let Some(url) = apressar {
            self.baixador.promover(&url, prioridade);
        }
        c.correr(voo).await
    }

    fn url_de_chunk(&self, linha: &Chunk) -> String {
        format!("/ktx2-pkg/{}/chunks/{}", self.perfil.nome(), linha.file)
    }

    async fn trazer_chunk(&self, indice: u32, prioridade: Prioridade) -> Result<Bytes, Erro> {
        // Quem cancela larga o future; aqui não há o que cancelar à parte.
        let c = Cancelamento::novo();
        let claro = match self.abrir_chunk(indice, prioridade, &c).await {
            Err(e) if pacote_vencido(&e) => {
                self.reler(prioridade, &c).await?;
                self.abrir_chunk(indice, prioridade, &c).await?
            }
            r => r?,
        };
        let teto = if self.celular { 48 << 20 } else { 128 << 20 };
        let mut e = self.estado.borrow_mut();
        e.memoria.guardar(indice, claro.clone(), teto);
        e.decifrando.remove(&indice);
        Ok(claro)
    }

    async fn abrir_chunk(
        &self,
        indice: u32,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Bytes, Erro> {
        let linha = self
            .estado
            .borrow()
            .chunks
            .get(&indice)
            .cloned()
            .ok_or_else(|| Erro::NaoEncontrado(format!("chunk {indice}")))?;
        if let Some(k) = self.camada(c).await
            && let Some(item) = k.chunk(&linha.sha256)
            && let Some(claro) = self.abrir_comprimido(&k, item, prioridade, c).await?
        {
            return Ok(claro);
        }
        let pacote = self.indice(c).await?;
        let chave = self.chave(pacote.encryption.kid.as_deref(), c).await?;
        let url = self.url_de_chunk(&linha);
        let conferir = Conferir::Sha256(linha.sha256.clone());
        let cifrado = self
            .baixador
            .baixar(&url, prioridade, c, conferir, linha.bytes)
            .await?;
        let claro = decifrar(&chave, &cifra::aad(&pacote.package_id, indice), &cifrado).await?;
        Ok(Bytes::from(claro))
    }

    /// Várias texturas de cena de uma vez: cada chunk vem e é decifrado uma vez.
    /// Devolve as que vieram e os nomes das que faltaram.
    pub async fn texturas(
        &self,
        nomes: Vec<String>,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<(HashMap<String, Arc<Textura>>, Vec<String>), Erro> {
        let chunks = self.chunks_de(&nomes);
        let vindos = join_all(chunks.iter().map(|&i| self.chunk(i, prioridade, c))).await;
        for r in vindos {
            r?;
        }
        let vindas = join_all(nomes.iter().map(|n| self.textura(n, prioridade, c))).await;
        let (mut certas, mut faltando) = (HashMap::new(), Vec::new());
        for (nome, r) in nomes.into_iter().zip(vindas) {
            match r {
                Ok(t) => {
                    certas.insert(nome, t);
                }
                Err(Erro::Cancelado) => return Err(Erro::Cancelado),
                Err(e) => {
                    log::warn!("textura {nome}: {e}");
                    faltando.push(nome);
                }
            }
        }
        Ok((certas, faltando))
    }

    /// Bytes de chunks decifrados guardados agora.
    #[must_use]
    pub fn chunks_na_memoria(&self) -> usize {
        self.estado.borrow().memoria.bytes
    }

    /// Aperto de memória: apara os chunks; `tudo` também solta catálogos e referências mortas.
    pub(crate) fn soltar(&self, tudo: bool) {
        let mut e = self.estado.borrow_mut();
        e.texturas.retain(|_, t| t.strong_count() > 0);
        if tudo {
            e.memoria = MemoriaDeChunks::default();
            e.catalogos.clear();
        } else {
            let teto = if self.celular { 16 << 20 } else { 48 << 20 };
            e.memoria.aparar(teto);
        }
    }

    /// Solta os chunks da memória quando as texturas já subiram para a placa.
    pub fn soltar_chunks(&self) {
        self.estado.borrow_mut().memoria = MemoriaDeChunks::default();
    }

    #[must_use]
    pub fn tem_apelido(&self, fonte: &str) -> bool {
        self.estado.borrow().apelidos.contains_key(fonte)
    }

    fn pronta(&self, chave: &str) -> Option<Arc<Textura>> {
        self.estado.borrow().texturas.get(chave)?.upgrade()
    }

    fn lembrar(&self, chave: &str, t: Textura) -> Arc<Textura> {
        let t = Arc::new(t);
        self.estado
            .borrow_mut()
            .texturas
            .insert(chave.to_string(), Arc::downgrade(&t));
        t
    }

    /// Textura pelo nome que um `Material` traz: apelido dos chunks, ou arquivo solto.
    pub async fn textura(
        &self,
        nome: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Arc<Textura>, Erro> {
        if let Some(t) = self.pronta(nome) {
            return Ok(t);
        }
        if self.tem_apelido(nome) {
            return self.textura_do_pacote(nome, prioridade, c).await;
        }
        let ktx2 = nome.strip_suffix(".png").map(|b| format!("{b}.ktx2"));
        let listado = ktx2.as_deref().filter(|k| self.listado(k));
        let png = nome.ends_with(".png").then_some(nome);
        let ktx2 = if nome.ends_with(".ktx2") {
            Some(nome)
        } else {
            listado
        };
        let onde = Solta {
            ktx2,
            png,
            irmao: true,
            srgb: true,
        };
        self.textura_solta(nome, onde, prioridade, c).await
    }

    /// Textura de cena pelo nome ("/scenes/21_19/bsp/x.png"), tirada dos chunks.
    async fn textura_do_pacote(
        &self,
        fonte: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Arc<Textura>, Erro> {
        let apelido = self
            .estado
            .borrow()
            .apelidos
            .get(fonte)
            .cloned()
            .ok_or_else(|| Erro::NaoEncontrado(format!("apelido {fonte}")))?;
        let mut partes = Vec::with_capacity(apelido.chunk_segments.len());
        for t in &apelido.chunk_segments {
            let chunk = self.chunk(t.chunk_index, prioridade, c).await?;
            match t.offset.checked_add(t.length) {
                Some(fim) if t.length > 0 && fim <= chunk.len() => {
                    partes.push(chunk.slice(t.offset..fim));
                }
                _ => return Err(Erro::formato(fonte, "trecho fora do chunk")),
            }
        }
        let dados = match partes.as_slice() {
            [unica] => unica.clone(),
            _ => partes.concat().into(),
        };
        if dados.len() != apelido.ktx2_bytes {
            return Err(Erro::formato(fonte, "tamanho diferente do manifesto"));
        }
        let t = textura::de_ktx2(fonte, &dados, self.perfil.formato())?;
        Ok(self.lembrar(fonte, t))
    }

    /// Textura em arquivo solto (luz gravada, grama, anel, personagens). PNG só quando não há
    /// KTX2 nenhum, como no cliente anterior.
    pub async fn textura_solta(
        &self,
        nome: &str,
        onde: Solta<'_>,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Arc<Textura>, Erro> {
        let Solta {
            ktx2,
            png,
            irmao,
            srgb,
        } = onde;
        if let Some(t) = self.pronta(nome) {
            return Ok(t);
        }
        if let Some(ktx2) = ktx2 {
            let (caminho, resto) = ktx2.split_once('?').unwrap_or((ktx2, ""));
            let irmao = caminho
                .strip_suffix(".ktx2")
                .filter(|_| irmao)
                .map(|base| format!("{base}.{}.ktx2", self.perfil.nome()));
            // Como no cliente anterior, o irmão do formato da placa leva a versão do `.ktx2` listado.
            let versao = self
                .estado
                .borrow()
                .arquivos
                .get(caminho)
                .map(|a| format!("v={}", a.v));
            for url in irmao.iter().map(String::as_str).chain([caminho]) {
                let resto = match &versao {
                    Some(v) if resto.is_empty() && url != caminho => v,
                    _ => resto,
                };
                let url = if resto.is_empty() {
                    url.to_string()
                } else {
                    format!("{url}?{resto}")
                };
                match self.arquivo(&url, prioridade, c).await {
                    Ok(dados) => {
                        let mut t = textura::de_ktx2(nome, &dados, self.perfil.formato())?;
                        t.srgb = srgb;
                        return Ok(self.lembrar(nome, t));
                    }
                    Err(Erro::Http { status: 404, .. }) => {}
                    Err(e) => return Err(e),
                }
            }
        }
        let Some(png) = png else {
            return Err(Erro::NaoEncontrado(nome.to_string()));
        };
        let dados = self.arquivo(png, prioridade, c).await?;
        let t = textura::de_png(nome, &dados, false, srgb)?;
        Ok(self.lembrar(nome, t))
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn caminhos() {
        assert_eq!(
            juntar("/scenes/21_19/props/", "textures/a%20b.png"),
            "/scenes/21_19/props/textures/a b.png"
        );
        assert_eq!(juntar("/a/b/", "../c.bin"), "/a/c.bin");
        assert_eq!(juntar("/a/", "../../../etc"), "/etc");
    }

    #[test]
    fn perfil_como_no_referencia() {
        assert_eq!(Perfil::de_suporte(true, true), Some(Perfil::Bc7));
        assert_eq!(Perfil::de_suporte(true, false), Some(Perfil::Astc));
        assert_eq!(Perfil::de_suporte(false, false), None);
    }
}
