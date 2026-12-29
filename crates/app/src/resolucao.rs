//! Resolução que acompanha o celular (`editor/world/js/perf/adaptive-resolution.js`): quadro lento
//! por um tempo encolhe o alvo um degrau, quadro rápido devolve. Ligada só no celular.
use std::collections::VecDeque;

const DESCE_MS: f64 = 30.0;
const DESCE_APOS_MS: f64 = 1000.0;
const SOBE_MS: f64 = 23.0;
const SOBE_APOS_MS: f64 = 4000.0;
const DEGRAU_DESCE: f32 = 0.1;
const DEGRAU_SOBE: f32 = 0.05;
const MINIMO: f32 = 0.8;
const ENTRE_MUDANCAS_MS: f64 = 1500.0;
const JANELA_MS: f64 = 1000.0;
const DISPARATE_MS: f64 = 250.0;
const AMOSTRAS_MINIMAS: usize = 8;
const APOS_CARGA_MS: f64 = 2000.0;
const PARADA_MS: f64 = 600.0;

#[derive(Debug)]
pub struct Resolucao {
    pub ligada: bool,
    pub escala: f32,
    amostras: VecDeque<(f64, f64)>,
    ultimo: Option<f64>,
    lento_desde: Option<f64>,
    rapido_desde: Option<f64>,
    mudou_em: f64,
    volta_em: f64,
    pausada: bool,
    mexeu_em: f64,
}

impl Resolucao {
    #[must_use]
    pub fn nova(ligada: bool) -> Self {
        Self {
            ligada,
            escala: 1.0,
            amostras: VecDeque::with_capacity(128),
            ultimo: None,
            lento_desde: None,
            rapido_desde: None,
            mudou_em: f64::NEG_INFINITY,
            volta_em: f64::NEG_INFINITY,
            pausada: false,
            mexeu_em: f64::NEG_INFINITY,
        }
    }

    fn zerar(&mut self, ultimo: Option<f64>) {
        self.amostras.clear();
        self.ultimo = ultimo;
        self.lento_desde = None;
        self.rapido_desde = None;
    }

    /// Um quadro desenhado. `Some`: a escala mudou.
    pub fn quadro(&mut self, agora: f64, carregando: bool, mexendo: bool) -> Option<f32> {
        if !self.ligada {
            return None;
        }
        if mexendo {
            self.mexeu_em = agora;
        }
        if carregando {
            self.pausada = true;
            self.zerar(None);
            return None;
        }
        if std::mem::take(&mut self.pausada) {
            self.volta_em = agora + APOS_CARGA_MS;
        }
        if agora < self.volta_em {
            self.ultimo = Some(agora);
            return None;
        }
        let antes = self.ultimo.replace(agora)?;
        let dt = agora - antes;
        if !(0.0..=DISPARATE_MS).contains(&dt) {
            return None;
        }
        self.amostras.push_back((agora, dt));
        while self
            .amostras
            .front()
            .is_some_and(|(t, _)| agora - t > JANELA_MS)
        {
            self.amostras.pop_front();
        }
        if self.amostras.len() < AMOSTRAS_MINIMAS {
            return None;
        }
        let mut dts: Vec<f64> = self.amostras.iter().map(|(_, d)| *d).collect();
        dts.sort_by(f64::total_cmp);
        let meio = dts.len() / 2;
        let mediana = if dts.len() % 2 == 1 {
            dts[meio]
        } else {
            (dts[meio - 1] + dts[meio]) / 2.0
        };
        if mediana > DESCE_MS {
            self.rapido_desde = None;
            self.lento_desde.get_or_insert(agora);
        } else if mediana < SOBE_MS {
            self.lento_desde = None;
            self.rapido_desde.get_or_insert(agora);
        } else {
            self.lento_desde = None;
            self.rapido_desde = None;
        }
        if agora - self.mudou_em < ENTRE_MUDANCAS_MS || agora - self.mexeu_em < PARADA_MS {
            return None;
        }
        let passou = |d: Option<f64>, p: f64| d.is_some_and(|d| agora - d >= p);
        let alvo = if passou(self.lento_desde, DESCE_APOS_MS) {
            self.escala - DEGRAU_DESCE
        } else if passou(self.rapido_desde, SOBE_APOS_MS) {
            self.escala + DEGRAU_SOBE
        } else {
            return None;
        };
        let alvo = ((alvo * 100.0).round() / 100.0).clamp(MINIMO, 1.0);
        if (alvo - self.escala).abs() < 1e-3 {
            return None;
        }
        self.escala = alvo;
        self.mudou_em = agora;
        self.zerar(Some(agora));
        Some(alvo)
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn roda(r: &mut Resolucao, de: &mut f64, dt: f64, ms: f64, mexendo: bool) {
        let fim = *de + ms;
        while *de < fim {
            *de += dt;
            r.quadro(*de, false, mexendo);
        }
    }

    #[test]
    fn desce_quando_lento_e_sobe_devagar() {
        let (mut r, mut t) = (Resolucao::nova(true), 0.0);
        roda(&mut r, &mut t, 40.0, 1500.0, false);
        assert!((r.escala - 0.9).abs() < 1e-3);
        roda(&mut r, &mut t, 40.0, 8000.0, false);
        assert!((r.escala - 0.8).abs() < 1e-3, "nunca abaixo de 0,8");
        roda(&mut r, &mut t, 16.0, 6000.0, false);
        assert!((r.escala - 0.85).abs() < 1e-3);
    }

    #[test]
    fn nao_muda_com_a_camera_mexendo_nem_desligada() {
        let (mut r, mut t) = (Resolucao::nova(true), 0.0);
        roda(&mut r, &mut t, 40.0, 5000.0, true);
        assert!((r.escala - 1.0).abs() < 1e-3);
        let (mut r, mut t) = (Resolucao::nova(false), 0.0);
        roda(&mut r, &mut t, 40.0, 5000.0, false);
        assert!((r.escala - 1.0).abs() < 1e-3);
    }
}
