//! O que o jogo escolhe sobre os seres: nomes, limites do aparelho e a magia em curso.

/// Que nomes aparecem (`Option.ini [Game]`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NomesVisiveis {
    pub meu: bool,
    pub npcs: bool,
    pub jogadores: bool,
    /// Nomes de item no chão: no cliente anterior só com Alt apertado.
    pub itens: bool,
}

impl Default for NomesVisiveis {
    fn default() -> Self {
        Self {
            meu: true,
            npcs: true,
            jogadores: true,
            itens: false,
        }
    }
}

/// `[CharacterDisplay] Dist=1000` do original: nomes de seres só até aqui, do personagem.
pub const ALCANCE_DOS_NOMES_M: f32 = 10.0;

/// Magia em curso: o que o servidor diz e o que as tabelas sabem.
#[derive(Debug, Clone, Default)]
pub struct Conjuracao {
    pub skill: u32,
    /// `skillgrp.animation` (`A`..`MS01`), só para jogadores.
    pub animacao: String,
    pub estilo: i32,
    pub hit_time_ms: u32,
    /// `mAtkSpd / 333`.
    pub taxa: f32,
}

/// Regras de cliente anterior para celular: nomes de item mais perto, longe não desenha, texturas menos tempo.
#[derive(Debug, Clone, Copy)]
pub struct Regras {
    /// Nomes de item no chão.
    pub distancia_dos_nomes_m: f32,
    /// `(distância máxima, máximo de seres)`.
    pub limite_de_seres: Option<(f32, usize)>,
    /// Texturas sem uso saem acima disto.
    pub limite_de_texturas: usize,
    /// Segundos que um modelo ou textura sem uso ainda fica.
    pub reter_s: f32,
}

impl Regras {
    pub const DESKTOP: Self = Self {
        distancia_dos_nomes_m: 35.0,
        limite_de_seres: None,
        limite_de_texturas: 384 << 20,
        reter_s: 60.0,
    };
    /// Aparelho fraco (`low`); para os outros, [`Self::celular`].
    pub const CELULAR: Self = Self::celular(70);

    /// Celular que desenha até `maximo_de_seres`: no cliente anterior, 70 (`low`), 80 (`mid`) ou
    /// 100 (`high`), sempre até 90 m (`device-profile.js`).
    #[must_use]
    pub const fn celular(maximo_de_seres: usize) -> Self {
        Self {
            distancia_dos_nomes_m: 20.0,
            limite_de_seres: Some((90.0, maximo_de_seres)),
            limite_de_texturas: 96 << 20,
            reter_s: 15.0,
        }
    }
}
