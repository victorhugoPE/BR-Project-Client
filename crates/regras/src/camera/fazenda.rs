//! Só no autofarm: vira a câmera para onde o personagem vai (cliente anterior `farm-camera.js`, 25/12/2026).

use std::f64::consts::{PI, TAU};

const SEM_MAOS_S: f64 = 4.0;
const CORRIDA_MINIMA_M: f64 = 3.0;
const COMECA: f64 = 25.0 * PI / 180.0;
const TERMINA: f64 = 2.0 * PI / 180.0;
const VELOCIDADE_MAXIMA: f64 = 45.0 * PI / 180.0;
const SUAVE: f64 = 1.2;
const ACELERACAO: f64 = 1.2;

fn mais_curto(a: f64) -> f64 {
    a - (a / TAU).round() * TAU
}

#[derive(Debug, Clone, Default)]
pub struct Fazenda {
    sem_maos: f64,
    mira: Option<f64>,
    velocidade: f64,
}

/// Posições em (x, z), metros.
#[derive(Debug, Clone, Copy)]
pub struct Quadro {
    pub dt: f64,
    pub giro: f64,
    pub tocando: bool,
    pub ligado: bool,
    pub de: (f64, f64),
    pub destino: Option<(f64, f64)>,
    /// Alvo fora do quadro.
    pub inimigo: Option<(f64, f64)>,
}

impl Fazenda {
    fn parar(&mut self) {
        self.mira = None;
        self.velocidade = 0.0;
    }

    /// Quanto somar ao giro neste quadro.
    pub fn passo(&mut self, q: &Quadro) -> f64 {
        self.sem_maos = if q.tocando {
            SEM_MAOS_S
        } else {
            (self.sem_maos - q.dt).max(0.0)
        };
        if !q.ligado || self.sem_maos > 0.0 {
            self.parar();
            return 0.0;
        }
        let longe = |g: &(f64, f64)| (g.0 - q.de.0).hypot(g.1 - q.de.1) >= CORRIDA_MINIMA_M;
        if let Some(p) = q.destino.filter(longe).or(q.inimigo) {
            let quer = (p.0 - q.de.0).atan2(p.1 - q.de.1);
            if self.mira.is_some() || mais_curto(quer - q.giro).abs() > COMECA {
                self.mira = Some(quer);
            }
        }
        let Some(mira) = self.mira else { return 0.0 };
        let falta = mais_curto(mira - q.giro);
        if falta.abs() < TERMINA && self.velocidade.abs() < TERMINA * SUAVE * 1.5 {
            self.parar();
            return 0.0;
        }
        let quer = (falta * SUAVE).clamp(-VELOCIDADE_MAXIMA, VELOCIDADE_MAXIMA);
        let passo = ACELERACAO * q.dt;
        self.velocidade += (quer - self.velocidade).clamp(-passo, passo);
        self.velocidade * q.dt
    }
}

#[cfg(test)]
mod testes {
    //! Casos de cliente anterior `farm-camera.test.mjs`.
    use super::*;

    const DT: f64 = 1.0 / 60.0;

    fn em(graus: f64, m: f64) -> (f64, f64) {
        let r = graus.to_radians();
        (r.sin() * m, r.cos() * m)
    }

    fn q(destino: Option<(f64, f64)>) -> Quadro {
        Quadro {
            dt: DT,
            giro: 0.0,
            tocando: false,
            ligado: true,
            de: (0.0, 0.0),
            destino,
            inimigo: None,
        }
    }

    /// Devolve (giro final, mais rápido, maior salto), em graus.
    fn correr(c: &mut Fazenda, s: f64, base: Quadro, inicio: f64) -> (f64, f64, f64) {
        let mut giro = inicio.to_radians();
        let (mut antes, mut rapido, mut salto) = (0.0_f64, 0.0_f64, 0.0_f64);
        for _ in 0..(s / DT).round() as u32 {
            let v = c.passo(&Quadro { giro, ..base });
            giro += v;
            let taxa = v.to_degrees() / DT;
            rapido = rapido.max(taxa.abs());
            salto = salto.max((taxa - antes).abs());
            antes = taxa;
        }
        (giro.to_degrees(), rapido, salto)
    }

    fn giro_apos(s: f64, base: Quadro) -> f64 {
        correr(&mut Fazenda::default(), s, base, 0.0).0
    }

    #[test]
    fn olha_para_o_destino_mesmo_de_frente_e_pelo_lado_curto() {
        assert!((giro_apos(6.0, q(Some(em(90.0, 20.0)))) - 90.0).abs() < 6.0);
        assert!((giro_apos(8.0, q(Some(em(180.0, 20.0)))).abs() - 180.0).abs() < 6.0);
        let c = correr(
            &mut Fazenda::default(),
            5.0,
            q(Some(em(-150.0, 20.0))),
            170.0,
        );
        assert!((c.0 - 210.0).abs() < 6.0);
    }

    #[test]
    fn suave_e_no_maximo_45_graus_por_segundo() {
        let (_, rapido, salto) =
            correr(&mut Fazenda::default(), 8.0, q(Some(em(170.0, 20.0))), 0.0);
        assert!(rapido <= 45.0 && salto <= 3.0, "{rapido} {salto}");
    }

    #[test]
    fn desvio_pequeno_e_passo_curto_deixam_parado() {
        assert_eq!(giro_apos(2.0, q(Some(em(20.0, 20.0)))), 0.0);
        assert_eq!(giro_apos(2.0, q(Some(em(90.0, 1.5)))), 0.0);
        let fora = Quadro {
            inimigo: Some(em(120.0, 3.0)),
            ..q(None)
        };
        assert!((giro_apos(7.0, fora) - 120.0).abs() < 6.0);
    }

    #[test]
    fn mao_do_jogador_cala_por_4_segundos_e_desligado_esquece() {
        let base = q(Some(em(90.0, 20.0)));
        let mut c = Fazenda::default();
        assert_eq!(
            c.passo(&Quadro {
                tocando: true,
                ..base
            }),
            0.0
        );
        assert_eq!(correr(&mut c, 3.8, base, 0.0).0, 0.0);
        assert!(correr(&mut c, 6.0, base, 0.0).0 > 80.0);
        let mut c = Fazenda::default();
        correr(&mut c, 0.5, base, 0.0);
        let desligado = Quadro {
            ligado: false,
            ..base
        };
        assert_eq!(correr(&mut c, 2.0, desligado, 0.0).0, 0.0);
        assert_eq!(correr(&mut c, 2.0, q(None), 0.0).0, 0.0);
    }
}
