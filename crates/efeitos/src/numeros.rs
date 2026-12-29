//! Números de dano: a máquina de `combat-sysmsg-floats.js` e o movimento de `combat.js` +
//! `14-combat.css` (cores e movimento da Silent Dark).
use crate::aleatorio::Sorteio;
use glam::Vec3;

const DURACAO: f64 = 1.1;
const MAXIMO: usize = 29;
const ESPALHA_MIN: f32 = -50.0;
const ESPALHA: u32 = 90;
const GANHO_BASE: f32 = 72.0;
const GANHO_LINHA: f32 = 24.0;
const GANHO_LINHAS: usize = 8;
const GANHO_JUNTOS: f64 = 0.4;
const CRITICO_VALE: f64 = 1.0;
const FOLGA_DEVIDA: f64 = 0.5;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TipoDeNumero {
    Golpe,
    Critico,
    CriticoMagico,
    Recebido,
    RecebidoCritico,
    Errou,
    Resistiu,
    Bloqueou,
    Exp,
    Sp,
}

impl TipoDeNumero {
    #[must_use]
    pub fn cor(self) -> [u8; 3] {
        match self {
            Self::Golpe => [0xf2, 0xf2, 0xf2],
            Self::Critico | Self::CriticoMagico => [0xff, 0xe8, 0x00],
            Self::Exp => [0xcf, 0xb8, 0xf6],
            Self::Sp => [0xa1, 0xde, 0xd9],
            _ => [0xff, 0x50, 0x50],
        }
    }

    /// Tamanho da fonte em pixels CSS.
    #[must_use]
    pub fn tamanho(self) -> f32 {
        match self {
            Self::Critico | Self::CriticoMagico | Self::RecebidoCritico => 24.0,
            _ => 18.67,
        }
    }

    #[must_use]
    pub fn critico(self) -> bool {
        matches!(
            self,
            Self::Critico | Self::CriticoMagico | Self::RecebidoCritico
        )
    }

    fn cai(self) -> bool {
        matches!(self, Self::Recebido | Self::RecebidoCritico)
    }

    fn ganho(self) -> bool {
        matches!(self, Self::Exp | Self::Sp)
    }

    fn texto(self, valor: i64) -> String {
        match self {
            Self::Errou => "Miss".into(),
            Self::Resistiu => "Resist".into(),
            Self::Bloqueou => "Block".into(),
            Self::Exp => format!("+{valor} EXP"),
            Self::Sp => format!("+{valor} SP"),
            _ => valor.to_string(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct Numero {
    pub tipo: TipoDeNumero,
    pub texto: String,
    /// Cabeça do ser, em metros.
    pub mundo: Vec3,
    pub desvio: [f32; 2],
    pub nasceu: f64,
}

impl Numero {
    /// Deslocamento vertical em pixels CSS e opacidade, numa tela de `altura` pixels CSS.
    /// `None` quando já sumiu.
    #[must_use]
    pub fn movimento(&self, agora: f64, altura: f32) -> Option<(f32, f32)> {
        let t = ((agora - self.nasceu) / DURACAO) as f32;
        if !(0.0..1.0).contains(&t) {
            return None;
        }
        let fim = if self.tipo.cai() {
            (0.14 * altura).min(110.0)
        } else {
            -(0.25 * altura).min(192.0)
        };
        Some((fim * t, 1.0 - t))
    }
}

#[derive(Debug)]
pub struct Numeros {
    pub vivos: Vec<Numero>,
    critico: Option<(TipoDeNumero, f64)>,
    devidos_dei: Vec<f64>,
    devidos_recebi: Vec<f64>,
    sorteio: Sorteio,
    /// Opção "números de dano" desligada.
    pub desligados: bool,
}

impl Default for Numeros {
    fn default() -> Self {
        Self {
            vivos: Vec::with_capacity(MAXIMO),
            critico: None,
            devidos_dei: Vec::new(),
            devidos_recebi: Vec::new(),
            sorteio: Sorteio::novo(7),
            desligados: false,
        }
    }
}

fn consumir(devidos: &mut Vec<f64>, agora: f64) -> bool {
    devidos.retain(|&d| d > agora);
    // A mensagem é do golpe cujo contato está mais perto, não do anunciado primeiro.
    let primeiro = devidos.iter().enumerate().min_by(|a, b| a.1.total_cmp(b.1));
    let Some((i, _)) = primeiro else {
        return false;
    };
    devidos.remove(i);
    true
}

impl Numeros {
    pub fn mostrar(&mut self, tipo: TipoDeNumero, valor: i64, mundo: Vec3, agora: f64) {
        if self.desligados {
            return;
        }
        self.vivos.retain(|n| agora - n.nasceu < DURACAO);
        if self.vivos.len() >= MAXIMO {
            return;
        }
        let desvio = if tipo.ganho() {
            let linha = self
                .vivos
                .iter()
                .filter(|n| n.tipo.ganho() && agora - n.nasceu < GANHO_JUNTOS)
                .count();
            [
                0.0,
                -GANHO_BASE - GANHO_LINHA * (linha % GANHO_LINHAS) as f32,
            ]
        } else {
            let mut s = || ESPALHA_MIN + self.sorteio.inteiro(ESPALHA) as f32;
            [s(), s()]
        };
        self.vivos.push(Numero {
            tipo,
            texto: tipo.texto(valor),
            mundo,
            desvio,
            nasceu: agora,
        });
    }

    /// O `attack` já desenha o número do golpe: a mensagem de sistema que ele deve é engolida.
    pub fn ataque(
        &mut self,
        sou_eu_que_bato: bool,
        sou_o_alvo: bool,
        errou: bool,
        atraso: f64,
        agora: f64,
    ) {
        if errou {
            return;
        }
        let ate = agora + atraso.max(0.0) + FOLGA_DEVIDA;
        for (vale, lista) in [
            (sou_eu_que_bato, &mut self.devidos_dei),
            (sou_o_alvo, &mut self.devidos_recebi),
        ] {
            if vale {
                lista.retain(|&d| d > agora);
                lista.push(ate);
            }
        }
    }

    /// O golpe que acertaria em `contato` não vai mais acontecer: a mensagem dele deixa de ser
    /// devida. Falso se ela já chegou, ou seja, o dano aconteceu.
    pub(crate) fn desfazer_ataque(
        &mut self,
        sou_eu_que_bato: bool,
        sou_o_alvo: bool,
        contato: f64,
    ) -> bool {
        let ate = contato + FOLGA_DEVIDA;
        let mut desfeito = true;
        for (vale, lista) in [
            (sou_eu_que_bato, &mut self.devidos_dei),
            (sou_o_alvo, &mut self.devidos_recebi),
        ] {
            if vale {
                match lista.iter().position(|&d| (d - ate).abs() < 1e-6) {
                    Some(i) => {
                        lista.remove(i);
                    }
                    None => desfeito = false,
                }
            }
        }
        desfeito
    }

    /// O que uma `SystemMessage` desenha: (tipo, valor). Os ganhos vêm com SP antes de EXP.
    pub fn sistema(
        &mut self,
        id: i32,
        numeros: &[Option<f64>],
        agora: f64,
    ) -> Vec<(TipoDeNumero, i64)> {
        use TipoDeNumero as T;
        let numero = |i: usize| {
            numeros
                .get(i)
                .copied()
                .flatten()
                .filter(|n| *n >= 0.0)
                .map(|n| n as i64)
        };
        let ganhos = |l: &[(usize, T)]| -> Vec<(T, i64)> {
            l.iter()
                .filter_map(|&(i, t)| numero(i).filter(|&v| v > 0).map(|v| (t, v)))
                .collect()
        };
        match id {
            139 | 158 => vec![(T::Resistiu, 0)],
            1996 => vec![(T::Bloqueou, 0)],
            44 | 1280 => {
                let t = if id == 44 {
                    T::Critico
                } else {
                    T::CriticoMagico
                };
                self.critico = Some((t, agora + CRITICO_VALE));
                vec![]
            }
            35 => {
                let tipo = self
                    .critico
                    .take()
                    .filter(|(_, ate)| *ate > agora)
                    .map_or(T::Golpe, |(t, _)| t);
                let devido = consumir(&mut self.devidos_dei, agora);
                numero(0)
                    .filter(|_| !devido)
                    .map_or_else(Vec::new, |v| vec![(tipo, v)])
            }
            36 => {
                let devido = consumir(&mut self.devidos_recebi, agora);
                numero(1)
                    .filter(|_| !devido)
                    .map_or_else(Vec::new, |v| vec![(T::Recebido, v)])
            }
            95 => ganhos(&[(1, T::Sp), (0, T::Exp)]),
            45 => ganhos(&[(0, T::Exp)]),
            331 => ganhos(&[(0, T::Sp)]),
            _ => vec![],
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use TipoDeNumero as T;

    /// Os casos de `combat-sysmsg-floats.js`.
    #[test]
    fn critico_vale_so_para_o_dano_seguinte() {
        let mut n = Numeros::default();
        assert!(n.sistema(44, &[], 0.0).is_empty());
        assert_eq!(n.sistema(35, &[Some(120.0)], 0.1), [(T::Critico, 120)]);
        assert_eq!(n.sistema(35, &[Some(50.0)], 0.2), [(T::Golpe, 50)]);
    }

    #[test]
    fn golpe_ja_desenhado_engole_a_mensagem() {
        let mut n = Numeros::default();
        n.ataque(true, false, false, 0.3, 0.0);
        assert!(n.sistema(35, &[Some(10.0)], 0.5).is_empty());
        assert_eq!(n.sistema(35, &[Some(10.0)], 0.6), [(T::Golpe, 10)]);
        assert_eq!(n.sistema(36, &[None, Some(7.0)], 0.6), [(T::Recebido, 7)]);
    }

    #[test]
    fn ganhos_e_palavras() {
        let mut n = Numeros::default();
        assert_eq!(
            n.sistema(95, &[Some(100.0), Some(5.0)], 0.0),
            [(T::Sp, 5), (T::Exp, 100)]
        );
        assert_eq!(n.sistema(158, &[], 0.0), [(T::Resistiu, 0)]);
    }

    #[test]
    fn sobe_o_que_dou_e_cai_o_que_levo() {
        let mut n = Numeros::default();
        n.mostrar(T::Golpe, 1, Vec3::ZERO, 0.0);
        n.mostrar(T::Recebido, 1, Vec3::ZERO, 0.0);
        let sobe = n.vivos[0].movimento(0.55, 412.0).unwrap_or_default();
        let cai = n.vivos[1].movimento(0.55, 412.0).unwrap_or_default();
        assert!(sobe.0 < 0.0 && cai.0 > 0.0 && (sobe.1 - 0.5).abs() < 1e-4);
        assert!(n.vivos[0].movimento(1.2, 412.0).is_none());
    }
}

#[cfg(test)]
mod testes_da_opcao {
    use super::*;

    /// cliente anterior `combat.js` `enabledFloats`: a opção desligada não deixa número nenhum.
    #[test]
    fn opcao_desligada_nao_mostra_numero() {
        let mut n = Numeros {
            desligados: true,
            ..Numeros::default()
        };
        n.mostrar(TipoDeNumero::Golpe, 30, Vec3::ZERO, 1.0);
        assert!(n.vivos.is_empty());
        n.desligados = false;
        n.mostrar(TipoDeNumero::Golpe, 30, Vec3::ZERO, 1.0);
        assert_eq!(n.vivos.len(), 1);
    }
}
