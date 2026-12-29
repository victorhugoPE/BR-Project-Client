//! `monstros.json` (`ferramentas/extrair_monstros.py`): tamanho, ritmo do passo, pose de guarda e
//! gestos de cada NPC, do cliente original. O cliente anterior não tem o arquivo; sem ele, tudo como antes.
use super::tipos::Movimentos;
use crate::erro::Erro;
use serde::Deserialize;
use std::collections::HashMap;

pub const URL: &str = "/rs/dados/monstros/monstros.json";

#[derive(Debug, Default, Deserialize)]
pub struct Monstros {
    #[serde(default)]
    nomes: Vec<String>,
    /// Escala, correr, andar e, com a classe conhecida, guarda e os três gestos.
    #[serde(default)]
    npcs: HashMap<u32, Vec<f32>>,
}

impl Monstros {
    pub fn de_json(json: &[u8]) -> Result<Self, Erro> {
        serde_json::from_slice(json).map_err(|e| Erro::formato(URL, e.to_string()))
    }

    fn numero(&self, npc: u32, i: usize) -> Option<f32> {
        self.npcs.get(&npc)?.get(i).copied()
    }

    /// `DrawScale` da classe.
    #[must_use]
    pub fn escala(&self, npc: u32) -> f32 {
        self.numero(npc, 0).filter(|v| *v > 0.0).unwrap_or(1.0)
    }

    /// Ritmo dos clipes de correr e de andar, por NPC.
    pub fn passadas(&self) -> impl Iterator<Item = (u32, [f64; 2])> + '_ {
        self.npcs
            .iter()
            .filter_map(|(id, v)| Some((*id, [f64::from(*v.get(1)?), f64::from(*v.get(2)?)])))
    }

    fn nome(&self, npc: u32, i: usize) -> Option<&str> {
        let i = self.numero(npc, i).filter(|v| *v >= 0.0)?;
        self.nomes.get(i as usize).map(String::as_str)
    }

    /// Sequência parada em combate, quando difere da espera comum.
    #[must_use]
    pub fn guarda(&self, npc: u32) -> Option<&str> {
        self.nome(npc, 3)
    }

    /// Guarda e gestos, com o nome que a animação tem no modelo (`sequencias`) ou nos clipes extras.
    pub fn nos_movimentos(
        &self,
        npc: u32,
        sequencias: &HashMap<String, String>,
        m: &mut Movimentos,
    ) {
        let nome = |s: &str| sequencias.get(s).map_or(s, String::as_str).to_owned();
        m.guarda = self.guarda(npc).map(nome);
        for (i, gesto) in m.gestos.iter_mut().enumerate() {
            if let Some(g) = self.gesto(npc, i + 1) {
                *gesto = g.map(nome);
            }
        }
    }

    /// Sequência do gesto 1, 2 ou 3. `None`: classe desconhecida; `Some(None)`: não tem gesto.
    #[must_use]
    pub fn gesto(&self, npc: u32, qual: usize) -> Option<Option<&str>> {
        self.npcs.get(&npc).filter(|v| v.len() >= 7)?;
        (1..=3).contains(&qual).then(|| self.nome(npc, 3 + qual))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn le_a_tabela_compacta() {
        let m = Monstros::de_json(
            br#"{"versao":1,"nomes":["atkwait","social01"],
            "npcs":{"25050":[3,1.5,1.2,0,1,-1,1],"7":[1,2,2]}}"#,
        )
        .unwrap();
        assert_eq!((m.escala(25050), m.escala(1)), (3.0, 1.0));
        assert_eq!(m.guarda(25050), Some("atkwait"));
        assert_eq!(m.gesto(25050, 1), Some(Some("social01")));
        assert_eq!(m.gesto(25050, 2), Some(None));
        assert_eq!((m.guarda(7), m.gesto(7, 1)), (None, None));
        let mut mov = Movimentos {
            gestos: [(); 3].map(|()| Some("social".into())),
            ..Movimentos::default()
        };
        let sequencias = HashMap::from([("social01".to_owned(), "social".to_owned())]);
        m.nos_movimentos(25050, &sequencias, &mut mov);
        assert_eq!(mov.guarda.as_deref(), Some("atkwait"));
        assert_eq!(
            mov.gestos,
            [Some("social".into()), None, Some("social".into())]
        );
        let p: HashMap<_, _> = m.passadas().collect();
        assert_eq!(p[&25050], [1.5, f64::from(1.2_f32)]);
        assert!(Monstros::de_json(b"x").is_err());
    }
}
