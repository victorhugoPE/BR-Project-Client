//! Onde achar cada som (`audio.js`, `worldaudio.js`, `steps.js`). Só dados: quem toca é `som`.
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::transporte::Transporte;
use bytes::Bytes;
use serde::Deserialize;
use std::collections::HashMap;
use std::rc::Rc;

/// `/audio/manifest.json`.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ManifestoDeAudio {
    /// Referência do jogo, minúscula ("itemsound.club_1") → caminho em `/audio/sfx/`.
    pub sfx: HashMap<String, String>,
    pub music: Vec<String>,
    /// Caminho em `/audio/` → versão.
    pub hashes: HashMap<String, String>,
    pub ios: Option<FichaIos>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct FichaIos {
    pub manifest: String,
    pub v: Option<String>,
}

/// `/audio/ios/manifest.json`: o mesmo som em formato que o iPhone toca.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ManifestoIos {
    /// "sfx/x/y.ogg" → versão.
    pub files: HashMap<String, String>,
    pub kinds: HashMap<String, TipoIos>,
}

#[derive(Debug, Default, Deserialize)]
pub struct TipoIos {
    pub ext: String,
}

impl ManifestoDeAudio {
    /// URL de um arquivo em `/audio/` ("sfx/x.ogg"), com a versão. `ios` é o manifesto do
    /// iPhone quando o aparelho não toca o formato original.
    #[must_use]
    pub fn url(&self, relativo: &str, ios: Option<&ManifestoIos>) -> String {
        if let Some((m, v)) = ios.and_then(|m| Some((m, m.files.get(relativo)?))) {
            let tipo = relativo.split('/').next().unwrap_or_default();
            let ext = m.kinds.get(tipo).map_or(".caf", |t| t.ext.as_str());
            let base = relativo.strip_suffix(".ogg").unwrap_or(relativo);
            return format!("/audio/ios/{base}{ext}?v={v}");
        }
        match self.hashes.get(relativo) {
            Some(v) => format!("/audio/{relativo}?v={v}"),
            None => format!("/audio/{relativo}"),
        }
    }

    /// `None`: o jogo não tem esse som.
    #[must_use]
    pub fn url_de_efeito(&self, referencia: &str, ios: Option<&ManifestoIos>) -> Option<String> {
        let rel = self.sfx.get(&referencia.to_ascii_lowercase())?;
        Some(self.url(&format!("sfx/{rel}"), ios))
    }

    /// Música pelo nome, com ou sem ".ogg".
    #[must_use]
    pub fn url_de_musica(&self, nome: &str, ios: Option<&ManifestoIos>) -> Option<String> {
        let arquivo = if nome.ends_with(".ogg") {
            nome.to_string()
        } else {
            format!("{nome}.ogg")
        };
        self.music
            .contains(&arquivo)
            .then(|| self.url(&format!("music/{arquivo}"), ios))
    }
}

/// `/scenes/<mapa>/audio.json`. Posições e caixas em unidades L2.
#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AudioDoMapa {
    pub default_song: Option<String>,
    pub music: Vec<VolumeDeMusica>,
    pub ambient: Vec<SomAmbiente>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct VolumeDeMusica {
    #[serde(default)]
    pub songs: Vec<String>,
    pub bounds: Caixa,
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Caixa {
    pub min: [f32; 3],
    pub max: [f32; 3],
}

#[derive(Debug, Clone, Deserialize)]
pub struct SomAmbiente {
    pub sound: String,
    pub position: [f32; 3],
    /// Ausente: o padrão do motor.
    pub radius: Option<f32>,
    /// Ausente: 250.
    pub volume: Option<f32>,
    pub pitch: Option<f32>,
    /// Dia, noite, água.
    #[serde(rename = "type")]
    pub tipo: Option<i32>,
    pub random: Option<f32>,
}

/// `/scenes/<mapa>/steps.json`: som de pisar de cada objeto (índice no `scene.json`).
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct PassosDoMapa {
    pub props: HashMap<String, Vec<usize>>,
    pub names: Vec<String>,
}

impl PassosDoMapa {
    #[must_use]
    pub fn do_objeto(&self, indice: usize) -> Vec<&str> {
        self.props
            .get(&indice.to_string())
            .into_iter()
            .flatten()
            .filter_map(|&n| self.names.get(n).map(String::as_str))
            .collect()
    }
}

/// `/audio/stepnotify.json`: bancos por superfície e o instante de cada pisada por animação.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct NotasDePasso {
    /// Superfície → "walk"/"run" → referências de som.
    pub banks: HashMap<String, HashMap<String, Vec<String>>>,
    /// Modelo de personagem ("elf_f") → clipes.
    pub pawns: HashMap<String, Peao>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Peao {
    pub clips: HashMap<String, ClipeDePasso>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct ClipeDePasso {
    pub gait: String,
    pub steps: Vec<Pisada>,
}

#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(default)]
pub struct Pisada {
    /// Fração do clipe tocado.
    pub u: f32,
    pub radius: f32,
    pub volume: f32,
}

impl<T: Transporte + 'static> Arquivos<T> {
    pub async fn audio(&self, c: &Cancelamento) -> Result<Rc<ManifestoDeAudio>, Erro> {
        self.pacote.catalogo("/audio/manifest.json", c).await
    }

    pub async fn audio_ios(&self, c: &Cancelamento) -> Result<Option<Rc<ManifestoIos>>, Erro> {
        match self.audio(c).await?.ios.clone() {
            Some(f) => self
                .pacote
                .catalogo(&format!("/audio/{}", f.manifest), c)
                .await
                .map(Some),
            None => Ok(None),
        }
    }

    pub async fn notas_de_passo(&self, c: &Cancelamento) -> Result<Rc<NotasDePasso>, Erro> {
        self.pacote.catalogo("/audio/stepnotify.json", c).await
    }

    /// `None` se o mapa não tem.
    pub async fn audio_do_mapa(
        &self,
        tile: &str,
        c: &Cancelamento,
    ) -> Result<Option<AudioDoMapa>, Erro> {
        self.json_do_mapa(tile, "audio.json", c).await
    }

    pub async fn passos_do_mapa(
        &self,
        tile: &str,
        c: &Cancelamento,
    ) -> Result<Option<PassosDoMapa>, Erro> {
        self.json_do_mapa(tile, "steps.json", c).await
    }

    pub(crate) async fn json_do_mapa<V: serde::de::DeserializeOwned>(
        &self,
        tile: &str,
        nome: &str,
        c: &Cancelamento,
    ) -> Result<Option<V>, Erro> {
        self.pacote.versoes(c).await;
        let url = format!("/scenes/{tile}/{nome}");
        match self.opcional(&url, Prioridade::P1, c).await? {
            Some(d) => crate::erro::json(&url, &d).map(Some),
            None => Ok(None),
        }
    }

    /// Bytes de uma URL dada por [`ManifestoDeAudio`]; com versão, fica no cache.
    pub async fn som(&self, url: &str, p: Prioridade, c: &Cancelamento) -> Result<Bytes, Erro> {
        self.pacote.arquivo(url, p, c).await
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn urls_com_versao_e_no_iphone() {
        let m: ManifestoDeAudio = serde_json::from_str(
            r#"{"sfx":{"a.b":"a/b.ogg"},"music":["x.ogg"],"hashes":{"sfx/a/b.ogg":"12"}}"#,
        )
        .unwrap();
        assert_eq!(
            m.url_de_efeito("A.B", None).unwrap(),
            "/audio/sfx/a/b.ogg?v=12"
        );
        assert_eq!(m.url_de_musica("x", None).unwrap(), "/audio/music/x.ogg");
        assert!(m.url_de_efeito("nada", None).is_none());
        let ios: ManifestoIos =
            serde_json::from_str(r#"{"files":{"sfx/a/b.ogg":"9"},"kinds":{"sfx":{"ext":".m4a"}}}"#)
                .unwrap();
        assert_eq!(
            m.url_de_efeito("a.b", Some(&ios)).unwrap(),
            "/audio/ios/sfx/a/b.m4a?v=9"
        );
    }
}
