//! Download, cache, criptografia, texturas e leitores dos arquivos do cliente anterior.
//!
//! Sem GPU: entrega bytes e estruturas simples. Tudo roda numa thread só (Worker no navegador);
//! o trabalho pesado (decifrar, zstd, PNG, glTF) são funções puras, que podem ir para outro Worker.
pub mod agendador;
pub mod baixador;
pub mod cache;
pub mod cancelar;
pub mod drops;
pub mod efeitos;
pub mod emissores;
pub mod erro;
pub mod leitores;
pub mod mapa;
mod memoria;
pub mod pacote;
pub mod portas;
pub mod seres;
pub mod sons;
pub mod textura;
pub mod transporte;

pub use agendador::{Limites, Perfil as PerfilRede, Pressao, Prioridade};
pub use baixador::Baixador;
pub use bytes::Bytes;
pub use cancelar::Cancelamento;
pub use erro::Erro;
pub use pacote::{Pacote, Perfil};
pub use textura::{Formato, Textura};
pub use transporte::{Resposta, Transporte};

use bytes::Bytes as Dados;
use cache::Cache;
use contratos::modelo::Modelo;
use futures_util::future::join_all;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::{Arc, Weak};

/// A porta de entrada: `carregar_mapa`, `carregar_anel`, `carregar_criatura`,
/// `carregar_personagem` e `textura`.
pub struct Arquivos<T> {
    pub pacote: Pacote<T>,
    modelos: RefCell<HashMap<String, Weak<Modelo>>>,
    /// Modelos com o material trocado (rosto, textura da armadura), pela mesma chave estável.
    variantes: RefCell<HashMap<String, Weak<Modelo>>>,
    /// Lidas por `carregar_portas`; daí em diante o mapa sai sem as assadas.
    portas: RefCell<Option<Rc<portas::Portas>>>,
}

impl<T: Transporte + 'static> Arquivos<T> {
    #[must_use]
    pub fn novo(
        transporte: T,
        cache: Rc<dyn Cache>,
        textura: Perfil,
        rede: agendador::Perfil,
    ) -> Self {
        let baixador = Baixador::novo(transporte, cache, Limites::de(rede));
        Self {
            pacote: Pacote::novo(baixador, textura, rede.celular),
            modelos: RefCell::default(),
            variantes: RefCell::default(),
            portas: RefCell::default(),
        }
    }

    /// Apara o cache em disco até o teto do cliente anterior; chamar depois de uma carga.
    pub async fn aparar_cache(&self) -> usize {
        let teto = cache::teto_de_disco(self.pacote.celular);
        cache::aparar(self.pacote.baixador.cache().as_ref(), teto).await
    }

    /// glTF solto (com os `.bin` ao lado). Quem pede o mesmo modelo recebe o mesmo `Arc`.
    pub async fn modelo(
        &self,
        url: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Arc<Modelo>, Erro> {
        if let Some(m) = self.modelos.borrow().get(url).and_then(Weak::upgrade) {
            return Ok(m);
        }
        let pasta = url.rsplit_once('/').map_or("/", |(p, _)| p);
        let texto = self.pacote.arquivo(url, p, c).await?;
        let buffers: Vec<Result<Dados, Erro>> = join_all(
            leitores::gltf::buffers_de(url, &texto)?
                .iter()
                .map(|b| async move {
                    let caminho = pacote::juntar(pasta, b);
                    self.pacote.arquivo(&caminho, p, c).await
                }),
        )
        .await;
        let buffers = buffers.into_iter().collect::<Result<Vec<_>, _>>()?;
        let modelo = Arc::new(leitores::gltf::ler(url, &texto, &buffers, pasta)?);
        Ok(guardar(&self.modelos, url.to_string(), modelo))
    }

    /// Cópia de `url` mudada por `mudar`. `chave` diz a mudança: a mesma chave dá o mesmo `Arc`
    /// enquanto alguém o segurar (o fio e a placa identificam o modelo por ele).
    pub(crate) async fn variante(
        &self,
        url: &str,
        chave: &str,
        p: Prioridade,
        c: &Cancelamento,
        mudar: impl FnOnce(&mut Modelo),
    ) -> Result<Arc<Modelo>, Erro> {
        let chave = format!("{url}|{chave}");
        let guardada = self.variantes.borrow().get(&chave).and_then(Weak::upgrade);
        if let Some(m) = guardada {
            return Ok(m);
        }
        let mut novo = Arc::unwrap_or_clone(self.modelo(url, p, c).await?);
        mudar(&mut novo);
        Ok(guardar(&self.variantes, chave, Arc::new(novo)))
    }
}

/// Dois pedidos ao mesmo tempo: o segundo a chegar fica com o modelo do primeiro.
fn guardar(
    onde: &RefCell<HashMap<String, Weak<Modelo>>>,
    chave: String,
    modelo: Arc<Modelo>,
) -> Arc<Modelo> {
    let mut onde = onde.borrow_mut();
    if let Some(m) = onde.get(&chave).and_then(Weak::upgrade) {
        return m;
    }
    onde.insert(chave, Arc::downgrade(&modelo));
    modelo
}

#[cfg(test)]
mod ondas;
#[cfg(test)]
mod rede_ruim;
#[cfg(test)]
mod regressoes;
#[cfg(test)]
mod regressoes_mapas;
