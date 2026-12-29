//! As opções de clima da janela do cliente anterior (`atmosphere.js`, `_applyToggles`) e a da grama. Os
//! padrões são os do `ATMO_DEFAULTS`.
use crate::ambiente::chuva::Modo;
use crate::ambiente::neblina::Escolha;
use crate::ambiente::{ceu, neblina};
use crate::mundo::Mundo;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Clima {
    pub nevoa: neblina::Escolha,
    /// `atmoFog`: a cor da neblina do mapa segue a hora.
    pub nevoa_por_hora: bool,
    pub nuvens: Option<f32>,
    pub lampadas: bool,
    /// Só o céu original usa: o dinâmico tem a própria lua.
    pub estrelas_e_lua: bool,
    pub grama: bool,
    pub raios: bool,
    /// `redSky`: o sol fica vermelho.
    pub sol_vermelho: bool,
}

impl Default for Clima {
    fn default() -> Self {
        Self {
            nevoa: Escolha::Auto,
            nevoa_por_hora: true,
            nuvens: None,
            lampadas: true,
            estrelas_e_lua: true,
            grama: true,
            raios: true,
            sol_vermelho: false,
        }
    }
}

impl Mundo {
    /// `atmoRain` com `atmoRainMode`: garoa ou chuva; `None` é tempo seco.
    pub fn chuva(&mut self, modo: Option<&str>) {
        self.chuva.pedir(modo.map(Modo::de));
    }

    /// Céu dos Sete Selos (`ssqSky`): 0 comum, 1 ou 2.
    pub fn tipo_de_ceu(&mut self, tipo: usize) {
        if let Some(a) = &mut self.ambientes {
            a.definir_tipo(tipo);
        }
    }

    /// `redSky`. No cliente anterior a mensagem chama `setSunColor`, que lá não existe; aqui a cor vale.
    pub fn sol_vermelho(&mut self, ligado: bool) {
        self.clima.sol_vermelho = ligado;
    }

    /// Raios de sol entre os galhos.
    pub fn raios_de_sol(&mut self, ligados: bool) {
        self.clima.raios = ligados;
    }

    /// `atmoFogMode`: auto, desligada, limpa, leve, neblina, densa ou original.
    pub fn modo_de_neblina(&mut self, nome: &str) {
        self.clima.nevoa = Escolha::de(nome);
    }

    /// `atmoFog`.
    pub fn neblina_por_hora(&mut self, ligada: bool) {
        self.clima.nevoa_por_hora = ligada;
    }

    /// `atmoClouds`: auto, limpo, poucas, muitas ou nublado.
    pub fn nuvens(&mut self, nome: &str) {
        self.clima.nuvens = ceu::nuvens(nome);
    }

    /// `atmoNightLights`.
    pub fn lampadas_da_noite(&mut self, ligadas: bool) {
        self.clima.lampadas = ligadas;
    }

    /// `atmoStarsMoon` (guardado para o céu original).
    pub fn estrelas_e_lua(&mut self, ligadas: bool) {
        self.clima.estrelas_e_lua = ligadas;
    }

    /// `grassFoliage`.
    pub fn mostrar_grama(&mut self, ligada: bool) {
        self.clima.grama = ligada;
    }
}
