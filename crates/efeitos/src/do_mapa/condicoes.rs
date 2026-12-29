//! Quando um emissor do mapa com marca existe: `movimento` (luminárias e gôndolas, que ficam
//! paradas), `clima` (no horário do `WeatherRangeTime`) e `evento` (o `EventTrigger` do servidor
//! com um dos ids do `L2GameEvent`).
use serde_json::Value;

/// Ligadas sem ninguém pedir: o balanço não é evento, e o clima é a opção de vídeo do cliente.
pub(super) const DE_FABRICA: [&str; 2] = ["movimento", "clima"];

pub(super) struct Condicoes {
    nomes: Vec<String>,
    eventos: Vec<i32>,
    /// Começo e fim, em horas do jogo; vazio é o dia todo.
    horas: Vec<[f32; 2]>,
}

/// `HHMM` (1330 é 13h30) em horas.
fn hora(hhmm: &Value) -> f32 {
    let v = hhmm.as_f64().unwrap_or(0.0) as f32;
    let h = (v / 100.0).floor();
    h + (v - h * 100.0) / 60.0
}

impl Condicoes {
    pub(super) fn ler(linha: &Value) -> Self {
        let lista = |v: &Value| v.as_array().cloned().unwrap_or_default();
        Self {
            nomes: lista(&linha["cond"])
                .iter()
                .filter_map(|c| c.as_str().map(str::to_owned))
                .collect(),
            eventos: lista(&linha["gameEvent"])
                .iter()
                .filter_map(|e| e["id"].as_i64().and_then(|id| i32::try_from(id).ok()))
                .collect(),
            horas: lista(&linha["weather"]["time"])
                .iter()
                .map(|f| [hora(&f[0]), hora(&f[1])])
                .collect(),
        }
    }

    pub(super) fn sem_marca(&self) -> bool {
        self.nomes.is_empty()
    }

    pub(super) fn de_clima(&self) -> bool {
        self.nomes.iter().any(|c| c == "clima")
    }

    /// Todas as marcas ligadas; a de evento também vale pelo id que o servidor acendeu.
    pub(super) fn valem(&self, ativas: &[String], acesos: &[i32]) -> bool {
        self.nomes.iter().all(|c| {
            ativas.contains(c)
                || (c == "evento" && self.eventos.iter().any(|id| acesos.contains(id)))
        })
    }

    pub(super) fn no_horario(&self, agora: f32) -> bool {
        self.horas.is_empty()
            || self.horas.iter().any(|&[de, ate]| {
                if de <= ate {
                    de <= agora && agora < ate
                } else {
                    agora >= de || agora < ate
                }
            })
    }
}
