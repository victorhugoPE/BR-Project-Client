//! Plano de efeitos do cliente original para quem não tem objeto visual (`native-fxplan.js`).
use serde_json::Value;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Colocacao {
    pub no_alvo: bool,
    /// Meias alturas acima do centro.
    pub cima: f32,
    /// Raios à frente do corpo.
    pub frente: f32,
    /// Raios para trás, na direção do conjurador.
    pub atras: f32,
    pub segue: bool,
    pub tamanho: f32,
    pub vida: Option<f32>,
    pub ate_o_tiro: bool,
    /// Do alvo para o conjurador (dreno).
    pub dreno: Option<(f32, f32)>,
}

const FIM_NO_TIRO: [&str; 2] = ["e_u031_a", "m_u006_b"];
const EXPLOSAO_NO_CORPO: [&str; 2] = ["m_u006_e", "s_u015_b"];
const RECUO_DA_EXPLOSAO: f32 = 1.2;
const VIDA_DE_CANCAO: f32 = 10.0;

/// Pontos que o `original client` fixa por classe: (frente, cima, atrás, no conjurador, no alvo, segue).
fn ponto_proprio(cls: &str) -> (f32, f32, f32, Option<bool>, bool) {
    match cls {
        "m_u000_b" | "m_u026_b" | "m_u037_b" | "m_u038_b" | "m_u039_b" => {
            (1.0, 0.0, 0.0, None, false)
        }
        "m_u024_a" | "m_u025_a" | "m_u027_a" | "m_u028_a" | "m_u034_a" | "m_u800_a" => {
            (2.0, 0.0, 0.0, None, false)
        }
        "m_u006_b" | "s_u007_b" => (0.0, 1.0, 0.0, None, false),
        "m_u037_a" | "m_u039_a" | "e_u011_a" => (0.0, -1.0, 0.0, None, true),
        "m_u037_c" | "m_u039_c" => (1.0, 0.0, 0.0, Some(false), false),
        "m_u024_b" | "m_u025_b" | "m_u034_b" => (2.0, 0.0, 0.0, Some(false), false),
        "p_u004_a" | "m_u019_b" | "m_u031_b" | "s_u015_b" | "s_u019_b" | "s_u020_b"
        | "s_u513_c" | "s_u509_d" => (0.0, 0.0, 0.5, Some(true), false),
        "m_u021_b" => (0.0, -1.0, 0.0, None, false),
        "m_u003_c" => (0.0, 1.0, 0.0, Some(true), true),
        "m_u030_b" => (0.0, 2.0, 0.0, Some(false), false),
        "e_u005_a" => (0.0, 0.0, 0.0, Some(false), false),
        _ => (0.0, 0.0, 0.0, None, false),
    }
}

#[must_use]
pub fn colocacao(efeito: &Value, explosao: bool) -> Colocacao {
    let cls = efeito["cls"].as_str().unwrap_or("");
    let (frente, cima_proprio, atras, lado, segue) = ponto_proprio(cls);
    let cima = match &efeito["at"] {
        Value::String(s) if s == "feet" => -1.0,
        Value::String(s) if s == "head" => 1.0,
        Value::Number(n) if n.as_u64() == Some(1) => -1.0,
        Value::Number(n) if n.as_u64() == Some(3) => 1.0,
        _ => efeito["off"][2].as_f64().map_or(cima_proprio, |v| v as f32),
    };
    if explosao {
        let no_corpo = cima != 0.0 || EXPLOSAO_NO_CORPO.contains(&cls);
        return Colocacao {
            no_alvo: efeito["on"] != "caster",
            cima,
            atras: if no_corpo { 0.0 } else { RECUO_DA_EXPLOSAO },
            segue: no_corpo,
            tamanho: 1.0,
            ..Default::default()
        };
    }
    let dreno = (cls == "m_u003_b").then_some((0.1, 450.0));
    Colocacao {
        no_alvo: lado.unwrap_or(efeito["on"] == "target"),
        cima,
        frente: efeito["off"][0].as_f64().map_or(frente, |v| v as f32),
        atras,
        segue: efeito["fw"].as_u64().map_or(segue, |v| v != 0),
        tamanho: efeito["size"].as_f64().map_or(1.0, |v| v as f32),
        vida: match &efeito["life"] {
            Value::String(s) if s == "sound" => Some(VIDA_DE_CANCAO),
            v => v.as_f64().map(|v| v as f32),
        },
        ate_o_tiro: efeito["bone"].is_string() || frente != 0.0 || FIM_NO_TIRO.contains(&cls),
        dreno,
    }
}

#[derive(Debug, Clone, Default)]
pub struct Legado {
    pub init: Vec<Value>,
    pub canal: Vec<Value>,
    pub antes: Vec<Value>,
    pub tiro: Vec<Value>,
    pub explosao: Vec<Value>,
    /// Estilo 12: nos alvos que o lançamento nomeia.
    pub uniao: Vec<Value>,
}

pub enum Plano {
    Imediato(Vec<Value>),
    Legado(Legado),
}

fn vale_no_nivel(v: &Value, nivel: u32) -> bool {
    v["levels"]
        .as_array()
        .is_none_or(|l| l.iter().any(|x| x.as_u64() == Some(nivel.into())))
}

fn lista(v: &Value) -> Vec<Value> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter(|e| e["cls"].as_str().is_some_and(|c| !c.is_empty()))
        .cloned()
        .collect()
}

/// `estilo` 0 toca uma vez, sem fase de lançamento; os outros têm fases.
#[must_use]
pub fn plano(nativo: &Value, estilo: Option<i64>, id: u32, nivel: u32) -> Option<Plano> {
    let chave = id.to_string();
    if estilo? == 0 {
        let linha = nativo["transient"]
            .get(&chave)
            .filter(|l| vale_no_nivel(l, nivel))?;
        let efeitos = lista(&linha["effects"]);
        return (!efeitos.is_empty()).then_some(Plano::Imediato(efeitos));
    }
    let mut linha = nativo["legacy"].get(&chave)?;
    if let Some(v) = linha["variants"].as_array() {
        linha = v.iter().find(|v| vale_no_nivel(v, nivel))?;
    }
    if !vale_no_nivel(linha, nivel) {
        return None;
    }
    Some(Plano::Legado(Legado {
        init: lista(&linha["init"]),
        canal: lista(&linha["channel"]),
        antes: lista(&linha["preShot"]),
        tiro: lista(&linha["shot"]),
        explosao: lista(&linha["explosion"]),
        uniao: lista(&linha["union"]),
    }))
}

const VOO_DE_PROJETIL_S: f32 = 0.4;

/// Os objetos do pacote Silent Dark de Prominence, Hurricane, Tempest, Inferno e outras vieram
/// sem o tempo de voo do original: a mão soltava 0,25 s antes de a bola sair.
#[must_use]
pub fn tempo_de_voo(estilo: Option<i64>, voo: f32) -> f32 {
    if voo < 0.15 && matches!(estilo, Some(2 | 5 | 8 | 10)) {
        VOO_DE_PROJETIL_S
    } else {
        voo
    }
}

/// Antecedência do tiro em relação ao fim da conjuração, em segundos.
#[must_use]
pub fn antecedencia(estilo: Option<i64>, voo: Option<f32>) -> f32 {
    if let Some(v) = voo {
        return if v >= 0.15 {
            v
        } else if estilo == Some(3) {
            0.0
        } else {
            0.15
        };
    }
    match estilo {
        Some(2 | 5 | 8 | 10) => VOO_DE_PROJETIL_S,
        Some(3 | 12) => 0.0,
        Some(14) => 2.0,
        _ => 0.15,
    }
}

/// Canalização de uma conjuração longa: (começo, vida), em segundos.
#[must_use]
pub fn canal(tiro: f32, ritmo: f32) -> Option<(f32, f32)> {
    let r = if ritmo > 0.0 { ritmo } else { 1.0 };
    let em = (0.2 + 2.667) / r;
    (tiro > em).then(|| (em, (tiro - (0.2 + 3.833) / r + 0.466_666_67).max(0.1)))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn plano_por_estilo_e_nivel() {
        let n = json!({"legacy": {"1177": {"shot": [{"cls": "m_u000_c", "on": "projectile"}]}},
            "transient": {"2011": {"effects": [{"cls": "e_u003_a"}]}}});
        assert!(matches!(plano(&n, Some(1), 1177, 1), Some(Plano::Legado(l)) if l.tiro.len() == 1));
        assert!(matches!(
            plano(&n, Some(0), 2011, 1),
            Some(Plano::Imediato(_))
        ));
        assert!(plano(&n, None, 1177, 1).is_none());
        assert!(plano(&n, Some(1), 2011, 1).is_none());
    }

    #[test]
    fn pontos_do_cliente_original() {
        let pes = colocacao(
            &json!({"cls": "m_u000_a", "on": "caster", "at": "feet", "fw": 1}),
            false,
        );
        assert_eq!(
            (pes.cima, pes.segue, pes.no_alvo, pes.ate_o_tiro),
            (-1.0, true, false, false)
        );
        let soco = colocacao(&json!({"cls": "p_u004_a", "on": "target"}), false);
        assert_eq!((soco.no_alvo, soco.atras), (true, 0.5));
        let estouro = colocacao(&json!({"cls": "m_u000_d", "on": "projectile"}), true);
        assert_eq!((estouro.no_alvo, estouro.atras), (true, 1.2));
    }

    #[test]
    fn antecedencias_do_referencia() {
        assert_eq!(antecedencia(Some(2), None), 0.4);
        assert_eq!(antecedencia(Some(3), None), 0.0);
        assert_eq!(antecedencia(Some(1), Some(0.5)), 0.5);
        assert_eq!(tempo_de_voo(Some(2), 0.0), 0.4);
        assert_eq!(tempo_de_voo(Some(2), 0.7), 0.7);
        assert_eq!(tempo_de_voo(Some(3), 0.0), 0.0);
        assert!(canal(2.0, 1.0).is_none());
        assert!(canal(5.0, 1.0).is_some());
    }
}
