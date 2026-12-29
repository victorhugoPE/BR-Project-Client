//! Luz que as magias soltam em volta. Escolha nossa: no original o clarão de magia ilumina só o
//! boneco (`FNPawnLight`); aqui ele chega ao chão e às paredes. Posição, cor e força saem das
//! próprias partículas que somam luz; sobe rápido e some suave.
use crate::desenho::texturas::Banco;
use crate::efeito::{Efeito, Lugar};
use crate::emissor::Estilo;
use crate::particulas::Particulas;
use glam::Vec3;
use placa::{Candidata, LuzPontual};

/// Marca as luzes de magia entre as candidatas.
pub use placa::MARCA_DE_MAGIA;
const INTENSIDADE: f32 = 14.0;
const QUEDA: f32 = 1.3;
const ALCANCE_M: (f32, f32) = (4.0, 10.0);
/// Área acesa (m² vezes brilho) que já dá 63% da força.
const AREA_CHEIA: f32 = 0.6;
const SOBE_S: f32 = 0.04;
const SOME_S: f32 = 0.22;
/// Luzes mais perto que isto viram uma só.
const JUNTA_M: f32 = 1.2;
const MAGIA_PESA: f32 = 2.0;

/// O que as partículas vivas de um efeito somam de luz.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct Soma {
    cor: Vec3,
    area: f32,
}

impl Soma {
    /// `cor` da partícula e `textura` em valores de tela; `area` em m².
    pub(crate) fn juntar(&mut self, cor: [f32; 4], textura: [f32; 3], area: f32) {
        let linear = |v: f32| v.max(0.0).powf(2.2);
        let rgb = Vec3::new(
            linear(cor[0] * textura[0]),
            linear(cor[1] * textura[1]),
            linear(cor[2] * textura[2]),
        );
        // A raiz devolve ao brilho o que a média com o fundo preto da textura tirou.
        let area = area * cor[3].clamp(0.0, 1.0);
        self.cor += rgb * area;
        self.area += rgb.max_element().sqrt() * area;
    }

    /// (matiz com o maior canal em 1, força de 0 a 1).
    pub(crate) fn resultado(self) -> Option<(Vec3, f32)> {
        let m = self.cor.max_element();
        (m > 1e-6).then(|| (self.cor / m, 1.0 - (-self.area / AREA_CHEIA).exp()))
    }
}

/// Golpe com tiro de alma (`e_u505` a `e_u510`, um por grau): colado no corpo, a luz pintava a
/// vítima inteira de branco e depois de azul.
fn golpe_com_tiro(nome: &str) -> bool {
    nome.strip_prefix("e_u")
        .and_then(|n| n.get(..3))
        .and_then(|n| n.parse::<u16>().ok())
        .is_some_and(|n| (505..=510).contains(&n))
}

/// Quanto cada efeito pode acender (0: nenhum).
pub(crate) fn fator(nome: &str, lugar: &Lugar) -> f32 {
    // Marca de clique, clarão de soulshot, aura de herói.
    if nome.starts_with("e_u093") || golpe_com_tiro(nome) {
        0.0
    } else if nome.starts_with("e_u028") {
        0.25
    } else if nome == "e_u091_aura" || nome.starts_with("a_u") {
        0.3
    } else {
        match lugar {
            // As mãos com soulshot/spiritshot.
            Lugar::Osso { .. } => 0.2,
            Lugar::Voo(_) => 1.2,
            _ => 1.0,
        }
    }
}

fn somar(s: &Particulas, banco: &Banco, soma: &mut Soma) {
    if !matches!(
        s.def.estilo(),
        Estilo::Translucido | Estilo::Clareia | Estilo::AlfaModulado
    ) {
        return;
    }
    // Sem a textura (ainda não chegou) não há como saber a cor nem o que se vê.
    let Some(textura) = s.def.textura.as_deref().and_then(|n| banco.cor(n)) else {
        return;
    };
    for p in s.p.iter().filter(|p| p.viva) {
        let t = if p.vida > 0.0 {
            (p.idade / p.vida).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let k = s.escala_tamanho(t, p.idade);
        let area = 4.0 * (p.tam.x * k) * (p.tam.x * k);
        soma.juntar(s.cor(p, t), textura, area);
    }
}

#[derive(Debug, Clone, Copy)]
struct Brilho {
    serie: u32,
    pos: Vec3,
    cor: Vec3,
    forca: f32,
    nivel: f32,
    visto: bool,
}

#[derive(Debug, Default)]
pub struct Claroes {
    vivos: Vec<Brilho>,
    saida: Vec<Candidata>,
}

impl Claroes {
    fn ver(&mut self, serie: u32, pos: Vec3, cor: Vec3, forca: f32, dt: f32) {
        let i = match self.vivos.iter().position(|b| b.serie == serie) {
            Some(i) => i,
            None => {
                self.vivos.push(Brilho {
                    serie,
                    pos,
                    cor,
                    forca,
                    nivel: 0.0,
                    visto: false,
                });
                self.vivos.len() - 1
            }
        };
        let b = &mut self.vivos[i];
        let tau = if forca > b.nivel { SOBE_S } else { SOME_S };
        b.nivel += (forca - b.nivel) * (1.0 - (-dt / tau).exp());
        (b.pos, b.cor, b.forca, b.visto) = (pos, cor, forca, true);
    }

    /// Fecha o quadro: quem não foi visto apaga, os vizinhos se juntam e a lista sai.
    fn fechar(&mut self, dt: f32) {
        for b in &mut self.vivos {
            if !b.visto {
                b.nivel *= (-dt / SOME_S).exp();
            }
        }
        self.vivos.retain(|b| b.visto || b.nivel > 0.02);
        self.saida.clear();
        for b in &mut self.vivos {
            b.visto = false;
            if b.nivel <= 0.02 {
                continue;
            }
            let cor = b.cor * (INTENSIDADE * b.nivel);
            let alcance = ALCANCE_M.0 + (ALCANCE_M.1 - ALCANCE_M.0) * b.nivel.min(1.0);
            match self
                .saida
                .iter_mut()
                .find(|c| c.luz.posicao.distance_squared(b.pos) < JUNTA_M * JUNTA_M)
            {
                // Fica a mais forte: somar estouraria nas magias de muitos efeitos.
                Some(c) => {
                    if cor.max_element() > c.luz.cor.max_element() {
                        c.luz.cor = cor;
                        c.luz.alcance = alcance;
                    }
                }
                None => self.saida.push(Candidata {
                    id: MARCA_DE_MAGIA | u64::from(b.serie),
                    luz: LuzPontual {
                        posicao: b.pos,
                        cor,
                        alcance,
                        queda: QUEDA,
                    },
                    peso: MAGIA_PESA,
                }),
            }
        }
    }

    pub(crate) fn atualizar<'a>(
        &mut self,
        efeitos: impl Iterator<Item = &'a Efeito>,
        banco: &Banco,
        dt: f32,
    ) {
        for e in efeitos {
            let f = fator(&e.nome, &e.lugar);
            if f <= 0.0 {
                continue;
            }
            let mut soma = Soma::default();
            for s in &e.emissores {
                somar(s, banco, &mut soma);
            }
            if let Some((cor, forca)) = soma.resultado() {
                self.ver(e.serie, e.pos, cor, forca * f, dt);
            }
        }
        self.fechar(dt);
    }

    pub(crate) fn luzes(&self) -> &[Candidata] {
        &self.saida
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn a_cor_vem_do_efeito() {
        let mut s = Soma::default();
        s.juntar([1.0, 1.0, 1.0, 1.0], [0.9, 0.3, 0.05], 2.0);
        let (cor, forca) = s.resultado().unwrap();
        assert_eq!(cor.x, 1.0);
        assert!(cor.y < 0.2 && cor.z < 0.01, "{cor}");
        assert!(forca > 0.5);
        assert!(Soma::default().resultado().is_none());
    }

    #[test]
    fn marca_de_clique_nao_acende_e_soulshot_e_sutil() {
        assert_eq!(fator("e_u093_a", &Lugar::Fixo), 0.0);
        assert!(fator("e_u028_c", &Lugar::Fixo) <= 0.3);
        assert_eq!(fator("qualquer", &Lugar::Fixo), 1.0);
    }

    #[test]
    fn golpe_com_soulshot_de_qualquer_grau_nao_pinta_a_vitima() {
        for grau in 505..=510 {
            for parte in ["c", "e"] {
                assert_eq!(fator(&format!("e_u{grau}_{parte}"), &Lugar::Fixo), 0.0);
            }
        }
        assert_eq!(fator("e_u504_a", &Lugar::Fixo), 1.0);
        assert_eq!(fator("e_u511_a", &Lugar::Fixo), 1.0);
    }

    #[test]
    fn sobe_rapido_e_some_suave() {
        let dt = 1.0 / 60.0;
        let mut c = Claroes::default();
        let ver = |c: &mut Claroes| {
            c.ver(7, Vec3::X, Vec3::ONE, 1.0, dt);
            c.fechar(dt);
            c.luzes().first().map_or(0.0, |l| l.luz.cor.x)
        };
        ver(&mut c);
        ver(&mut c);
        assert!(ver(&mut c) > 0.6 * INTENSIDADE);
        for _ in 0..30 {
            ver(&mut c);
        }
        let mut antes = INTENSIDADE;
        let mut quadros = 0;
        while !c.vivos.is_empty() {
            c.fechar(dt);
            let v = c.luzes().first().map_or(0.0, |l| l.luz.cor.x);
            assert!(v <= antes && antes - v < 0.1 * INTENSIDADE, "{antes} {v}");
            antes = v;
            quadros += 1;
        }
        assert!(quadros > 20 && quadros < 90, "{quadros}");
    }
}
