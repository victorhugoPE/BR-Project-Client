//! O par de mapas guardados de uma cascata: enquanto o sol anda, a sombra passa aos poucos do
//! mapa antigo para o novo, no tempo em que ele leva para pedir o seguinte.
use super::{Cascata, Feito, desvio, velho};
use glam::Vec3;

/// Mapas guardados por cascata com a passagem ligada.
pub(crate) const VAGAS: usize = 2;
/// Sol que andou mais degraus que isto (hora acertada, lua, chuva) troca de uma vez.
const SALTO_EM_DEGRAUS: f32 = 3.0;
/// Fração do degrau que a passagem dura, no mínimo, quando o mapa novo demorou a sair.
const PASSAGEM_MINIMA: f32 = 0.5;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Como {
    /// Passa a ser o único em uso.
    Troca,
    /// O mesmo sol noutro lugar: a imagem não muda.
    NoLugar,
    /// Um degrau do sol: entra aos poucos.
    Passo,
}

/// Um mapa guardado a refazer.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Obra {
    pub vaga: usize,
    pub feito: Feito,
    como: Como,
}

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Par {
    pub feito: [Option<Feito>; VAGAS],
    /// A vaga do mapa mais novo.
    pub novo: usize,
    /// Quanto o sol já tinha andado além do novo quando ele entrou; `None`: só o novo vale.
    entrada: Option<f32>,
}

impl Par {
    pub(crate) fn outra(&self) -> usize {
        1 - self.novo
    }

    /// Quanto o mapa novo já vale, de 0 a 1.
    pub(crate) fn mistura(&self, sol: Vec3, c: &Cascata) -> f32 {
        match (self.entrada, self.feito[self.novo]) {
            (Some(entrada), Some(f)) => {
                let falta = (c.giro - entrada).max(c.giro * PASSAGEM_MINIMA);
                let andou = (desvio(f.direcao, sol) - entrada) / falta;
                let [de, ate] = c.passa;
                ((andou - de) / (ate - de)).clamp(0.0, 1.0)
            }
            _ => 1.0,
        }
    }

    /// O primeiro mapa, sem passagem.
    pub(crate) fn primeiro(agora: &Feito) -> Obra {
        Obra {
            vaga: 0,
            feito: *agora,
            como: Como::Troca,
        }
    }

    /// Sem passagem: um mapa só, trocado de uma vez.
    pub(crate) fn um_so(&self, agora: &Feito, c: &Cascata, lado: u32) -> Option<Obra> {
        let f = self.feito[self.novo].filter(|f| velho(f, agora, c))?;
        Some(Obra {
            vaga: self.novo,
            feito: f.seguinte(agora, c, lado),
            como: Como::Troca,
        })
    }

    /// Com passagem, o que não espera: o jogador andou, chegou objeto ou o sol pulou.
    pub(crate) fn urgente(&self, agora: &Feito, c: &Cascata, lado: u32) -> Option<Obra> {
        let novo = self.feito[self.novo]?;
        let longe = novo.foco.distance(agora.foco) > c.lado_m * 0.5;
        if longe || desvio(novo.direcao, agora.direcao) > c.giro * SALTO_EM_DEGRAUS {
            return Some(Obra {
                vaga: self.outra(),
                feito: novo.seguinte(agora, c, lado),
                como: Como::Troca,
            });
        }
        let passando = self.mistura(agora.direcao, c) < 1.0;
        [self.novo, self.outra()]
            .into_iter()
            .filter(|&v| v == self.novo || passando)
            .find_map(|vaga| {
                let f = self.feito[vaga]?;
                let aqui = Feito {
                    direcao: f.direcao,
                    ..*agora
                };
                velho(&f, &aqui, c).then(|| Obra {
                    vaga,
                    feito: f.seguinte(&aqui, c, lado),
                    como: Como::NoLugar,
                })
            })
    }

    /// Com passagem: o sol passou do mapa novo, que já vale sozinho.
    pub(crate) fn passo(&self, agora: &Feito, c: &Cascata, lado: u32) -> Option<Obra> {
        let novo = self.feito[self.novo]?;
        let pronto =
            self.mistura(agora.direcao, c) >= 1.0 && desvio(novo.direcao, agora.direcao) > c.giro;
        pronto.then(|| Obra {
            vaga: self.outra(),
            feito: novo.seguinte(agora, c, lado),
            como: Como::Passo,
        })
    }

    pub(crate) fn terminar(&mut self, o: &Obra, sol: Vec3) {
        self.feito[o.vaga] = Some(o.feito);
        match o.como {
            Como::NoLugar => {}
            Como::Troca => {
                self.novo = o.vaga;
                self.entrada = None;
            }
            Como::Passo => {
                self.novo = o.vaga;
                self.entrada = Some(desvio(o.feito.direcao, sol));
            }
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    const LADO: u32 = 2048;
    const C: Cascata = Cascata {
        lado_m: 14.0,
        folga_m: 1.5,
        giro: 0.000_35,
        passa: [0.5, 1.0],
    };

    /// O sol depois de `quadros` a 60 por segundo.
    fn agora(quadros: f32, foco: Vec3) -> Feito {
        let a = 0.8 + quadros * C.giro / 53.0;
        Feito {
            foco,
            direcao: Vec3::new(a.cos(), a.sin(), 0.0),
            revisao: 0,
            ancora: foco,
        }
    }

    fn comecar() -> Par {
        let mut p = Par::default();
        let f = agora(0.0, Vec3::ZERO);
        p.terminar(&Par::primeiro(&f), f.direcao);
        p
    }

    /// O ângulo do sol que a imagem mostra: a mistura dos dois mapas.
    fn sol_visto(p: &Par, a: &Feito) -> f32 {
        let angulo = |v: usize| p.feito[v].map_or(0.0, |f| f.direcao.y.atan2(f.direcao.x));
        let t = p.mistura(a.direcao, &C);
        angulo(p.outra()) * (1.0 - t) + angulo(p.novo) * t
    }

    /// Um quadro; a obra leva quatro.
    fn quadro(p: &mut Par, obra: &mut Option<(u32, Obra)>, a: &Feito) {
        if obra.is_none() {
            *obra = p
                .urgente(a, &C, LADO)
                .or_else(|| p.passo(a, &C, LADO))
                .map(|o| (0, o));
        }
        if let Some((n, o)) = obra {
            *n += 1;
            if *n == 4 {
                p.terminar(o, a.direcao);
                *obra = None;
            }
        }
    }

    #[test]
    fn a_sombra_segue_o_sol_sem_pulo_parado_ou_andando() {
        for passo_m in [0.0, 0.03] {
            let (mut p, mut obra) = (comecar(), None);
            let mut antes = None;
            for i in 0..1000 {
                let a = agora(i as f32, Vec3::X * (i as f32 * passo_m));
                quadro(&mut p, &mut obra, &a);
                let visto = sol_visto(&p, &a);
                if let Some(v) = antes.filter(|_| i > 60) {
                    // Hoje o mapa inteiro vai de um degrau ao outro num quadro.
                    let d = f32::abs(visto - v);
                    assert!(d < C.giro / 10.0, "{passo_m} {i}: {}", d / C.giro);
                }
                antes = Some(visto);
            }
            let atraso = 0.8 + 999.0 * C.giro / 53.0 - antes.unwrap();
            assert!(atraso > 0.0 && atraso < 3.0 * C.giro, "{atraso}");
        }
    }

    #[test]
    fn andar_refaz_os_dois_mapas_sem_mudar_o_sol_deles() {
        let (mut p, mut obra) = (comecar(), None);
        for i in 0..80 {
            quadro(&mut p, &mut obra, &agora(i as f32, Vec3::ZERO));
        }
        let a = agora(80.0, Vec3::X * 2.0);
        assert!(p.mistura(a.direcao, &C) < 1.0);
        let antes = p.feito.map(|f| f.unwrap().direcao);
        for _ in 0..8 {
            quadro(&mut p, &mut obra, &a);
        }
        assert_eq!(p.feito.map(|f| f.unwrap().direcao), antes);
        assert!(p.feito.iter().all(|f| f.unwrap().foco == a.foco));
    }

    #[test]
    fn do_sol_para_a_lua_e_longe_trocam_sem_fantasma() {
        let lua = Feito {
            direcao: Vec3::new(-0.6, 0.8, 0.0),
            ..agora(0.0, Vec3::ZERO)
        };
        for a in [lua, agora(5.0, Vec3::X * 300.0)] {
            let mut p = comecar();
            let o = p.urgente(&a, &C, LADO).unwrap();
            assert_ne!(o.vaga, p.novo, "o que está na tela fica até o novo sair");
            p.terminar(&o, a.direcao);
            assert_eq!(p.mistura(a.direcao, &C), 1.0);
            assert_eq!(p.feito[p.novo].unwrap().direcao, a.direcao);
        }
    }

    #[test]
    fn objeto_novo_refaz_o_mapa() {
        let p = comecar();
        let mut a = agora(1.0, Vec3::ZERO);
        assert!(p.urgente(&a, &C, LADO).is_none());
        a.revisao = 1;
        assert_eq!(p.urgente(&a, &C, LADO).unwrap().feito.revisao, 1);
    }
}
