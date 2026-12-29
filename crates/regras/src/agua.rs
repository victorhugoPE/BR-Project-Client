//! Dados da cena que valem para o movimento: água (`scene.json` "water") e masmorras, que têm
//! o piso dos objetos em vez do terreno (cliente anterior `terrain.js` `getWaterAtWorld`/`heightAtWorld`).
use crate::geodata::Chao;

/// Um volume de água: altura da superfície e retângulo `[x0, y0, x1, y1]`, em unidades L2.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Agua {
    pub altura: f64,
    pub rect: [f64; 4],
}

#[derive(Debug, Clone, Default)]
pub(crate) struct CenaDoMapa {
    /// Canto do mapa (L2), o mesmo da geodata.
    origem: [f64; 2],
    agua: Vec<Agua>,
    /// Masmorra: altura do piso em L2 (`floorY`); terreno e água não valem.
    piso: Option<f64>,
}

const LADO: f64 = contratos::medidas::LADO_DO_MAPA as f64;
/// Água mais rasa que isto não faz nadar (metros).
pub const FUNDO_DE_NADAR_M: f64 = 0.5;
/// Folga acima da superfície que ainda conta como dentro (L2).
const FOLGA_L2: f64 = 10.0;
/// Camada da geodata a mais que isto do `z` atual é o plano falso da masmorra (L2).
const CAMADA_MASMORRA_L2: f64 = 250.0;

impl Chao {
    /// Água e masmorra de um mapa; substitui o que havia na mesma origem.
    pub fn colocar_cena(&mut self, origem: [f64; 2], agua: Vec<Agua>, piso: Option<f64>) {
        self.tirar_cena(origem);
        self.cenas.push(CenaDoMapa { origem, agua, piso });
    }

    pub fn tirar_cena(&mut self, origem: [f64; 2]) {
        self.cenas.retain(|c| c.origem != origem);
    }

    fn cena_em(&self, x: f64, y: f64) -> Option<&CenaDoMapa> {
        self.cenas.iter().find(|c| {
            (c.origem[0]..c.origem[0] + LADO).contains(&x)
                && (c.origem[1]..c.origem[1] + LADO).contains(&y)
        })
    }

    /// Superfície (L2) da água em que está quem tem os pés em `z`; `None` fora d'água.
    #[must_use]
    pub fn superficie(&self, x: f64, y: f64, z: f64) -> Option<f64> {
        let c = self.cena_em(x, y).filter(|c| c.piso.is_none())?;
        c.agua
            .iter()
            .find(|a| {
                let [x0, y0, x1, y1] = a.rect;
                (x0..=x1).contains(&x) && (y0..=y1).contains(&y) && z <= a.altura + FOLGA_L2
            })
            .map(|a| a.altura)
    }

    /// Em masmorra, o piso para quem está em `z` (vários andares): a camada da geodata perto
    /// de `z`, senão o `floorY`. `None` fora de masmorra.
    #[must_use]
    pub fn piso_de_masmorra(&self, x: f64, y: f64, z: f64) -> Option<f64> {
        let piso = self.cena_em(x, y)?.piso?;
        let camada = self
            .em(x, y)
            .and_then(|g| g.mais_proxima(x, y, z))
            .filter(|h| (h - z).abs() < CAMADA_MASMORRA_L2);
        Some(camada.unwrap_or(piso))
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use crate::geodata::testes::fixo;

    #[test]
    fn superficie_so_dentro_do_retangulo_e_abaixo_da_linha() {
        let mut c = Chao::default();
        let a = Agua {
            altura: -100.0,
            rect: [0.0, 0.0, 500.0, 500.0],
        };
        c.colocar_cena([0.0, 0.0], vec![a], None);
        assert_eq!(c.superficie(10.0, 10.0, -200.0), Some(-100.0));
        assert_eq!(c.superficie(10.0, 10.0, -91.0), Some(-100.0));
        assert_eq!(c.superficie(10.0, 10.0, -89.0), None);
        assert_eq!(c.superficie(600.0, 10.0, -200.0), None);
    }

    #[test]
    fn masmorra_escolhe_o_andar_e_ignora_o_plano_falso() {
        let mut c = Chao::default();
        c.colocar(fixo([0.0, 0.0], 4, |_, _| vec![(-4672, 15), (-10904, 15)]));
        c.colocar_cena([0.0, 0.0], Vec::new(), Some(-10700.0));
        assert_eq!(c.piso_de_masmorra(40.0, 40.0, -10900.0), Some(-10904.0));
        assert_eq!(c.piso_de_masmorra(40.0, 40.0, -4600.0), Some(-4672.0));
        assert_eq!(c.piso_de_masmorra(40.0, 40.0, -8000.0), Some(-10700.0));
        assert_eq!(c.superficie(40.0, 40.0, -20000.0), None);
    }
}
