//! Dados das magias e efeitos para o crate `efeitos`: os mesmos arquivos de `/gamedata/` do cliente anterior
//! e as texturas de `/fx-ktx2/` (`fx-ktx2.js`). Só bytes e texturas.
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::emissores::RECURSOS;
use crate::erro::Erro;
use crate::textura::{self, Textura};
use crate::transporte::Transporte;
use bytes::Bytes;
use futures_util::future::join_all;
use serde::Deserialize;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

const MANIFESTO_FX: &str = "/fx-ktx2/manifest.json";

/// Cada campo é o arquivo como o servidor o entrega.
#[derive(Debug, Clone)]
pub struct DadosDeEfeitos {
    /// `effectclasses.json`: as classes que as magias usam.
    pub classes: Bytes,
    pub magias: Bytes,
    pub nativo: Bytes,
    pub tiros: Bytes,
    pub animacoes: Bytes,
    pub malhas_json: Bytes,
    pub malhas_bin: Bytes,
}

#[derive(Deserialize)]
struct ManifestoFx {
    format: String,
    /// "/native_utx/Pacote/nome" ou "/assets/particles/x.png" → arquivo.
    entries: HashMap<String, EntradaFx>,
}

#[derive(Deserialize)]
struct EntradaFx {
    path: String,
    #[serde(default)]
    v: String,
}

impl ManifestoFx {
    fn achar(&self, nome: &str) -> Option<&EntradaFx> {
        let chave = nome.split(['?', '#']).next().unwrap_or(nome);
        let chave = if chave.starts_with('/') {
            chave.to_string()
        } else {
            format!("/native_utx/{chave}")
        };
        self.entries.get(&chave).or_else(|| {
            self.entries
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(&chave))
                .map(|(_, v)| v)
        })
    }
}

impl<T: Transporte + 'static> Arquivos<T> {
    pub async fn carregar_dados_de_efeitos(
        &self,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<DadosDeEfeitos, Erro> {
        self.pacote.versoes(c).await;
        let nomes = [
            "effectclasses.json",
            "skillvfx.json",
            "skillfx-native.json",
            "soulshot.json",
            "skillanim.json",
            "skillmesh.json",
            "skillmesh.bin",
        ];
        let vindos = join_all(nomes.map(|n| async move {
            let url = format!("/gamedata/{n}");
            self.pacote.arquivo(&url, p, c).await
        }))
        .await;
        let mut v = vindos.into_iter();
        let mut proximo = || {
            v.next()
                .unwrap_or_else(|| Err(Erro::NaoEncontrado("dados de efeito".into())))
        };
        Ok(DadosDeEfeitos {
            classes: proximo()?,
            magias: proximo()?,
            nativo: proximo()?,
            tiros: proximo()?,
            animacoes: proximo()?,
            malhas_json: proximo()?,
            malhas_bin: proximo()?,
        })
    }

    /// `lineageeffect.json`: todas as classes (auras de chefe, cúbicos); só quando preciso.
    pub async fn classes_de_efeito(&self, c: &Cancelamento) -> Result<Bytes, Erro> {
        self.pacote.versoes(c).await;
        self.pacote
            .arquivo("/gamedata/lineageeffect.json", Prioridade::P1, c)
            .await
    }

    /// Emissores de fumaça do mapa (`smoke.json`), se houver.
    pub async fn fumaca_do_mapa(
        &self,
        tile: &str,
        c: &Cancelamento,
    ) -> Result<Option<Bytes>, Erro> {
        self.pacote.versoes(c).await;
        let url = format!("/scenes/{tile}/smoke.json");
        self.opcional(&url, Prioridade::P2, c).await
    }

    /// KTX2 de uma textura de efeito ("Pacote/nome" ou "/assets/particles/x.png"): o nativo do
    /// aparelho; sem ele, o Basis. O que o manifesto do cliente anterior não tem é procurado no dos
    /// emissores dos mapas.
    pub async fn ktx2_de_efeito(
        &self,
        nome: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Bytes, Erro> {
        let m = self.manifesto_fx(MANIFESTO_FX, c).await?;
        if let Some(e) = m.achar(nome) {
            return self.ktx2_da_entrada("/fx-ktx2", e, p, c).await;
        }
        match self
            .manifesto_fx(&format!("{RECURSOS}/manifest.json"), c)
            .await
        {
            Ok(m) => {
                if let Some(e) = m.achar(nome) {
                    return self.ktx2_da_entrada(RECURSOS, e, p, c).await;
                }
            }
            Err(Erro::Http { status: 404, .. }) => {}
            Err(e) => return Err(e),
        }
        Err(Erro::NaoEncontrado(format!("textura de efeito {nome}")))
    }

    async fn manifesto_fx(&self, url: &str, c: &Cancelamento) -> Result<Rc<ManifestoFx>, Erro> {
        let m = self.pacote.catalogo::<ManifestoFx>(url, c).await?;
        if m.format != "elbera-ktx2-fx-manifest" {
            return Err(Erro::formato(url, "formato desconhecido"));
        }
        Ok(m)
    }

    async fn ktx2_da_entrada(
        &self,
        raiz: &str,
        e: &EntradaFx,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Bytes, Erro> {
        let base = e.path.strip_suffix(".ktx2").unwrap_or(&e.path);
        let nativo = format!("{raiz}/{base}.{}.ktx2?v={}", self.pacote.perfil.nome(), e.v);
        match self.opcional(&nativo, p, c).await? {
            Some(d) => Ok(d),
            None => {
                let url = format!("{raiz}/{}?v={}", e.path, e.v);
                self.pacote.arquivo(&url, p, c).await
            }
        }
    }

    /// Pronta para desenhar. O arquivo pode dizer que a cor é linear; o cliente anterior sempre a lê como sRGB
    /// (`loadFxTexture`), e sem isso o anel do alvo sai estourado.
    pub async fn textura_de_efeito(
        &self,
        nome: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Arc<Textura>, Erro> {
        let dados = self.ktx2_de_efeito(nome, p, c).await?;
        let mut t = textura::de_ktx2(nome, &dados, self.pacote.perfil.formato())?;
        t.srgb = true;
        Ok(Arc::new(t))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn chave_do_manifesto() {
        let m: ManifestoFx = serde_json::from_str(
            r#"{"format":"x","entries":{"/native_utx/P/a":{"path":"fx/P/a.ktx2"},
                "/assets/particles/f.png":{"path":"particles/f.ktx2"}}}"#,
        )
        .unwrap();
        assert_eq!(m.achar("P/a").unwrap().path, "fx/P/a.ktx2");
        assert_eq!(m.achar("p/A").unwrap().path, "fx/P/a.ktx2");
        assert!(m.achar("/assets/particles/f.png?v=1").is_some());
        assert!(m.achar("P/b").is_none());
    }
}
