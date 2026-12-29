//! O som da garoa e da chuva, com as três gravações do original (`AmbSound`, `AmbSound2`). São curtas (3 s) e ralas: tocadas juntas,
//! em velocidades que não casam, viram uma chuva sem volta que se perceba. Debaixo de telhado ela soa longe.
use super::Sons;
use contratos::som::Comando;

const FADE_S: f32 = 2.5;
const FADE_NO_TETO_S: f32 = 0.6;
const LONGE: f32 = 0.38;
const GRAVE: f32 = 0.82;

/// (gravação, ganho, velocidade).
type Camada = (&'static str, f32, f32);
const GAROA: [Camada; 2] = [
    ("ambsound.rain_01", 0.9, 1.27),
    ("ambsound2.rain_01", 0.6, 1.09),
];
const CHUVA: [Camada; 4] = [
    ("ambsound2.rain_02", 1.8, 1.0),
    ("ambsound2.rain_01", 1.5, 0.83),
    ("ambsound.rain_01", 1.4, 1.19),
    ("ambsound2.rain_02", 1.1, 0.71),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Chove {
    pub garoa: bool,
    /// O jogador está debaixo de telhado.
    pub coberto: bool,
}

impl Chove {
    fn camadas(self) -> &'static [Camada] {
        if self.garoa { &GAROA } else { &CHUVA }
    }

    fn chave(self, i: usize) -> String {
        let modo = if self.garoa { "garoa" } else { "chuva" };
        let onde = if self.coberto { "dentro" } else { "fora" };
        format!("tempo:{modo}:{onde}:{i}")
    }
}

impl Sons {
    /// O tempo agora; `None` é seco. Só manda algo quando muda.
    pub fn chover(&mut self, agora: Option<Chove>) {
        if agora == self.chuva {
            return;
        }
        // Entrar numa casa é na hora; o tempo muda aos poucos.
        let so_o_teto = matches!((self.chuva, agora), (Some(a), Some(b)) if a.garoa == b.garoa);
        let fade = if so_o_teto { FADE_NO_TETO_S } else { FADE_S };
        if let Some(antes) = self.chuva {
            for i in 0..antes.camadas().len() {
                self.fila.push(Comando::AmbienteParar {
                    chave: antes.chave(i),
                    fade,
                });
            }
        }
        if let Some(c) = agora {
            for (i, &(som, ganho, tom)) in c.camadas().iter().enumerate() {
                let (perto, grave) = if c.coberto {
                    (LONGE, GRAVE)
                } else {
                    (1.0, 1.0)
                };
                self.fila.push(Comando::AmbienteIniciar {
                    chave: c.chave(i),
                    som: som.into(),
                    pos: None,
                    ganho: ganho * perto,
                    alcance: 0.0,
                    fade,
                    tom: tom * grave,
                });
            }
        }
        self.chuva = agora;
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn contar(s: &mut Sons) -> (usize, usize) {
        s.comandos().fold((0, 0), |(i, p), c| match c {
            Comando::AmbienteIniciar { pos: None, .. } => (i + 1, p),
            Comando::AmbienteParar { .. } => (i, p + 1),
            _ => (i, p),
        })
    }

    #[test]
    fn comeca_troca_de_modo_entra_na_casa_e_para() {
        let mut s = Sons::novo();
        contar(&mut s);
        let chuva = Chove {
            garoa: false,
            coberto: false,
        };
        s.chover(Some(chuva));
        assert_eq!(contar(&mut s), (4, 0));
        s.chover(Some(chuva));
        assert_eq!(contar(&mut s), (0, 0), "nada mudou");
        s.chover(Some(Chove {
            coberto: true,
            ..chuva
        }));
        assert_eq!(contar(&mut s), (4, 4));
        s.chover(Some(Chove {
            garoa: true,
            coberto: true,
        }));
        assert_eq!(contar(&mut s), (2, 4));
        s.chover(None);
        assert_eq!(contar(&mut s), (0, 2));
    }
}
