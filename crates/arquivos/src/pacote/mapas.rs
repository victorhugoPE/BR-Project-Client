//! Os pacotes de mapa (`ferramentas/juntar-mapas.mjs`): os arquivos pequenos de um mapa num pedido
//! só, ou dois. Valem enquanto a carga do mapa dura. O que eles não têm, não entregam ou têm em
//! outra versão vem solto, pelo caminho de sempre.
use super::camada::Item;
use super::{Estado, Pacote};
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::{Erro, json};
use crate::transporte::Transporte;
use bytes::Bytes;
use futures_util::FutureExt;
use futures_util::future::{LocalBoxFuture, Shared};
use serde::Deserialize;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ops::Range;
use std::rc::Rc;

const PASTA: &str = "/rs/dados/pacote";

/// `Anel`: o que o vizinho visto de longe pede. `Mapa`: o resto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Grupo {
    Anel,
    Mapa,
}

/// Em que pacote o arquivo do mapa estaria. A mesma regra de nomes do `juntar-mapas.mjs`.
fn grupo_de(nome: &str, perfil: &str) -> Option<Grupo> {
    match nome {
        "ring.json" | "heightmap.u16" | "terrain-edges.json" | "terrain-topology.json" => {
            Some(Grupo::Anel)
        }
        "bsp.gltf" | "bsp.bin" | "decolayers.json" | "decolayers.bin" | "timedlights.json" => {
            Some(Grupo::Mapa)
        }
        _ => {
            let irmao = || nome.strip_suffix(".ktx2")?.strip_suffix(perfil);
            let deco = nome.starts_with("decos/")
                && (nome.ends_with(".gltf")
                    || nome.ends_with(".bin")
                    || irmao().is_some_and(|i| i.ends_with('.')));
            let mistura = nome.starts_with("textures/") && nome.ends_with(".png");
            (deco || mistura).then_some(Grupo::Mapa)
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
struct DoMapa {
    anel: Option<Item>,
    mapa: Option<Item>,
}

#[derive(Debug, Deserialize)]
pub struct IndiceDeMapas {
    versao: u32,
    kid: String,
    mapas: HashMap<String, DoMapa>,
}

impl IndiceDeMapas {
    pub fn ler(onde: &str, bytes: &[u8]) -> Result<Self, Erro> {
        let i: Self = json(onde, bytes)?;
        let certo = |i: &Option<Item>| i.as_ref().is_none_or(Item::valido);
        let certos = i.mapas.values().all(|m| certo(&m.anel) && certo(&m.mapa));
        if i.versao != 1 || !certos {
            return Err(Erro::formato(onde, "índice de mapas não suportado"));
        }
        Ok(i)
    }

    fn item(&self, tile: &str, grupo: Grupo) -> Option<&Item> {
        let m = self.mapas.get(tile)?;
        match grupo {
            Grupo::Anel => m.anel.as_ref(),
            Grupo::Mapa => m.mapa.as_ref(),
        }
    }
}

#[derive(Deserialize)]
struct Cabecalho {
    /// `[nome, bytes, começo do SHA-256 que dá a versão]`, na ordem em que os dados vêm.
    arquivos: Vec<(String, usize, String)>,
}

/// Um pacote aberto: `[u32 do tamanho do índice][índice em JSON][arquivos, um depois do outro]`.
#[derive(Debug)]
pub struct Aberto {
    dados: Bytes,
    arquivos: HashMap<String, (Range<usize>, String)>,
}

impl Aberto {
    pub fn ler(onde: &str, dados: Bytes) -> Result<Self, Erro> {
        let ruim = |m| Erro::formato(onde, m);
        let n = dados
            .first_chunk::<4>()
            .ok_or_else(|| ruim("pacote curto"))?;
        let inicio = usize::try_from(u32::from_le_bytes(*n))
            .ok()
            .and_then(|n| n.checked_add(4))
            .filter(|&n| n <= dados.len())
            .ok_or_else(|| ruim("índice cortado"))?;
        let cabecalho: Cabecalho = json(onde, &dados[4..inicio])?;
        let mut arquivos = HashMap::with_capacity(cabecalho.arquivos.len());
        let mut de = inicio;
        for (nome, bytes, versao) in cabecalho.arquivos {
            let fora = nome.split('/').any(|p| matches!(p, "" | "." | ".."));
            let ate = de.checked_add(bytes).filter(|&a| a <= dados.len());
            let ate = ate.ok_or_else(|| ruim("arquivo cortado"))?;
            if fora || arquivos.insert(nome, (de..ate, versao)).is_some() {
                return Err(ruim("nome de arquivo recusado"));
            }
            de = ate;
        }
        if de != dados.len() {
            return Err(ruim("sobra depois do último arquivo"));
        }
        Ok(Self { dados, arquivos })
    }

    /// Cópia própria, para o pacote inteiro poder ser solto no fim da carga. `versao`: a do
    /// manifesto da cena; diferente da empacotada, o arquivo mudou.
    #[must_use]
    pub fn arquivo(&self, nome: &str, versao: &str) -> Option<Bytes> {
        let (onde, empacotada) = self.arquivos.get(nome)?;
        empacotada
            .starts_with(versao)
            .then(|| Bytes::copy_from_slice(&self.dados[onde.clone()]))
    }
}

type Vindo = Shared<LocalBoxFuture<'static, Result<Option<Rc<Aberto>>, Erro>>>;

struct Aberta {
    usos: u32,
    /// O download e a maior pressa com que foi pedido.
    voo: Option<(Vindo, Rc<Cell<Prioridade>>)>,
}

/// Os pacotes dos mapas que estão carregando.
#[derive(Default)]
pub(super) struct Abertos(HashMap<(String, Grupo), Aberta>);

impl Abertos {
    #[cfg(test)]
    fn quantos(&self) -> usize {
        self.0.len()
    }
}

/// Enquanto existe, os arquivos do mapa vêm do pacote; o último a sair o solta da memória.
pub(crate) struct Uso {
    estado: Rc<RefCell<Estado>>,
    chaves: Vec<(String, Grupo)>,
}

impl Drop for Uso {
    fn drop(&mut self) {
        let mut soltas = Vec::new();
        {
            let mut e = self.estado.borrow_mut();
            for chave in self.chaves.drain(..) {
                if let Some(a) = e.abertos.0.get_mut(&chave) {
                    a.usos -= 1;
                    if a.usos == 0 {
                        soltas.extend(e.abertos.0.remove(&chave));
                    }
                }
            }
        }
        // Fora do empréstimo: o download largado tem uma cópia de `Pacote` dentro.
        drop(soltas);
    }
}

impl<T: Transporte + 'static> Pacote<T> {
    pub(crate) fn usar_mapa(&self, tile: &str, grupos: &[Grupo]) -> Uso {
        let chaves: Vec<_> = grupos.iter().map(|&g| (tile.to_string(), g)).collect();
        let mut e = self.estado.borrow_mut();
        for chave in &chaves {
            let nova = Aberta { usos: 0, voo: None };
            e.abertos.0.entry(chave.clone()).or_insert(nova).usos += 1;
        }
        Uso {
            estado: Rc::clone(&self.estado),
            chaves,
        }
    }

    /// Quantos pacotes de mapa estão sendo segurados.
    #[cfg(test)]
    pub(crate) fn mapas_abertos(&self) -> usize {
        self.estado.borrow().abertos.quantos()
    }

    /// O índice dos pacotes de mapa, lido uma vez. Falha de rede vale só para este pedido.
    pub(super) async fn indice_de_mapas(&self, c: &Cancelamento) -> Option<Rc<IndiceDeMapas>> {
        if let Some(i) = self.estado.borrow().mapas.clone() {
            return i;
        }
        let url = format!("{}/mapas-{}.json", PASTA, self.perfil.nome());
        let dados = self
            .baixador
            .baixar(&url, Prioridade::P0, c, crate::baixador::Conferir::Nada, 0)
            .await;
        let lido = match dados {
            Ok(d) => IndiceDeMapas::ler(&url, &d)
                .inspect_err(|e| log::warn!("pacotes de mapa: {e}"))
                .ok()
                .map(Rc::new),
            Err(Erro::Http { status: 404, .. }) => None,
            Err(_) => return None,
        };
        self.estado.borrow_mut().mapas = Some(lido.clone());
        lido
    }

    fn url_do_pacote(&self, item: &Item) -> String {
        format!("{}/mapas-{}/{}.bin", PASTA, self.perfil.nome(), item.0)
    }

    /// `None`: o pedido segue pelo arquivo solto.
    pub(super) async fn arquivo_do_mapa(
        &self,
        caminho: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Option<Bytes>, Erro> {
        let limpo = caminho.split_once('?').map_or(caminho, |(p, _)| p);
        let Some((tile, nome)) = limpo
            .strip_prefix("/scenes/")
            .and_then(|r| r.split_once('/'))
        else {
            return Ok(None);
        };
        let Some(grupo) = grupo_de(nome, self.perfil.nome()) else {
            return Ok(None);
        };
        let Some((voo, versao)) = self.pedir_pacote(tile, grupo, limpo, prioridade) else {
            return Ok(None);
        };
        let aberto = c.correr(voo).await?;
        Ok(aberto.and_then(|a| a.arquivo(nome, &versao)))
    }

    /// O download do pacote (o mesmo para todos) e a versão que o manifesto dá ao arquivo.
    fn pedir_pacote(
        &self,
        tile: &str,
        grupo: Grupo,
        caminho: &str,
        prioridade: Prioridade,
    ) -> Option<(Vindo, String)> {
        let mut apressar = None;
        let pedido = {
            let mut guardado = self.estado.borrow_mut();
            let e = &mut *guardado;
            let aberta = e.abertos.0.get_mut(&(tile.to_string(), grupo))?;
            // O irmão do formato da placa leva a versão do `.ktx2` listado.
            let sufixo = format!(".{}.ktx2", self.perfil.nome());
            let versao = e.arquivos.get(caminho).or_else(|| {
                let base = caminho.strip_suffix(&sufixo)?;
                e.arquivos.get(&format!("{base}.ktx2"))
            });
            let versao = versao?.v.clone();
            let voo = match &aberta.voo {
                Some((voo, pressa)) => {
                    if prioridade < pressa.get() {
                        pressa.set(prioridade);
                        let item = e.mapas.iter().flatten().find_map(|i| i.item(tile, grupo));
                        apressar = item.map(|i| self.url_do_pacote(i));
                    }
                    voo.clone()
                }
                None => {
                    let pressa = Rc::new(Cell::new(prioridade));
                    let (eu, tile, p) = (self.clone(), tile.to_string(), Rc::clone(&pressa));
                    let voo = async move { Ok(eu.trazer_pacote(&tile, grupo, &p).await) }
                        .boxed_local()
                        .shared();
                    aberta.voo = Some((voo.clone(), pressa));
                    voo
                }
            };
            Some((voo, versao))
        };
        if let Some(url) = apressar {
            self.baixador.promover(&url, prioridade);
        }
        pedido
    }

    async fn trazer_pacote(
        &self,
        tile: &str,
        grupo: Grupo,
        pressa: &Cell<Prioridade>,
    ) -> Option<Rc<Aberto>> {
        // Quem cancela larga o future; aqui não há o que cancelar à parte.
        let c = Cancelamento::novo();
        let indice = self.indice_de_mapas(&c).await?;
        let item = indice.item(tile, grupo)?;
        let url = self.url_do_pacote(item);
        self.trazer_comprimido(&url, &indice.kid, item, pressa.get(), &c)
            .await
            .and_then(|d| Aberto::ler(&item.0, d))
            .inspect_err(|e| log::warn!("pacote do mapa {tile}: {e}"))
            .ok()
            .map(Rc::new)
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[allow(clippy::unwrap_used, clippy::panic)]
mod prova;
#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes;
