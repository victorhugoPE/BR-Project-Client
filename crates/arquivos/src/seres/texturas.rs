//! Texturas de personagens, armaduras, armas, monstros e rostos (`character-ktx2.js`).
//! Só o perfil ASTC tem irmãos nativos deles; no BC7 o KTX2 Basis é transcodificado.
use crate::Arquivos;
use crate::Perfil;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::mapa::tipos::Texturas;
use crate::pacote::Solta;
use crate::textura::Textura;
use crate::transporte::Transporte;
use futures_util::future::join_all;
use serde::Deserialize;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

#[derive(Deserialize)]
pub(crate) struct Indice {
    format: String,
    /// "models/x.png" → [versão, "srgb" | "linear"].
    entries: HashMap<String, (String, String)>,
}

const INDICE: &str = "/characters/ktx2/runtime-manifest.json";

impl<T: Transporte + 'static> Arquivos<T> {
    /// Qualquer textura citada por um `Material`: de mapa, de criatura, de personagem ou rosto.
    /// `metade`: nível a menos, para outros jogadores no celular.
    pub async fn textura(
        &self,
        nome: &str,
        metade: bool,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Arc<Textura>, Erro> {
        let astc = self.pacote.perfil == Perfil::Astc;
        let (pasta, chave) = if let Some(k) = nome.strip_prefix("/characters/") {
            ("/characters/ktx2/", k)
        } else if let Some(k) = nome.strip_prefix("/faces/") {
            ("/faces/", k)
        } else {
            return self.pacote.textura(nome, p, c).await;
        };
        let base = chave
            .strip_suffix(".png")
            .ok_or_else(|| Erro::NaoEncontrado(nome.to_string()))?;
        let (mut consulta, mut srgb) = (String::new(), true);
        if pasta != "/faces/" {
            let indice = self.indice_de_texturas(Prioridade::P0, c).await?;
            if indice.format != "elbera-character-ktx2-runtime-v1" {
                return Err(Erro::formato(INDICE, "formato desconhecido"));
            }
            let (v, cor) = indice
                .entries
                .get(chave)
                .ok_or_else(|| Erro::NaoEncontrado(format!("{nome} sem KTX2")))?;
            consulta = format!("?v={v}");
            srgb = cor == "srgb";
        }
        // A metade é um arquivo à parte, sem o mapa maior.
        if astc && metade {
            let url = format!("{pasta}{base}.astc-half.ktx2{consulta}");
            let nome_metade = format!("{nome}#metade");
            match self
                .pacote
                .textura_solta(
                    &nome_metade,
                    Solta {
                        ktx2: Some(&url),
                        png: None,
                        irmao: false,
                        srgb,
                    },
                    p,
                    c,
                )
                .await
            {
                Ok(t) => return Ok(t),
                Err(Erro::Cancelado) => return Err(Erro::Cancelado),
                Err(_) => {}
            }
        }
        let ktx2 = format!("{pasta}{base}.ktx2{consulta}");
        self.pacote
            .textura_solta(
                nome,
                Solta {
                    ktx2: Some(&ktx2),
                    png: None,
                    irmao: astc,
                    srgb,
                },
                p,
                c,
            )
            .await
    }

    pub(crate) async fn indice_de_texturas(
        &self,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Rc<Indice>, Erro> {
        self.pacote.catalogo_com(INDICE, p, c).await
    }

    /// Várias de uma vez; o que não veio sai na lista.
    pub(crate) async fn texturas_de(
        &self,
        mut nomes: Vec<String>,
        metade: bool,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<(Texturas, Vec<String>), Erro> {
        nomes.sort();
        nomes.dedup();
        let vindas = join_all(nomes.iter().map(|n| self.textura(n, metade, p, c))).await;
        let (mut certas, mut faltando) = (Texturas::new(), Vec::new());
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
}
