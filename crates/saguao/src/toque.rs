//! Gestos sobre as telas: giro e aproximação, com os números de `cs-common.js` e da vitrine.
use crate::camera::{
    DISTANCIA_MAXIMA_DA_VITRINE, DISTANCIA_MINIMA_DA_VITRINE, DISTANCIA_PADRAO_DA_VITRINE,
};
use contratos::pagina::FasePonteiro;
use glam::Vec2;

pub const GIRO_DO_PALCO: f32 = 0.35;

#[derive(Debug, Default, Clone)]
struct Dedos(Vec<(i32, Vec2)>);

impl Dedos {
    fn por(&mut self, dedo: i32, p: Vec2) {
        match self.0.iter_mut().find(|(d, _)| *d == dedo) {
            Some(v) => v.1 = p,
            None => self.0.push((dedo, p)),
        }
    }
    fn pegar(&self, dedo: i32) -> Option<Vec2> {
        self.0.iter().find(|(d, _)| *d == dedo).map(|v| v.1)
    }
    fn tirar(&mut self, dedo: i32) {
        self.0.retain(|(d, _)| *d != dedo);
    }
    fn abertura(&self) -> Option<f32> {
        match self.0.as_slice() {
            [(_, a), (_, b), ..] => Some(a.distance(*b)),
            _ => None,
        }
    }
}

/// Giro (rad) e aproximação (0 a 1, suavizada) do palco.
#[derive(Debug, Default, Clone)]
pub struct VistaDoPalco {
    giro_do_jogador: f32,
    alvo: f32,
    pub aproximacao: f32,
    dedos: Dedos,
    andado: f32,
    vao: f32,
}

impl VistaDoPalco {
    #[must_use]
    pub fn giro(&self) -> f32 {
        GIRO_DO_PALCO + self.giro_do_jogador
    }

    /// `resetView`: personagem novo.
    pub fn repor(&mut self) {
        (self.giro_do_jogador, self.alvo, self.aproximacao) = (0.0, 0.0, 0.0);
    }

    pub fn toque(&mut self, fase: FasePonteiro, dedo: i32, p: Vec2, altura_da_janela: f32) {
        match fase {
            FasePonteiro::Baixou => {
                self.dedos.por(dedo, p);
                if let (2, Some(v)) = (self.dedos.0.len(), self.dedos.abertura()) {
                    self.vao = v;
                }
                self.andado = 0.0;
            }
            FasePonteiro::Moveu => {
                let Some(antes) = self.dedos.pegar(dedo) else {
                    return;
                };
                self.dedos.por(dedo, p);
                if let Some(vao) = self.dedos.abertura() {
                    if self.vao > 0.0 {
                        let passo = (vao - self.vao) / (altura_da_janela.max(1.0) * 0.45);
                        self.alvo = (self.alvo + passo).clamp(0.0, 1.0);
                    }
                    self.vao = vao;
                    return;
                }
                let dx = p.x - antes.x;
                self.andado += dx.abs();
                if self.andado >= 4.0 {
                    self.giro_do_jogador += dx * 0.01;
                }
            }
            FasePonteiro::Soltou | FasePonteiro::Cancelou => {
                self.dedos.tirar(dedo);
                if self.dedos.0.len() == 1 {
                    self.vao = 0.0;
                }
            }
        }
    }

    pub fn roda(&mut self, delta: f32) {
        self.alvo = (self.alvo - delta * 0.0012).clamp(0.0, 1.0);
    }

    pub fn avancar(&mut self, dt: f32) {
        if (self.alvo - self.aproximacao).abs() > 0.0005 {
            self.aproximacao += (self.alvo - self.aproximacao) * (1.0 - (-10.0 * dt).exp());
        }
    }
}

/// Giro e distância da vitrine.
#[derive(Debug, Clone)]
pub struct VistaDaVitrine {
    pub giro: f32,
    pub distancia: f32,
    dedos: Dedos,
    ultimo_x: f32,
    vao_inicial: f32,
    distancia_inicial: f32,
}

impl Default for VistaDaVitrine {
    fn default() -> Self {
        Self {
            giro: 0.0,
            distancia: DISTANCIA_PADRAO_DA_VITRINE,
            dedos: Dedos::default(),
            ultimo_x: 0.0,
            vao_inicial: 0.0,
            distancia_inicial: DISTANCIA_PADRAO_DA_VITRINE,
        }
    }
}

impl VistaDaVitrine {
    /// `syncFromPlayer`: a bolsa sempre abre de frente; a distância fica.
    pub fn repor(&mut self) {
        self.giro = 0.0;
    }

    fn aproximar(&mut self, d: f32) {
        self.distancia = d.clamp(DISTANCIA_MINIMA_DA_VITRINE, DISTANCIA_MAXIMA_DA_VITRINE);
    }

    pub fn toque(&mut self, fase: FasePonteiro, dedo: i32, p: Vec2) {
        match fase {
            FasePonteiro::Baixou => {
                self.dedos.por(dedo, p);
                match self.dedos.0.len() {
                    1 => self.ultimo_x = p.x,
                    2 => {
                        self.vao_inicial = self.dedos.abertura().unwrap_or(0.0);
                        self.distancia_inicial = self.distancia;
                    }
                    _ => {}
                }
            }
            FasePonteiro::Moveu => {
                if self.dedos.pegar(dedo).is_none() {
                    return;
                }
                self.dedos.por(dedo, p);
                if let Some(vao) = self.dedos.abertura() {
                    self.aproximar(self.distancia_inicial * self.vao_inicial / vao.max(10.0));
                } else {
                    self.giro += (p.x - self.ultimo_x) * 0.013;
                    self.ultimo_x = p.x;
                }
            }
            FasePonteiro::Soltou | FasePonteiro::Cancelou => {
                self.dedos.tirar(dedo);
                if let [(_, resta)] = self.dedos.0.as_slice() {
                    self.ultimo_x = resta.x;
                }
            }
        }
    }

    pub fn roda(&mut self, delta: f32) {
        if delta != 0.0 {
            self.aproximar(self.distancia + delta.signum() * 0.12);
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use FasePonteiro::{Baixou, Moveu, Soltou};

    fn v(x: f32, y: f32) -> Vec2 {
        Vec2::new(x, y)
    }

    #[test]
    fn arrastar_gira_so_depois_do_limiar() {
        let mut p = VistaDoPalco::default();
        p.toque(Baixou, 1, v(0.0, 0.0), 600.0);
        p.toque(Moveu, 1, v(3.0, 0.0), 600.0);
        assert_eq!(p.giro(), GIRO_DO_PALCO);
        p.toque(Moveu, 1, v(13.0, 0.0), 600.0);
        assert!((p.giro() - 0.45).abs() < 1e-5);
        p.repor();
        assert_eq!(p.giro(), GIRO_DO_PALCO);
    }

    #[test]
    fn pinca_e_roda_aproximam_suave() {
        let mut p = VistaDoPalco::default();
        p.toque(Baixou, 1, v(0.0, 0.0), 600.0);
        p.toque(Baixou, 2, v(100.0, 0.0), 600.0);
        p.toque(Moveu, 2, v(235.0, 0.0), 600.0);
        assert_eq!(p.aproximacao, 0.0);
        for _ in 0..200 {
            p.avancar(0.016);
        }
        assert!((p.aproximacao - 0.5).abs() < 0.001);
        p.roda(10_000.0);
        for _ in 0..200 {
            p.avancar(0.016);
        }
        assert!(p.aproximacao < 0.001);
    }

    #[test]
    fn vitrine_gira_e_aproxima() {
        let mut vi = VistaDaVitrine::default();
        vi.toque(Baixou, 1, v(10.0, 0.0));
        vi.toque(Moveu, 1, v(20.0, 0.0));
        assert!((vi.giro - 0.13).abs() < 1e-5);
        vi.roda(-53.0);
        assert!((vi.distancia - 1.13).abs() < 1e-5);
        vi.toque(Baixou, 2, v(120.0, 0.0));
        vi.toque(Moveu, 2, v(220.0, 0.0));
        assert!((vi.distancia - 0.565).abs() < 1e-3);
        vi.toque(Soltou, 1, v(20.0, 0.0));
        vi.repor();
        assert_eq!(vi.giro, 0.0);
    }
}
