//! A luz e a neblina do quadro, com os mesmos campos de `criaturas::Luz`.
//! `Mundo::luzes_locais() -> LuzesLocais` é a lista única de luzes: `pontos()` (até 20 [`LuzPontual`]:
//! posição em m, alcance em m, cor linear já com intensidade, queda), ambiente, hemisfério e `masmorra`;
//! vale para o último quadro desenhado, com a fórmula descrita em [`LuzPontual`].
use crate::ambiente::ceu::Ceu;
use crate::ambiente::dia::{self, Luzes};
use crate::ambiente::neblina::Neblina;
use crate::globais::Globais;
use glam::Vec3;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct NevoaAtmosferica {
    /// Densidade na base, queda com a altura, altura da base.
    pub densidade: f32,
    pub queda: f32,
    pub base: f32,
    pub direcao_do_sol: Vec3,
    pub forca_do_sol: f32,
    pub cor_do_sol: Vec3,
    pub opacidade_maxima: f32,
    /// Fim do mundo carregado (início, fim) e distância sem névoa.
    pub borda: (f32, f32),
    pub limpo: f32,
}

/// Cores lineares, já vezes a intensidade.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LuzDaCena {
    pub ambiente: Vec3,
    pub ceu: Vec3,
    pub solo: Vec3,
    pub sol: Vec3,
    /// De onde a luz vem.
    pub direcao_do_sol: Vec3,
    pub cor_da_nevoa: Vec3,
    /// Névoa linear: o mundo não usa (`None`), vale a atmosférica.
    pub nevoa: Option<(f32, f32)>,
    pub atmosfera: Option<NevoaAtmosferica>,
    pub exposicao: f32,
    /// Celular: o cliente anterior mistura a névoa em sRGB, sobre a cor já codificada:
    /// `saida = mix(srgb(cor), mix(srgb(cor_da_nevoa), cor_do_sol, brilho_do_sol), f)`.
    /// No computador a mistura é linear.
    pub nevoa_em_srgb: bool,
}

impl LuzDaCena {
    pub(crate) fn de(l: &Luzes, c: &Ceu, n: &Neblina, nevoa_em_srgb: bool) -> Self {
        Self {
            ambiente: l.ambiente,
            ceu: l.hemisferio_ceu,
            solo: l.hemisferio_chao,
            sol: l.sol,
            direcao_do_sol: l.sol_dir,
            cor_da_nevoa: n.cor,
            nevoa: None,
            atmosfera: Some(NevoaAtmosferica {
                densidade: n.densidade,
                queda: n.queda,
                base: n.base_y,
                direcao_do_sol: c.sol,
                forca_do_sol: n.espalhamento * c.sol_visivel,
                cor_do_sol: c.cores[2],
                opacidade_maxima: n.opacidade_max,
                borda: (n.borda[0], n.borda[1]),
                limpo: n.limpo,
            }),
            exposicao: 1.0,
            nevoa_em_srgb,
        }
    }
}

/// Quantas luzes pontuais o mundo acende de uma vez.
pub const LUZES_PONTUAIS: usize = crate::globais::LUZES;

pub use placa::LuzPontual;

/// Tudo o que ilumina um ser perto do jogador no último quadro: as luzes pontuais e a ambiente
/// (na masmorra, a dela).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct LuzesLocais {
    pub masmorra: bool,
    pub ambiente: Vec3,
    pub hemisferio_ceu: Vec3,
    pub hemisferio_chao: Vec3,
    pontos: [LuzPontual; LUZES_PONTUAIS],
    quantas: usize,
}

impl LuzesLocais {
    /// Na masmorra, a tocha primeiro e os braseiros por distância; fora, as lâmpadas acesas.
    #[must_use]
    pub fn pontos(&self) -> &[LuzPontual] {
        &self.pontos[..self.quantas]
    }

    pub(crate) fn de(g: &Globais, masmorra: bool) -> Self {
        let cor = |v: [f32; 4]| Vec3::new(v[0], v[1], v[2]);
        let mut l = Self {
            masmorra,
            ambiente: cor(g.ambiente),
            hemisferio_ceu: cor(g.hemi_ceu),
            hemisferio_chao: cor(g.hemi_chao),
            ..Self::default()
        };
        // As usadas vêm primeiro; alcance 0 encerra a lista.
        for (p, c) in g.lampada_pos.iter().zip(&g.lampada_cor) {
            if p[3] <= 0.0 {
                break;
            }
            l.pontos[l.quantas] = LuzPontual {
                posicao: cor(*p),
                alcance: p[3],
                cor: cor(*c),
                queda: c[3],
            };
            l.quantas += 1;
        }
        l
    }

    /// Troca as luzes a partir da vaga `de`, sem mudar quantas são.
    pub(crate) fn trocar(&mut self, de: usize, luzes: &[LuzPontual]) {
        let vagas = self.pontos[..self.quantas].iter_mut().skip(de);
        for (vaga, l) in vagas.zip(luzes) {
            *vaga = *l;
        }
    }
}

impl Default for LuzDaCena {
    /// Meio-dia sem névoa, antes do primeiro quadro.
    fn default() -> Self {
        let l = dia::luzes(None, None, 12.0, 0.0);
        Self {
            ambiente: l.ambiente,
            ceu: l.hemisferio_ceu,
            solo: l.hemisferio_chao,
            sol: l.sol,
            direcao_do_sol: l.sol_dir,
            cor_da_nevoa: Vec3::splat(0.216),
            nevoa: None,
            atmosfera: None,
            exposicao: 1.0,
            nevoa_em_srgb: true,
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn a_lista_para_na_primeira_apagada() {
        let mut g = Globais::default();
        g.nev[3] = 1.0;
        g.lampada_pos[0] = [1.0, 2.0, 3.0, 60.0];
        g.lampada_cor[0] = [3.2, 1.0, 0.5, 1.3];
        g.lampada_pos[2] = [0.0, 0.0, 0.0, 40.0];
        let l = LuzesLocais::de(&g, true);
        assert!(l.masmorra);
        assert_eq!(l.pontos().len(), 1);
        assert_eq!((l.pontos()[0].alcance, l.pontos()[0].queda), (60.0, 1.3));
    }
}
