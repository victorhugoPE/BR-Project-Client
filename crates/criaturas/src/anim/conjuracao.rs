//! Horário das fases de uma conjuração (cliente anterior `native-castschedule.js`, `native-skillanim.js`).
//! O nativo recebe o tempo de voo do efeito; sem ele vale o ramo "sem agente".

const TRANSICAO: f32 = 0.2;
const ADIANTO_MINIMO: f32 = 0.15;
const ADIANTO_DE_PROJETIL: f32 = 0.4;

/// Fases de `skillgrp.animation`, na ordem do cliente.
#[must_use]
pub fn fases_da_animacao(codigo: &str) -> Option<&'static [&'static str]> {
    const TABELA: &[(&str, &[&str])] = &[
        ("A", &["castShort", "castEnd", "magicNoTarget"]),
        ("B", &["castShort", "castEnd", "magicShot"]),
        ("C", &["castShort", "castEnd", "magicThrow"]),
        ("D", &["castMid", "castEnd", "magicNoTarget"]),
        ("E", &["castMid", "castEnd", "magicShot"]),
        ("F", &["castMid", "castEnd", "magicThrow"]),
        ("G", &["castLong", "castEnd", "magicNoTarget"]),
        ("H", &["castLong", "castEnd", "magicShot"]),
        ("I", &["castLong", "castEnd", "magicThrow"]),
        ("J", &["castEnd", "magicNoTarget"]),
        ("K", &["castEnd", "magicShot"]),
        ("L", &["castEnd", "magicThrow"]),
        ("M", &["picItem"]),
        ("N", &["spAtk27"]),
        ("S", &["spAtk01"]),
        ("T", &["spAtk02"]),
        ("U", &["spAtk03"]),
        ("V", &["spAtk04"]),
        ("W", &["spAtk05"]),
        ("X", &["spAtk06"]),
        ("Y", &["shieldAtk"]),
        ("Z", &["spAtk28"]),
        ("MIX01", &["spAtk09", "spAtk17", "spAtk24"]),
        ("MIX02", &["spAtk07", "spAtk16", "spAtk25"]),
        ("MIX03", &["spAtk07", "spAtk13", "spAtk20"]),
        ("MIX04", &["spAtk07", "spAtk12", "spAtk21"]),
        ("MIX05", &["spAtk08", "spAtk13", "spAtk22"]),
        ("MIX06", &["spAtk10", "spAtk11", "spAtk18"]),
        ("MIX07", &["spAtk10", "spAtk11", "spAtk19"]),
        ("MIX08", &["spAtk07", "spAtk14", "spAtk23"]),
        ("MIX09", &["spAtk09", "spAtk15", "spAtk26"]),
        ("MS01", &["atk01", "atk02", "atk03"]),
    ];
    TABELA
        .iter()
        .find(|(c, _)| c.eq_ignore_ascii_case(codigo))
        .map(|&(_, f)| f)
}

/// Fase que se estica em laço para preencher o `hitTime`.
fn fase_flexivel(codigo: &str) -> Option<usize> {
    let c = codigo.to_ascii_uppercase();
    match c.as_str() {
        "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "MS01" => Some(1),
        "J" | "K" | "L" => Some(0),
        _ => None,
    }
}

/// Fase como a tabela do peão a descreve.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FaseDaTabela {
    pub clipe: String,
    pub quadros: u32,
    pub taxa: f32,
    /// Posição (0..1) do último `AttackShot`.
    pub contato: Option<f32>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FasePlanejada {
    pub clipe: String,
    pub quadros: u32,
    pub taxa: f32,
    pub em_laco: bool,
    pub fim_s: f32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Horario {
    pub fases: Vec<FasePlanejada>,
    pub ritmo: f32,
    pub transicao: f32,
}

/// Instante do clipe a mostrar.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Amostra<'a> {
    pub fase: usize,
    pub clipe: &'a str,
    pub tempo: f32,
    /// Período fechado (laço) ou `None`.
    pub periodo: Option<f32>,
}

impl Horario {
    #[must_use]
    pub fn duracao(&self) -> f32 {
        self.fases.last().map_or(0.0, |f| f.fim_s)
    }

    /// Quando começa a fase `i`, em segundos.
    #[must_use]
    pub fn inicio(&self, i: usize) -> f32 {
        i.checked_sub(1)
            .and_then(|a| self.fases.get(a))
            .map_or(self.transicao, |f| f.fim_s)
    }

    /// `None` quando a conjuração acabou.
    #[must_use]
    pub fn amostra(&self, t: f32) -> Option<Amostra<'_>> {
        let i = self.fases.iter().position(|f| t <= f.fim_s)?;
        let f = &self.fases[i];
        let local = (t - self.inicio(i)).max(0.0) * self.ritmo;
        let taxa = f.taxa.max(1e-3);
        let periodo = f.quadros as f32 / taxa;
        let tempo = if f.em_laco {
            local % periodo
        } else {
            local.min((f.quadros.saturating_sub(1)) as f32 / taxa)
        };
        Some(Amostra {
            fase: i,
            clipe: &f.clipe,
            tempo,
            periodo: f.em_laco.then_some(periodo),
        })
    }
}

/// `taxa_de_conjuracao` é `mAtkSpd / 333`; `fases` segue `fases_da_animacao` e `None` é vaga
/// vazia no original. `estilo` é o `cast_style` da magia.
#[must_use]
pub fn planejar(
    codigo: &str,
    estilo: i32,
    hit_time_ms: u32,
    taxa_de_conjuracao: f32,
    fases: &[Option<FaseDaTabela>],
) -> Option<Horario> {
    let slots = fases_da_animacao(codigo)?;
    let flex = fase_flexivel(codigo);
    if estilo <= 0 || hit_time_ms == 0 || fases.len() != slots.len() {
        return None;
    }
    let velocidade = taxa_de_conjuracao;
    if !(velocidade.is_finite() && velocidade > 0.0) {
        return None;
    }
    let hit = hit_time_ms as f32 / 1000.0;
    let adianto = match estilo {
        2 | 5 | 8 | 10 => ADIANTO_DE_PROJETIL,
        3 | 12 => 0.0,
        14 => 2.0,
        _ => ADIANTO_MINIMO,
    };
    if fases
        .iter()
        .enumerate()
        .any(|(i, f)| f.is_none() && Some(i) == flex)
    {
        return None;
    }
    let duracao = |i: usize| -> f32 {
        match &fases[i] {
            Some(f) if Some(i) != flex => f.quadros as f32 / f.taxa,
            _ => 0.0,
        }
    };
    let mut fase_do_tiro = None;
    let (mut deslocamento, mut ataque) = (0.0_f32, 0.0_f32);
    for i in (0..slots.len()).rev() {
        if Some(i) == flex {
            continue;
        }
        if deslocamento > 0.0 {
            ataque += duracao(i);
        } else {
            let marca = fases[i].as_ref().and_then(|f| f.contato);
            fase_do_tiro = Some(i);
            deslocamento = marca.map_or(0.0, |m| m * duracao(i));
            ataque = deslocamento;
        }
    }
    if ataque == 0.0 {
        fase_do_tiro = Some(slots.len() - 1);
        ataque = (0..slots.len()).map(duracao).sum();
    }
    if fase_do_tiro.is_none() || ataque.is_nan() || ataque <= 0.0 {
        return None;
    }
    let sem_escala = estilo == 13 && flex.is_some();
    let escala = if sem_escala { 1.0 } else { velocidade };
    let (ritmo, transicao, mut elastico);
    if flex.is_some() {
        elastico = hit - adianto - (ataque + TRANSICAO) / escala;
        transicao = TRANSICAO / escala;
        if elastico < 0.0 {
            let resto = hit - adianto - TRANSICAO / velocidade;
            if resto <= 1e-4 {
                return None;
            }
            ritmo = ataque / resto;
            elastico = 0.0;
        } else {
            ritmo = velocidade;
        }
    } else {
        let resto = hit - adianto - TRANSICAO;
        if resto <= 0.0 {
            return None;
        }
        ritmo = ataque / resto;
        transicao = TRANSICAO;
        elastico = 0.0;
    }
    let ritmo_de_toque = if sem_escala { 1.0 } else { ritmo };
    let mut anterior = transicao;
    let mut planejadas: Vec<FasePlanejada> = Vec::with_capacity(slots.len());
    for (i, f) in fases.iter().enumerate() {
        let em_laco = Some(i) == flex;
        let mut fim = anterior
            + if em_laco {
                elastico
            } else {
                duracao(i) / ritmo_de_toque
            };
        if !em_laco && i == 0 && slots.len() > 1 && adianto >= ADIANTO_MINIMO {
            fim -= fim / (hit - adianto) * ADIANTO_MINIMO;
        }
        anterior = fim;
        match f {
            Some(f) => planejadas.push(FasePlanejada {
                clipe: f.clipe.clone(),
                quadros: f.quadros,
                taxa: f.taxa,
                em_laco,
                fim_s: fim,
            }),
            None => {
                if let Some(ultima) = planejadas.last_mut() {
                    ultima.fim_s = fim;
                }
            }
        }
    }
    (!planejadas.is_empty()).then_some(Horario {
        fases: planejadas,
        ritmo: ritmo_de_toque,
        transicao,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    fn fase(clipe: &str, quadros: u32, contato: Option<f32>) -> Option<FaseDaTabela> {
        Some(FaseDaTabela {
            clipe: clipe.into(),
            quadros,
            taxa: 30.0,
            contato,
        })
    }

    fn fases() -> [Option<FaseDaTabela>; 3] {
        [
            fase("castShort", 45, None),
            fase("castEnd", 20, None),
            fase("magicShot", 30, Some(0.5)),
        ]
    }

    /// Saídas de `planNativeCastSchedule` do cliente anterior para as mesmas entradas (hit de 2 s: não cabe e acelera).
    #[test]
    fn hit_curto_acelera_como_no_referencia() {
        let h = planejar("B", 1, 2000, 1.0, &fases()).unwrap();
        assert!((h.ritmo - 1.212_121_2).abs() < 1e-5);
        for (f, esperado) in h.fases.iter().zip([1.320_946, 1.320_946, 2.145_946]) {
            assert!((f.fim_s - esperado).abs() < 1e-5, "{h:?}");
        }
        assert_eq!(h.amostra(0.1).unwrap().tempo, 0.0);
        assert_eq!(h.amostra(1.8).unwrap().clipe, "magicShot");
        assert!(h.amostra(9.0).is_none());
        assert!(planejar("B", 0, 800, 1.0, &fases()).is_none());
    }

    #[test]
    fn hit_longo_estica_a_fase_flexivel() {
        let h = planejar("B", 1, 4000, 1.0, &fases()).unwrap();
        assert!(h.fases[1].em_laco && h.ritmo == 1.0);
        for (f, esperado) in h.fases.iter().zip([1.633_766_3, 3.283_766_3, 4.283_766_3]) {
            assert!((f.fim_s - esperado).abs() < 1e-5, "{h:?}");
        }
    }

    #[test]
    fn codigos() {
        assert_eq!(fases_da_animacao("s"), Some(&["spAtk01"][..]));
        assert!(fases_da_animacao("??").is_none());
    }
}
