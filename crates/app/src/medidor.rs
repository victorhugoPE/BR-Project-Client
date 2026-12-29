//! Junta os quadros de meio segundo num recado só.
use contratos::pagina::DoMotor;

const JANELA_MS: f64 = 500.0;

#[derive(Debug, Default)]
pub struct Medidor {
    inicio: Option<f64>,
    quadros: u32,
    cpu: f64,
}

impl Medidor {
    /// `agora` em milissegundos. O primeiro quadro depois de `novo`/pausa só marca o início.
    pub fn quadro(&mut self, agora: f64, ms_cpu: f64, ms_gpu: Option<f32>) -> Option<DoMotor> {
        let Some(inicio) = self.inicio else {
            self.inicio = Some(agora);
            return None;
        };
        self.quadros += 1;
        self.cpu += ms_cpu;
        let passou = agora - inicio;
        if passou < JANELA_MS {
            return None;
        }
        let recado = DoMotor::Quadros {
            fps: (f64::from(self.quadros) * 1000.0 / passou) as f32,
            ms_cpu: (self.cpu / f64::from(self.quadros)) as f32,
            ms_gpu,
        };
        *self = Self {
            inicio: Some(agora),
            ..Self::default()
        };
        Some(recado)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn media_de_meio_segundo() {
        let mut m = Medidor::default();
        let mut saiu = None;
        for i in 0..=30 {
            saiu = saiu.or(m.quadro(f64::from(i) * 20.0, 2.0, Some(1.5)));
        }
        assert_eq!(
            saiu.unwrap(),
            DoMotor::Quadros {
                fps: 50.0,
                ms_cpu: 2.0,
                ms_gpu: Some(1.5)
            }
        );
    }
}
