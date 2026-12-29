//! Portas e portões (`doors.js`, `door-registry.js`): `/gamedata/doors.json`, os modelos por
//! grau de dano e a lista dos objetos assados no mapa que a porta animada substitui.
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::leitores::cena::{Cena, Instancia, Objeto};
use crate::transporte::Transporte;
use contratos::modelo::Modelo;
use serde::Deserialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::Arc;

pub const GRAUS: usize = 7;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Porta {
    pub tile: String,
    /// glTF do objeto assado no mapa ("props/x.gltf").
    pub gltf: String,
    pub position: [f32; 3],
    pub rotation: [f32; 3],
    pub scale: [f32; 3],
    pub base_pos: [f32; 3],
    pub base_rot: [f32; 3],
    pub key_pos: [f32; 3],
    pub key_rot: [f32; 3],
    #[serde(default)]
    pub move_time: f32,
    /// Nome da malha em cada grau de dano.
    pub grades: Vec<String>,
    /// "opening", "opened", "closing", "closed": um nome; "damage", "broken": lista.
    #[serde(default)]
    pub sounds: HashMap<String, Value>,
    /// `false`: o servidor não a conhece e o objeto assado fica.
    #[serde(default = "sim")]
    pub server: bool,
}

fn sim() -> bool {
    true
}

impl Porta {
    /// `doorPose` com o amaciamento do cliente anterior: `f` de 0 (fechada) a 1 (aberta).
    #[must_use]
    pub fn pose(&self, f: f32) -> Option<Instancia> {
        let x = f.clamp(0.0, 1.0);
        let k = x * x * (3.0 - 2.0 * x);
        let soma = |a: [f32; 3], b: [f32; 3]| std::array::from_fn(|i| a[i] + b[i] * k);
        Instancia::de(&Objeto {
            mesh: None,
            gltf: None,
            position: Some(soma(self.base_pos, self.key_pos)),
            rotation: Some(soma(self.base_rot, self.key_rot)),
            scale: Some(self.scale),
        })
    }

    #[must_use]
    pub fn sons(&self, chave: &str) -> Vec<&str> {
        match self.sounds.get(chave) {
            Some(Value::String(s)) => vec![s],
            Some(Value::Array(v)) => v.iter().filter_map(Value::as_str).collect(),
            _ => Vec::new(),
        }
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Documento {
    meshes: HashMap<String, String>,
    doors: HashMap<String, Porta>,
}

/// Identidade de uma colocação: caminho, posição (ao centésimo) e rotação.
fn chave(gltf: &str, posicao: [f32; 3], rotacao: [f32; 3]) -> String {
    let p = posicao.map(|v| (f64::from(v) * 100.0).round() as i64);
    format!("{gltf}|{p:?}|{rotacao:?}")
}

#[derive(Debug, Default)]
pub struct Portas {
    /// Malha → caminho em `/characters/`.
    pub malhas: HashMap<String, String>,
    pub portas: HashMap<u32, Porta>,
    assadas: HashSet<String>,
}

impl Portas {
    pub fn ler(bytes: &[u8]) -> Result<Self, Erro> {
        let d: Documento = crate::erro::json("doors.json", bytes)?;
        Ok(Self::de(d))
    }

    fn de(d: Documento) -> Self {
        let portas: HashMap<u32, Porta> = d
            .doors
            .into_iter()
            .filter_map(|(id, p)| Some((id.parse().ok()?, p)))
            .collect();
        let assadas = portas
            .values()
            .filter(|p| p.server)
            .map(|p| chave(&p.gltf, p.position, p.rotation))
            .collect();
        Self {
            malhas: d.meshes,
            portas,
            assadas,
        }
    }

    /// Este objeto do `scene.json` é desenhado pela porta animada?
    #[must_use]
    pub fn assada(&self, o: &Objeto) -> bool {
        let (Some(gltf), Some(p)) = (o.gltf.as_deref(), o.position) else {
            return false;
        };
        self.assadas
            .contains(&chave(gltf, p, o.rotation.unwrap_or_default()))
    }

    /// A cena sem as portas assadas.
    #[must_use]
    pub fn sem_portas(&self, cena: &Cena) -> Cena {
        let mut c = cena.clone();
        c.props.retain(|o| !self.assada(o));
        c
    }
}

impl<T: Transporte + 'static> Arquivos<T> {
    /// Lê as portas e, daí em diante, `carregar_mapa` deixa de fora as assadas, como o cliente anterior:
    /// quem chama tem de desenhar cada porta ([`Arquivos::modelo_de_porta`]).
    pub async fn carregar_portas(&self, c: &Cancelamento) -> Result<Rc<Portas>, Erro> {
        if let Some(p) = self.portas.borrow().clone() {
            return Ok(p);
        }
        self.pacote.versoes(c).await;
        let dados = self
            .pacote
            .arquivo("/gamedata/doors.json", Prioridade::P0, c)
            .await?;
        let portas = Rc::new(Portas::ler(&dados)?);
        *self.portas.borrow_mut() = Some(Rc::clone(&portas));
        Ok(portas)
    }

    /// Modelo de uma porta no grau de dano `grau` (0 a 6).
    pub async fn modelo_de_porta(
        &self,
        porta: u32,
        grau: usize,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Arc<Modelo>, Erro> {
        let portas = self.carregar_portas(c).await?;
        let rel = portas
            .portas
            .get(&porta)
            .and_then(|d| d.grades.get(grau.min(GRAUS - 1)))
            .and_then(|m| portas.malhas.get(m))
            .ok_or_else(|| Erro::NaoEncontrado(format!("malha da porta {porta}")))?;
        self.modelo(&format!("/characters/{rel}"), p, c).await
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn esconde_so_as_do_servidor_e_abre() {
        let p = Portas::ler(br#"{"meshes":{},"doors":{
          "1":{"tile":"1_1","gltf":"props/a.gltf","position":[1.001,2,3],"rotation":[0,16384,0],"scale":[1,1,1],
               "basePos":[0,0,0],"baseRot":[0,0,0],"keyPos":[0,0,100],"keyRot":[0,0,0],"grades":["m"]},
          "2":{"tile":"1_1","gltf":"props/b.gltf","position":[0,0,0],"rotation":[0,0,0],"scale":[1,1,1],
               "basePos":[0,0,0],"baseRot":[0,0,0],"keyPos":[0,0,0],"keyRot":[0,0,0],"grades":[],"server":false}}}"#)
            .unwrap();
        let cena = Cena::ler(
            "c",
            br#"{"tile":"1_1","props":[
              {"gltf":"props/a.gltf","position":[1.004,2,3],"rotation":[0,16384,0]},
              {"gltf":"props/a.gltf","position":[1,2,3],"rotation":[0,0,0]},
              {"gltf":"props/b.gltf","position":[0,0,0],"rotation":[0,0,0]}]}"#,
        )
        .unwrap();
        assert_eq!(p.sem_portas(&cena).props.len(), 2);
        let aberta = p.portas[&1].pose(1.0).unwrap();
        assert_eq!(aberta.l2, [0.0, 0.0, 100.0]);
    }
}
