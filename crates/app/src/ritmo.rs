//! No máximo 60 quadros por segundo numa tela de 120 Hz, sem correr atrás do atraso.
//!
//! Segurar um ritmo mais baixo para o aparelho que não dá 60 foi tentado e medido no moto g34 (28/12):
//! os quadros saem mais parelhos, mas a média cai de 43 para 35 e o mínimo de 37 para 26, porque com
//! folga o Android deixa a placa mais lenta.

/// Como no cliente anterior, o computador não tem teto de quadros.
pub const TETO_NO_COMPUTADOR: u32 = 0;
const PERIODO_MS: f64 = 1000.0 / 60.0;
/// O navegador chama um pouco antes ou depois do instante exato.
const FOLGA_MS: f64 = 2.0;
/// Chamadas olhadas para saber de quanto em quanto a tela varre.
const CHAMADAS: u32 = 60;

#[derive(Debug, Default)]
pub struct Ritmo {
    proximo: Option<f64>,
    /// `?fpsCap=`; `None` é o teto de 60.
    teto: Option<u32>,
    tela: Tela,
}

/// O menor vão entre chamadas é uma varredura; os maiores são atraso.
#[derive(Debug, Default)]
struct Tela {
    chamada: Option<f64>,
    contadas: u32,
    menor: Option<f64>,
    varredura: Option<f64>,
}

impl Tela {
    fn chamada(&mut self, instante: f64) {
        let Some(vao) = self.chamada.replace(instante).map(|antes| instante - antes) else {
            return;
        };
        if vao > 5.0 {
            self.menor = Some(self.menor.map_or(vao, |m| m.min(vao)));
        }
        self.contadas += 1;
        if self.contadas >= CHAMADAS {
            self.contadas = 0;
            self.varredura = self.menor.take().or(self.varredura);
        }
    }
}

impl Ritmo {
    /// cliente anterior `fpsCapFromSearch`: 0 tira o teto, 30 e 60 valem, o resto é 60.
    pub fn definir_teto(&mut self, fps: u32) {
        self.teto = matches!(fps, 0 | 30 | 60).then_some(fps);
        self.proximo = None;
    }

    /// `instante` do `requestAnimationFrame`, em ms. Verdadeiro: desenhe neste.
    pub fn desenhar(&mut self, instante: f64) -> bool {
        self.tela.chamada(instante);
        let periodo = match self.teto {
            Some(0) => return true,
            Some(fps) => 1000.0 / f64::from(fps),
            None => PERIODO_MS,
        };
        let Some(proximo) = self.proximo else {
            self.proximo = Some(instante + periodo);
            return true;
        };
        if instante + FOLGA_MS < proximo {
            return false;
        }
        // Correr atrás do atraso manda dois quadros colados, entope a placa e atrasa o seguinte: um
        // tropeço virava segundos de trancos (moto g34, 28/12). Menos de uma varredura não é atraso,
        // é a tela de 90 ou 144 Hz, em que 60 cai entre duas.
        let em_dia = instante - proximo < self.tela.varredura.unwrap_or(PERIODO_MS) * 0.9;
        let base = if em_dia { proximo } else { instante };
        self.proximo = Some(base + periodo);
        true
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn conta(hz: f64, de: f64, ate: f64, r: &mut Ritmo) -> usize {
        let passo = 1000.0 / hz;
        let n = ((ate - de) / passo) as usize;
        (0..n)
            .filter(|i| r.desenhar(de + *i as f64 * passo))
            .count()
    }

    #[test]
    fn sessenta_em_tela_de_120_e_de_60_e_de_90() {
        for hz in [120.0, 90.0, 60.0, 144.0] {
            let n = conta(hz, 0.0, 10_000.0, &mut Ritmo::default());
            assert!((590..=601).contains(&n), "{hz} Hz: {n}");
        }
    }

    /// cliente anterior `?fpsCap=`: 30 e 60 forçam, 0 tira o teto, outro valor é 60.
    #[test]
    fn a_chave_do_endereco_muda_o_teto() {
        for (chave, esperado) in [(30, 290..=301), (0, 1190..=1201), (45, 590..=601)] {
            let mut r = Ritmo::default();
            r.definir_teto(chave);
            let n = conta(120.0, 0.0, 10_000.0, &mut r);
            assert!(esperado.contains(&n), "{chave}: {n}");
        }
    }

    #[test]
    fn parada_longa_nao_vira_rajada() {
        let mut r = Ritmo::default();
        conta(120.0, 0.0, 1000.0, &mut r);
        assert_eq!(
            [5000.0, 5008.3, 5016.6].map(|t| r.desenhar(t)),
            [true, false, true]
        );
    }

    #[test]
    fn um_quadro_atrasado_nao_puxa_o_seguinte_para_mais_perto() {
        let mut r = Ritmo::default();
        conta(120.0, 0.0, 1500.0, &mut r);
        let mut desenhou = Vec::new();
        // 40 ms sem chamada, e a tela volta a varrer a 120 Hz.
        for i in 0..20 {
            let t = 1540.0 + f64::from(i) * 1000.0 / 120.0;
            if r.desenhar(t) {
                desenhou.push(t);
            }
        }
        assert!(
            desenhou.windows(2).all(|v| v[1] - v[0] > 15.0),
            "{desenhou:?}"
        );
    }
}
