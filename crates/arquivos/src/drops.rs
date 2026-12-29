//! Item no chão (`drops.js`): `/gamedata/dropmesh.json` diz a malha de cada item.
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::mapa::tipos::Texturas;
use crate::transporte::Transporte;
use contratos::modelo::Modelo;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Arc;

/// Malha de `DropItems` fica esta altura acima do chão, além do raio do item (L2).
const FOLGA_UU: f32 = 2.0;

#[derive(Deserialize)]
struct Linha {
    #[serde(default)]
    m: Vec<usize>,
    #[serde(default)]
    t: Vec<usize>,
    #[serde(default)]
    r: f32,
    #[serde(default)]
    h: f32,
    #[serde(default)]
    dt: i32,
    #[serde(default)]
    at: i32,
    s: Option<usize>,
}

#[derive(Deserialize)]
struct Tabela {
    items: HashMap<String, Linha>,
    meshes: Vec<String>,
    #[serde(default)]
    textures: Vec<String>,
    #[serde(default)]
    sounds: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RegistroDeDrop {
    /// "lineageweapons" ou "dropitems".
    pub pacote: String,
    pub objeto: String,
    /// Todas as malhas do registro (arma dupla tem duas); desenha-se a primeira.
    pub malhas: Vec<String>,
    pub texturas: Vec<String>,
    /// Cilindro do item, L2.
    pub raio: f32,
    pub altura: f32,
    pub tipo: i32,
    pub animacao: i32,
    pub som: Option<String>,
}

impl Tabela {
    fn registro(&self, item: i32) -> Option<RegistroDeDrop> {
        let l = self.items.get(&item.to_string())?;
        let malhas: Vec<String> =
            l.m.iter()
                .filter_map(|&i| self.meshes.get(i).cloned())
                .collect();
        let (pacote, objeto) = malhas.first()?.split_once('.')?;
        Some(RegistroDeDrop {
            pacote: pacote.to_string(),
            objeto: objeto.to_string(),
            texturas: l
                .t
                .iter()
                .filter_map(|&i| self.textures.get(i).cloned())
                .collect(),
            raio: l.r,
            altura: l.h,
            tipo: l.dt,
            animacao: l.at,
            som: l.s.and_then(|i| self.sounds.get(i).cloned()),
            malhas,
        })
    }
}

#[derive(Deserialize)]
struct Lista {
    models: Vec<Entrada>,
}

#[derive(Deserialize)]
struct Entrada {
    id: String,
    gltf: String,
}

#[derive(Debug, Clone)]
pub struct Largado {
    pub registro: RegistroDeDrop,
    /// `None`: o cliente anterior não tem a malha e mostra o marcador.
    pub modelo: Option<Arc<Modelo>>,
    pub lacuna: Option<String>,
    /// Altura do modelo sobre o ponto do chão, L2.
    pub repouso: f32,
    pub texturas: Texturas,
    pub faltando: Vec<String>,
}

impl<T: Transporte + 'static> Arquivos<T> {
    /// `Ok(None)`: o item não tem malha de chão em tabela nenhuma.
    pub async fn carregar_drop(
        &self,
        item: i32,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Option<Largado>, Erro> {
        let tabela = self
            .pacote
            .catalogo::<Tabela>("/gamedata/dropmesh.json", c)
            .await?;
        let Some(registro) = tabela.registro(item) else {
            return Ok(None);
        };
        let de_item = registro.pacote == "dropitems";
        let pasta = match registro.pacote.as_str() {
            "dropitems" => Some("/characters/dropitems/"),
            "lineageweapons" => Some("/characters/weapons/"),
            _ => None,
        };
        let mut lacuna = None;
        let mut modelo = None;
        match pasta {
            Some(pasta) => {
                let lista = self
                    .pacote
                    .catalogo::<Lista>(&format!("{pasta}manifest.json"), c)
                    .await?;
                let entrada = lista
                    .models
                    .iter()
                    .find(|e| e.id.eq_ignore_ascii_case(&registro.objeto));
                match entrada {
                    Some(e) => {
                        modelo = Some(self.modelo(&format!("{pasta}{}", e.gltf), p, c).await?);
                    }
                    None => lacuna = Some(format!("{}: fora da lista", registro.objeto)),
                }
            }
            None => lacuna = Some(format!("pacote {} sem malha", registro.pacote)),
        }
        let nomes = modelo
            .iter()
            .flat_map(|m| m.materiais.iter().filter_map(|m| m.textura.clone()))
            .collect();
        let (texturas, faltando) = self.texturas_de(nomes, false, p, c).await?;
        Ok(Some(Largado {
            repouso: registro.altura + if de_item { FOLGA_UU } else { 0.0 },
            registro,
            modelo,
            lacuna,
            texturas,
            faltando,
        }))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn registro_separa_o_pacote() {
        let t: Tabela = serde_json::from_str(
            r#"{"items":{"57":{"m":[0],"t":[0],"r":4,"h":1,"s":0},"9":{}},
                "meshes":["dropitems.coin_m00"],"textures":["x.y"],"sounds":["a.b"]}"#,
        )
        .unwrap();
        let r = t.registro(57).unwrap();
        assert_eq!(
            (r.pacote.as_str(), r.objeto.as_str()),
            ("dropitems", "coin_m00")
        );
        assert_eq!(r.som.as_deref(), Some("a.b"));
        assert!(t.registro(9).is_none() && t.registro(1).is_none());
    }
}
