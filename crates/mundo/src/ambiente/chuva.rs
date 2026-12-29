//! O tempo ruim, que o original não tem (o cliente anterior trouxe a chuva como extra). São dois modos, cada um
//! com a sua cara, e nenhuma tempestade (dono, 26/12): a **garoa**, fina, lenta, de ar embaçado e
//! chão só úmido; e a **chuva**, de céu fechado, poças, respingos e anéis na água.

/// Segundos para os pingos mudarem de um modo para o outro.
const PASSAGEM: f32 = 3.0;
/// O chão molha depressa e seca devagar; a poça demora mais nos dois sentidos.
const MOLHA_S: f32 = 10.0;
const SECA_S: f32 = 90.0;
const EMPOCA_S: f32 = 30.0;
const ESCORRE_S: f32 = 150.0;
/// A sombra do sol some e a do céu fechado, que vem de cima, toma o lugar dela.
const TROCA_DA_SOMBRA_S: f32 = 5.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Modo {
    Garoa,
    Chuva,
}

/// O que se vê e se ouve de cada modo.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Forma {
    /// Parte dos pingos; velocidade e vento (m/s); comprimento e largura (m).
    pub pingos: f32,
    pub velocidade: f32,
    pub comprimento: f32,
    pub largura: f32,
    pub opacidade: f32,
    pub vento: f32,
    /// Quanto a gota fina balança no ar (m).
    pub balanco: f32,
    /// Lado e altura da caixa de pingos em volta da câmera (m).
    pub caixa: [f32; 2],
    pub ceu_fechado: f32,
    /// Ar embaçado.
    pub umidade: f32,
    /// Onde o chão chega: quanto molha, quanto empoça e quantos anéis os pingos abrem.
    pub molhado: f32,
    pub pocas: f32,
    pub aneis: f32,
}

const GAROA: Forma = Forma {
    pingos: 0.85,
    velocidade: 2.3,
    comprimento: 0.05,
    largura: 0.003,
    opacidade: 0.30,
    vento: 0.45,
    balanco: 0.10,
    caixa: [15.0, 8.0],
    ceu_fechado: 0.60,
    umidade: 1.6,
    molhado: 0.72,
    pocas: 0.0,
    aneis: 0.18,
};

const CHUVA: Forma = Forma {
    pingos: 1.0,
    velocidade: 11.5,
    comprimento: 0.40,
    largura: 0.0030,
    opacidade: 0.46,
    vento: 1.1,
    balanco: 0.0,
    caixa: [22.0, 13.0],
    ceu_fechado: 0.80,
    umidade: 0.45,
    molhado: 1.0,
    pocas: 1.0,
    aneis: 0.62,
};

impl Modo {
    /// O nome de `atmoRainMode`; as intensidades do cliente anterior que não são garoa viram a chuva.
    #[must_use]
    pub fn de(nome: &str) -> Self {
        if nome == "garoa" {
            Self::Garoa
        } else {
            Self::Chuva
        }
    }

    #[must_use]
    pub const fn forma(self) -> Forma {
        match self {
            Self::Garoa => GAROA,
            Self::Chuva => CHUVA,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Chuva {
    ligada: Option<Modo>,
    /// O que cai agora (a caminho do modo pedido).
    pub atual: Forma,
    /// 0 seco a 1 encharcado; as poças, de 0 a 1.
    pub molhado: f32,
    pub pocas: f32,
    /// 0 sombra do sol, 1 sombra do céu fechado.
    pub coberta: f32,
    /// O desenho molhado ainda não está pronto (`tempo.rs`): já chove, mas o chão espera.
    pub segura_o_chao: bool,
}

impl Default for Chuva {
    fn default() -> Self {
        Self {
            ligada: None,
            atual: Forma {
                pingos: 0.0,
                umidade: 0.0,
                aneis: 0.0,
                ..CHUVA
            },
            molhado: 0.0,
            pocas: 0.0,
            coberta: 0.0,
            segura_o_chao: false,
        }
    }
}

fn rumo(de: f32, para: f32, sobe_s: f32, desce_s: f32, dt: f32) -> f32 {
    let passo = dt / if para > de { sobe_s } else { desce_s };
    de + (para - de).clamp(-passo, passo)
}

impl Chuva {
    pub fn pedir(&mut self, modo: Option<Modo>) {
        self.ligada = modo;
    }

    /// Quanto o céu deve fechar (0 sem chuva).
    #[must_use]
    pub fn ceu_fechado(&self) -> f32 {
        self.ligada.map_or(0.0, |m| m.forma().ceu_fechado)
    }

    /// Quem entra no jogo já encontra o chão como a chuva o deixou.
    pub fn chegar(&mut self) {
        self.segura_o_chao = false;
        self.avancar(f32::INFINITY);
    }

    /// Vento dos pingos, (x, z) em m/s: gira e sopra em rajadas lentas.
    #[must_use]
    pub fn vento(&self, tempo: f32) -> [f32; 2] {
        let angulo = 0.6 + 0.5 * (tempo * 0.05).sin();
        let rajada = self.atual.vento * (0.8 + 0.35 * (tempo * 0.31).sin() * (tempo * 0.13).sin());
        [angulo.cos() * rajada, angulo.sin() * rajada]
    }

    pub fn avancar(&mut self, dt: f32) {
        let k = (dt / PASSAGEM * 3.0).min(1.0);
        let alvo = self.ligada.map(Modo::forma);
        let a = &mut self.atual;
        let ir = |v: &mut f32, para: f32| *v += (para - *v) * k;
        if let Some(f) = alvo {
            // Sem pingo no ar, a forma nova entra de uma vez: a garoa não nasce do risco da chuva.
            if a.pingos == 0.0 {
                *a = Forma {
                    pingos: 0.0,
                    umidade: a.umidade,
                    aneis: a.aneis,
                    ..f
                };
            }
            ir(&mut a.velocidade, f.velocidade);
            ir(&mut a.comprimento, f.comprimento);
            ir(&mut a.largura, f.largura);
            ir(&mut a.opacidade, f.opacidade);
            ir(&mut a.vento, f.vento);
            ir(&mut a.balanco, f.balanco);
            ir(&mut a.caixa[0], f.caixa[0]);
            ir(&mut a.caixa[1], f.caixa[1]);
        }
        ir(&mut a.pingos, alvo.map_or(0.0, |f| f.pingos));
        ir(&mut a.umidade, alvo.map_or(0.0, |f| f.umidade));
        ir(&mut a.aneis, alvo.map_or(0.0, |f| f.aneis));
        if alvo.is_none() && a.pingos < 0.01 {
            a.pingos = 0.0;
        }
        let f = alvo.filter(|_| !self.segura_o_chao).unwrap_or_default();
        self.molhado = rumo(self.molhado, f.molhado, MOLHA_S, SECA_S, dt);
        self.pocas = rumo(self.pocas, f.pocas, EMPOCA_S, ESCORRE_S, dt);
        let coberta = f32::from(u8::from(alvo.is_some()));
        self.coberta = rumo(
            self.coberta,
            coberta,
            TROCA_DA_SOMBRA_S,
            TROCA_DA_SOMBRA_S,
            dt,
        );
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn passar(c: &mut Chuva, segundos: u32) {
        for _ in 0..segundos * 10 {
            c.avancar(0.1);
        }
    }

    #[test]
    fn vem_desligada_molha_depressa_e_seca_devagar() {
        let mut c = Chuva::default();
        passar(&mut c, 5);
        assert_eq!(
            (c.atual.pingos, c.ceu_fechado(), c.molhado),
            (0.0, 0.0, 0.0)
        );
        c.pedir(Some(Modo::Chuva));
        passar(&mut c, 12);
        assert!((c.molhado - 1.0).abs() < 1e-3 && c.pocas > 0.3 && c.pocas < 0.5);
        passar(&mut c, 30);
        assert!((c.pocas - 1.0).abs() < 1e-3 && (c.atual.pingos - 1.0).abs() < 1e-3);
        c.pedir(None);
        passar(&mut c, 40);
        assert_eq!(c.atual.pingos, 0.0);
        assert!(
            c.molhado > 0.4 && c.pocas > 0.6,
            "parou de chover, o chão continua molhado"
        );
        passar(&mut c, 160);
        assert_eq!((c.molhado, c.pocas), (0.0, 0.0));
    }

    #[test]
    fn a_garoa_nao_e_chuva_fraca() {
        let (g, c) = (Modo::Garoa.forma(), Modo::Chuva.forma());
        assert!(g.pocas == 0.0 && g.umidade > c.umidade && g.balanco > 0.0 && c.balanco == 0.0);
        assert!(g.velocidade * 4.0 < c.velocidade && g.comprimento * 5.0 < c.comprimento);
        let nomes = ["garoa", "leve", "moderada", "forte", "tempestade"].map(Modo::de);
        assert_eq!(nomes[0], Modo::Garoa);
        assert!(nomes[1..].iter().all(|m| *m == Modo::Chuva));
    }

    #[test]
    fn o_primeiro_quadro_ja_chega_pronto() {
        let mut c = Chuva::default();
        c.pedir(Some(Modo::Chuva));
        c.chegar();
        assert_eq!((c.molhado, c.pocas, c.coberta), (1.0, 1.0, 1.0));
        assert_eq!(c.atual, CHUVA);
    }

    #[test]
    fn o_chao_espera_o_desenho_molhado_mas_a_chuva_cai() {
        let mut c = Chuva {
            segura_o_chao: true,
            ..Chuva::default()
        };
        c.pedir(Some(Modo::Chuva));
        passar(&mut c, 8);
        assert!(c.atual.pingos > 0.9);
        assert_eq!((c.molhado, c.pocas), (0.0, 0.0));
        c.segura_o_chao = false;
        passar(&mut c, 40);
        assert_eq!((c.molhado, c.pocas), (1.0, 1.0));
    }
}
