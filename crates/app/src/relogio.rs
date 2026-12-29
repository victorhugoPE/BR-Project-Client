//! Hora do jogo (`gameclock.js` com `atmosphere.js`): no modo do cliente começa na hora escolhida
//! (12 h) e anda `velocidade` horas por hora real (6); no modo do servidor o `ClientSetTime`
//! acerta e anda 6x. Atmosfera desligada: meio-dia parado.

const RAZAO_DO_JOGO: f64 = 6.0;

/// As opções que mandam no relógio. O padrão é o do cliente anterior.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ajuste {
    pub ligada: bool,
    pub do_servidor: bool,
    pub hora: f32,
    /// Horas de jogo por hora real; 0 é parado.
    pub velocidade: f32,
}

impl Default for Ajuste {
    fn default() -> Self {
        Self {
            ligada: true,
            do_servidor: false,
            hora: 12.0,
            velocidade: 6.0,
        }
    }
}

#[derive(Debug, Default)]
pub struct Relogio {
    antes: Option<Ajuste>,
    /// Hora em `base_s` (segundos do relógio de quem chama).
    base_h: f64,
    base_s: f64,
}

impl Relogio {
    fn andada(&self, agora: f64, razao: f64) -> f64 {
        (self.base_h + (agora - self.base_s) * razao / 3600.0).rem_euclid(24.0)
    }

    /// `servidor`: (minutos do dia, razão, quando chegou), como em `regras::Ceu::hora`.
    pub fn hora(&mut self, agora: f64, a: Ajuste, servidor: Option<(i32, i32, f64)>) -> f32 {
        if self.antes != Some(a) {
            self.base_h = match self.antes {
                None => f64::from(a.hora),
                Some(v) if v.hora != a.hora => f64::from(a.hora),
                // Só a velocidade ou o modo mudaram: segue de onde estava.
                Some(v) if v.ligada => self.andada(agora, f64::from(v.velocidade.max(0.0))),
                Some(_) => 12.0,
            };
            self.base_s = if self.antes.is_none() { 0.0 } else { agora };
            self.antes = Some(a);
        }
        if !a.ligada {
            return 12.0;
        }
        match (a.do_servidor, servidor) {
            (true, Some((min, razao, quando))) => {
                let razao = if razao > 0 {
                    f64::from(razao)
                } else {
                    RAZAO_DO_JOGO
                };
                let h = f64::from(min) / 60.0 + (agora - quando).max(0.0) * razao / 3600.0;
                h.rem_euclid(24.0) as f32
            }
            (true, None) => self.andada(agora, RAZAO_DO_JOGO) as f32,
            (false, _) => self.andada(agora, f64::from(a.velocidade.max(0.0))) as f32,
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn perto(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-3
    }

    #[test]
    fn meio_dia_e_seis_vezes_mais_rapido() {
        let mut r = Relogio::default();
        let a = Ajuste::default();
        assert!(perto(r.hora(0.0, a, None), 12.0));
        // 10 min reais = 1 h de jogo; o servidor não manda no modo do cliente.
        assert!(perto(r.hora(600.0, a, Some((60, 6, 0.0))), 13.0));
    }

    #[test]
    fn modo_do_servidor_velocidade_e_desligado() {
        let mut r = Relogio::default();
        let servidor = Ajuste {
            do_servidor: true,
            ..Ajuste::default()
        };
        assert!(perto(
            r.hora(700.0, servidor, Some((23 * 60, 6, 100.0))),
            0.0
        ));
        let mut r = Relogio::default();
        let mut a = Ajuste::default();
        r.hora(0.0, a, None);
        a.velocidade = 0.0;
        assert!(perto(r.hora(600.0, a, None), 13.0));
        assert!(perto(r.hora(1200.0, a, None), 13.0));
        a.hora = 1.0;
        assert!(perto(r.hora(1200.0, a, None), 1.0));
        a.ligada = false;
        assert!(perto(r.hora(1800.0, a, None), 12.0));
    }
}
