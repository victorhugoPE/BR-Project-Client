//! `pawnanim.json`: que clipe o cliente usa em cada vaga e onde cai o golpe.
use super::{ErroDeTabela, ler};
use crate::anim::conjuracao::{FaseDaTabela, Horario, fases_da_animacao, planejar};
use crate::anim::escolha::Postura;
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
struct Vaga {
    clip: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct Ritmos {
    sit: Option<f32>,
    stand: Option<f32>,
}

#[derive(Debug, Deserialize, Default)]
struct Peao {
    #[serde(default)]
    slots: HashMap<String, HashMap<String, Option<Vaga>>>,
    #[serde(default)]
    rates: Ritmos,
}

#[derive(Debug, Deserialize)]
struct Marca {
    kind: Option<String>,
    u: Option<f32>,
    t: Option<f32>,
    #[serde(rename = "isAttackShot", default)]
    golpe: bool,
    #[serde(rename = "isSound", default)]
    e_som: bool,
    #[serde(rename = "classPath")]
    classe: Option<String>,
    sound: Option<String>,
    #[serde(rename = "soundInfo", default)]
    som: DadosDoSom,
}

#[derive(Debug, Deserialize, Default)]
struct DadosDoSom {
    status: Option<String>,
    volume: Option<f32>,
    radius: Option<f32>,
    random: Option<i32>,
}

/// Um som marcado num quadro da animação (`AnimNotify_Sound`): grunhido, golpe no ar, corda do
/// arco, passo.
#[derive(Debug, Clone, PartialEq)]
pub struct SomDoGesto {
    /// Segundos desde o começo da magia.
    pub em_s: f32,
    pub som: String,
    pub volume: f32,
    pub raio: f32,
    /// Chance de tocar, de 0 a 100.
    pub chance: i32,
}

impl Marca {
    /// O som e onde cai no clipe (0 a 1).
    fn som_direto(&self) -> Option<(f32, SomDoGesto)> {
        let direto = self.e_som
            && self.classe.as_deref() == Some("Engine.AnimNotify_Sound")
            && self.som.status.as_deref() == Some("source-direct");
        let som = self.sound.as_ref().filter(|s| direto && !s.is_empty())?;
        Some((
            self.t?,
            SomDoGesto {
                em_s: 0.0,
                som: som.clone(),
                volume: self.som.volume?,
                raio: self.som.radius.filter(|r| *r > 0.0)?,
                chance: self.som.random?,
            },
        ))
    }
}

#[derive(Debug, Deserialize)]
struct Registro {
    frames: Option<u32>,
    rate: Option<f32>,
    #[serde(default)]
    notifies: Vec<Marca>,
}

#[derive(Debug, Deserialize, Default)]
pub struct TabelaDoPeao {
    #[serde(default)]
    models: HashMap<String, Peao>,
    #[serde(default)]
    clips: HashMap<String, HashMap<String, Registro>>,
}

impl TabelaDoPeao {
    pub fn de_json(bytes: &[u8]) -> Result<Self, ErroDeTabela> {
        ler("pawnanim", bytes)
    }

    #[must_use]
    pub fn clipe(&self, modelo: &str, vaga: &str, postura: Postura) -> Option<&str> {
        self.models
            .get(modelo)?
            .slots
            .get(vaga)?
            .get(postura.nome())?
            .as_ref()?
            .clip
            .as_deref()
    }

    /// Ritmos de sentar e levantar (0 ou ausente vale 1).
    #[must_use]
    pub fn ritmos_de_sentar(&self, modelo: &str) -> (f32, f32) {
        let um = |v: Option<f32>| v.filter(|&v| v > 0.0).unwrap_or(1.0);
        self.models
            .get(modelo)
            .map_or((1.0, 1.0), |p| (um(p.rates.sit), um(p.rates.stand)))
    }

    /// Fração do clipe exportado onde sai o `AttackShot`.
    #[must_use]
    pub fn contato(&self, modelo: &str, clipe: &str) -> Option<f32> {
        self.clips
            .get(modelo)?
            .get(clipe)?
            .notifies
            .iter()
            .find(|m| m.kind.as_deref() == Some("AttackShot"))
            .and_then(|m| m.u)
    }

    /// Horário de uma magia (`castSchedule`).
    #[must_use]
    pub fn horario(
        &self,
        modelo: &str,
        postura: Postura,
        animacao: &str,
        estilo: i32,
        hit_time_ms: u32,
        taxa: f32,
    ) -> Option<Horario> {
        let fases: Vec<Option<FaseDaTabela>> = fases_da_animacao(animacao)?
            .iter()
            .map(|vaga| {
                let clipe = self.clipe(modelo, vaga, postura)?;
                let r = self.clips.get(modelo)?.get(clipe)?;
                Some(FaseDaTabela {
                    clipe: clipe.to_owned(),
                    quadros: r.frames?,
                    taxa: r.rate?,
                    contato: r.notifies.iter().rev().find(|m| m.golpe).and_then(|m| m.t),
                })
            })
            .collect();
        planejar(animacao, estilo, hit_time_ms, taxa, &fases)
    }

    /// Os sons marcados nos clipes de uma magia, na ordem em que tocam.
    #[must_use]
    pub fn sons_do_gesto(&self, modelo: &str, h: &Horario) -> Vec<SomDoGesto> {
        let mut saida = Vec::new();
        let Some(clipes) = self.clips.get(modelo) else {
            return saida;
        };
        for (i, f) in h.fases.iter().enumerate() {
            let Some(r) = clipes.get(&f.clipe) else {
                continue;
            };
            let inicio = h.inicio(i);
            let periodo = f.quadros as f32 / f.taxa.max(1e-3) / h.ritmo;
            for (t, som) in r.notifies.iter().filter_map(Marca::som_direto) {
                let mut em_s = inicio + t * periodo;
                while em_s < f.fim_s {
                    saida.push(SomDoGesto {
                        em_s,
                        ..som.clone()
                    });
                    if !f.em_laco || periodo <= 0.0 {
                        break;
                    }
                    em_s += periodo;
                }
            }
        }
        saida.sort_by(|a, b| a.em_s.total_cmp(&b.em_s));
        saida
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    const JSON: &str = r#"{"models":{"m":{"rates":{"sit":1.5,"stand":0},
      "slots":{"atkWait":{"hand":{"clip":"atkwait_hand"}},
      "castShort":{"hand":{"clip":"castShort"}},"castEnd":{"hand":{"clip":"castEnd"}},
      "magicShot":{"hand":{"clip":"magicShot"}}}}},
      "clips":{"m":{"atk":{"notifies":[{"kind":"AttackShot","u":0.4}]},
      "castShort":{"frames":45,"rate":30},"castEnd":{"frames":20,"rate":30},
      "magicShot":{"frames":30,"rate":30,"notifies":[{"isAttackShot":true,"t":0.5}]}}}}"#;

    #[test]
    fn le_vagas_e_monta_o_horario() {
        let t = TabelaDoPeao::de_json(JSON.as_bytes()).unwrap();
        assert_eq!(t.clipe("m", "atkWait", Postura::Mao), Some("atkwait_hand"));
        assert_eq!(t.clipe("m", "atkWait", Postura::Arco), None);
        assert_eq!(t.ritmos_de_sentar("m"), (1.5, 1.0));
        assert_eq!(t.contato("m", "atk"), Some(0.4));
        let h = t.horario("m", Postura::Mao, "B", 1, 2000, 1.0).unwrap();
        assert!((h.duracao() - 2.145_946).abs() < 1e-5);
    }

    #[test]
    fn os_sons_marcados_caem_no_instante_do_clipe() {
        let som = |classe: &str, nome: &str, t: f32| {
            format!(
                r#"{{"isSound":true,"classPath":"{classe}","sound":"{nome}","t":{t},
                "soundInfo":{{"status":"source-direct","volume":250,"radius":30,"random":100}}}}"#
            )
        };
        let direto = "Engine.AnimNotify_Sound";
        let json = JSON.replace(
            r#""castEnd":{"frames":20,"rate":30}"#,
            &format!(
                r#""castEnd":{{"frames":6,"rate":30,"notifies":[{},{}]}}"#,
                som(direto, "Passo", 0.5),
                som("Engine.OutraClasse", "Nao", 0.5)
            ),
        );
        let json = json.replace(
            r#"{"isAttackShot":true,"t":0.5}"#,
            &format!(
                r#"{{"isAttackShot":true,"t":0.5}},{}"#,
                som(direto, "Grito", 0.25)
            ),
        );
        let t = TabelaDoPeao::de_json(json.as_bytes()).unwrap();
        let h = t.horario("m", Postura::Mao, "B", 1, 3000, 1.0).unwrap();
        let sons = t.sons_do_gesto("m", &h);
        // A fase do meio se repete para encher o tempo: o passo dela também.
        let passos: Vec<f32> = sons
            .iter()
            .filter(|s| s.som == "Passo")
            .map(|s| s.em_s)
            .collect();
        assert!(passos.len() > 2, "{passos:?}");
        assert!((passos[0] - (h.fases[0].fim_s + 0.1)).abs() < 1e-4);
        assert!((passos[1] - passos[0] - 0.2).abs() < 1e-4);
        let gritos: Vec<f32> = sons
            .iter()
            .filter(|s| s.som == "Grito")
            .map(|s| s.em_s)
            .collect();
        assert_eq!(gritos.len(), 1);
        assert!((gritos[0] - (h.fases[1].fim_s + 0.25)).abs() < 1e-4);
        assert!(sons.iter().all(|s| s.som != "Nao" && s.volume == 250.0));
    }
}
