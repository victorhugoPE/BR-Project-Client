//! Os dados do jogo que dizem o que tocar: os mesmos arquivos de `/gamedata/` que o cliente anterior lê.
use crate::emissor::Emissor;
use crate::empacotar::empacotar;
use crate::erro::ErroEfeitos;
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;

/// `Pacote.nome` ou `Pacote/nome.png` para `Pacote/nome`, a chave de textura do motor.
#[must_use]
pub fn nome_de_textura(cheio: &str) -> String {
    let sem = cheio.trim_end_matches(".png").trim_end_matches(".dds");
    if sem.contains('/') {
        return sem.to_owned();
    }
    match sem.rsplit_once('.') {
        Some((pacote, nome)) => format!("{}/{nome}", pacote.split('.').next().unwrap_or(pacote)),
        None => format!("LineageEffectsTextures/{sem}"),
    }
}

/// Uma ação `SkillAction_LocateEffect` da tabela de magias.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Acao {
    /// Ação sem efeito na fonte (`source-null`) não tem `f`.
    #[serde(default = "sem_efeito")]
    pub f: usize,
    /// Ponto de encaixe (`EAttachMethod`).
    #[serde(default)]
    pub at: u8,
    /// 1 no alvo, 2 todos os alvos, 4 escala pelo tamanho, 8 giro do corpo, 16 absoluto, 32 em unidades.
    #[serde(default)]
    pub g: u8,
    pub o: Option<[f32; 3]>,
    #[serde(default)]
    pub d: f32,
    /// Osso ou apelido do encaixe (`e_bone`, `Bip01 R Finger1`).
    pub b: Option<String>,
}

fn sem_efeito() -> usize {
    usize::MAX
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Objeto {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub c: Vec<Acao>,
    #[serde(default)]
    pub s: Vec<Acao>,
    #[serde(default)]
    pub h: Vec<Acao>,
    #[serde(default)]
    pub x: Vec<Acao>,
    /// Tempo de voo em segundos.
    #[serde(default)]
    pub f: f32,
}

#[derive(Debug, Deserialize)]
struct Ligacao {
    levels: Vec<u32>,
    #[serde(default)]
    overrides: HashMap<String, Option<String>>,
    path: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Fx {
    #[serde(default)]
    e: Vec<Emissor>,
    #[serde(default)]
    skip: HashMap<String, Value>,
}

#[derive(Debug, Deserialize)]
struct TabelaVfx {
    format: String,
    fx: Vec<Fx>,
    fxn: Vec<String>,
    fxp: Vec<Option<[f32; 2]>>,
    tex: Vec<String>,
    msh: Vec<String>,
    bindings: HashMap<String, Ligacao>,
    objects: HashMap<String, Objeto>,
}

/// Um efeito da tabela de magias, pronto para tocar.
#[derive(Debug, Clone)]
pub struct FxDeMagia {
    pub emissores: Vec<Arc<Emissor>>,
    pub velocidade: Option<[f32; 2]>,
}

/// Uma classe `LineageEffect`.
#[derive(Debug, Clone, Default)]
pub struct Classe {
    pub emissores: Vec<Arc<Emissor>>,
    pub tempo_de_vida: f32,
    pub autodestroi: bool,
    pub velocidade: Option<f32>,
    pub aceleracao: Option<f32>,
}

/// O que a tabela diz de uma magia.
pub enum Situacao<'a> {
    Objeto(&'a Objeto),
    /// Sem objeto na tabela: vale o plano do cliente original (`skillfx-native.json`).
    Nativa,
    Sem,
}

#[derive(Default)]
pub struct Tabelas {
    fx: Vec<FxDeMagia>,
    ligacoes: HashMap<String, Ligacao>,
    objetos: HashMap<String, Objeto>,
    classes: HashMap<String, Classe>,
    pub nativo: Value,
    pub tiros: Value,
    anim: Value,
    pub(crate) npcs: crate::npcs::TabelaDeNpcs,
}

fn json<T: serde::de::DeserializeOwned>(
    nome: &'static str,
    bytes: &[u8],
) -> Result<T, ErroEfeitos> {
    serde_json::from_slice(bytes).map_err(|e| ErroEfeitos::Json(nome, e))
}

impl Tabelas {
    /// `effectclasses.json` (ou `lineageeffect.json`). Pode ser chamada antes ou depois das outras.
    pub fn classes(&mut self, bytes: &[u8]) -> Result<(), ErroEfeitos> {
        let todas: HashMap<String, Value> = json("classes de efeito", bytes)?;
        for (nome, cls) in todas {
            let Some(lista) = cls["emitters"].as_array() else {
                continue;
            };
            let classe = Classe {
                emissores: lista
                    .iter()
                    .filter_map(|e| empacotar(e, 1.0))
                    .map(Arc::new)
                    .collect(),
                tempo_de_vida: cls["lifeSpan"].as_f64().unwrap_or(0.0) as f32,
                autodestroi: cls["autoDestroy"].as_bool().unwrap_or(false),
                velocidade: cls["speed"].as_f64().map(|v| v as f32),
                aceleracao: cls["accSpeed"].as_f64().map(|v| v as f32),
            };
            self.classes.insert(nome, classe);
        }
        Ok(())
    }

    /// `skillvfx.json`. Os raios e malhas animadas vêm das classes: carregue-as antes.
    pub fn magias(&mut self, bytes: &[u8]) -> Result<(), ErroEfeitos> {
        let t: TabelaVfx = json("skillvfx.json", bytes)?;
        if t.format != "l2-interlude-skill-vfx-v2" {
            return Err(ErroEfeitos::Formato("skillvfx.json"));
        }
        self.fx = t
            .fx
            .into_iter()
            .enumerate()
            .map(|(i, fx)| {
                let mut emissores: Vec<Arc<Emissor>> =
                    fx.e.into_iter()
                        .map(|mut e| {
                            e.textura = e.t.and_then(|i| t.tex.get(i)).map(|n| nome_de_textura(n));
                            e.malha = e.g.and_then(|i| t.msh.get(i)).cloned();
                            Arc::new(e)
                        })
                        .collect();
                if (fx.skip.contains_key("VertMeshEmitter") || fx.skip.contains_key("BeamEmitter"))
                    && let Some(c) = t.fxn.get(i).and_then(|n| self.classes.get(n))
                {
                    emissores.extend(
                        c.emissores
                            .iter()
                            .filter(|e| matches!(e.k, Some(2 | 3)))
                            .cloned(),
                    );
                }
                FxDeMagia {
                    emissores,
                    velocidade: t.fxp.get(i).copied().flatten(),
                }
            })
            .collect();
        self.ligacoes = t.bindings;
        self.objetos = t.objects;
        Ok(())
    }

    /// `skillfx-native.json`, `soulshot.json` e `skillanim.json`.
    pub fn nativas(&mut self, nativo: &[u8], tiros: &[u8], anim: &[u8]) -> Result<(), ErroEfeitos> {
        self.nativo = json("skillfx-native.json", nativo)?;
        self.tiros = json("soulshot.json", tiros)?;
        self.anim = json("skillanim.json", anim)?;
        Ok(())
    }

    /// `npceffects.json`.
    pub fn npcs(&mut self, bytes: &[u8]) -> Result<(), ErroEfeitos> {
        self.npcs = json("npceffects.json", bytes)?;
        Ok(())
    }

    #[must_use]
    pub fn fx(&self, i: usize) -> Option<&FxDeMagia> {
        self.fx.get(i).filter(|f| !f.emissores.is_empty())
    }

    #[must_use]
    pub fn classe(&self, nome: &str) -> Option<&Classe> {
        let curto = nome.rsplit('.').next().unwrap_or(nome);
        self.classes.get(curto)
    }

    /// Só o caminho exato do nível autoriza o desenho (`skillvfx-binding.js`).
    #[must_use]
    pub fn magia(&self, id: u32, nivel: u32) -> Situacao<'_> {
        let Some(l) = self.ligacoes.get(&id.to_string()) else {
            return Situacao::Sem;
        };
        if !l.levels.contains(&nivel) {
            return Situacao::Sem;
        }
        let caminho = match l.overrides.get(&nivel.to_string()) {
            Some(c) => c.as_deref(),
            None => l.path.as_deref(),
        };
        let Some(c) = caminho else {
            return Situacao::Sem;
        };
        if c.is_empty() || c.eq_ignore_ascii_case("none") {
            return Situacao::Nativa;
        }
        match self
            .objetos
            .get(&c.to_lowercase())
            .filter(|o| o.path.eq_ignore_ascii_case(c))
        {
            Some(o) => Situacao::Objeto(o),
            None => Situacao::Nativa,
        }
    }

    /// Estilo de conjuração (`skillanim.json`).
    #[must_use]
    pub fn estilo(&self, id: u32, nivel: u32) -> Option<i64> {
        let base = self.anim.get(id.to_string())?;
        if !base["levels"]
            .as_array()?
            .iter()
            .any(|l| l.as_u64() == Some(nivel.into()))
        {
            return None;
        }
        let linha = self.anim.get(format!("{id}_{nivel}")).unwrap_or(base);
        linha["style"].as_i64()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn nomes_de_textura() {
        assert_eq!(
            nome_de_textura("LineageEffectsTextures2.fx_m_t2011"),
            "LineageEffectsTextures2/fx_m_t2011"
        );
        assert_eq!(nome_de_textura("FX_E_T/a.png"), "FX_E_T/a");
        assert_eq!(nome_de_textura("solta"), "LineageEffectsTextures/solta");
    }

    #[test]
    fn ligacao_por_nivel_exato() {
        let mut t = Tabelas::default();
        t.magias(
            br#"{"format":"l2-interlude-skill-vfx-v2","fx":[],"fxn":[],"fxp":[],"tex":[],"msh":[],
          "bindings":{"5":{"levels":[1,2],"path":"Skill.a.5","overrides":{"2":"none"}}},
          "objects":{"skill.a.5":{"path":"Skill.a.5","f":0.5}}}"#,
        )
        .unwrap();
        assert!(matches!(t.magia(5, 1), Situacao::Objeto(o) if o.f == 0.5));
        assert!(matches!(t.magia(5, 2), Situacao::Nativa));
        assert!(matches!(t.magia(5, 3), Situacao::Sem));
        assert!(matches!(t.magia(6, 1), Situacao::Sem));
    }
}
