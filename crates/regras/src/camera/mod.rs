//! Câmera que segue o personagem (cliente anterior `camera.js`, porte parcial da do Interlude).
//!
//! **Imagem espelhada.** Como no cliente anterior, o quadro final é espelhado na horizontal (quem desenha
//! faz o espelho). `olho`/`alvo` são os da câmera sem espelho; `giro` cresce quando se arrasta
//! para a direita na tela, e um ponto em NDC `x` aparece em `(1 - x) / 2` da largura.
pub mod cinema;
pub mod fazenda;
pub mod tremor;

use crate::cenario::{Cenario, Toque};
use glam::Vec3;
use std::f64::consts::{PI, TAU};

const L2: f64 = 0.01;
const DISTANCIA_BASE: f64 = 250.0 * L2;
pub const ZOOM_MIN: f64 = -200.0 * L2;
pub const ZOOM_MAX: f64 = 2480.0 * L2;
const MARGEM: f64 = 30.0 * L2;
const DISTANCIA_PADRAO: f64 = 230.0 * L2;
const INCLINACAO_ENTRADA: f64 = 5825.0 / 65536.0 * TAU;
pub const INCLINACAO_MAXIMA: f64 = 15000.0 / 65536.0 * TAU;
/// cliente anterior `optionwnd.js`: o padrão da opção "Field of view", vertical. Vale em toda tela.
const CAMPO_DE_VISAO_PADRAO: f64 = 65.0 * PI / 180.0;
const PASSO_RODA: f64 = 12.0 * L2;
const ACOMPANHA: f64 = 0.4;
const UNIDADES_DE_GIRO: f64 = 65536.0 / TAU;
const SUBIDA_PERTO: f64 = 0.8;
pub const PLANO_PERTO: f64 = 10.0 * L2;
/// Mais perto que isto do alvo, a diferença entre os dois já não dá a direção (f32 longe da origem).
const ENCOSTADA_M: f32 = 0.05;
const FOLGA_PLANO: f64 = 0.005;

#[derive(Debug, Clone, Copy, PartialEq)]
struct Lembrada {
    alvo: Vec3,
    giro: f64,
    inclinacao: f64,
    zoom: f64,
    revisao: u64,
    haste: f64,
}

#[derive(Debug, Clone)]
pub struct Seguidora {
    giro: f64,
    pub inclinacao: f64,
    pub zoom: f64,
    meia_altura: Option<f64>,
    altura_modelo: f64,
    pub aspecto: f64,
    /// Campo de visão escolhido na janela de opções, vertical e em radianos.
    campo_de_visao: f64,
    /// O jogador mexeu no giro neste quadro.
    pub girou_na_mao: bool,
    pub acompanha: bool,
    anterior: Option<Vec3>,
    lembrada: Option<Lembrada>,
    olho: Vec3,
    alvo: Vec3,
}

impl Default for Seguidora {
    fn default() -> Self {
        Self {
            giro: 0.0,
            inclinacao: INCLINACAO_ENTRADA,
            zoom: DISTANCIA_PADRAO - DISTANCIA_BASE,
            meia_altura: None,
            altura_modelo: 1.85,
            aspecto: 16.0 / 9.0,
            campo_de_visao: CAMPO_DE_VISAO_PADRAO,
            girou_na_mao: false,
            acompanha: true,
            anterior: None,
            lembrada: None,
            olho: Vec3::new(0.0, 1.0, -2.0),
            alvo: Vec3::ZERO,
        }
    }
}

impl Seguidora {
    pub fn giro(&self) -> f64 {
        self.giro
    }

    /// Giro pedido pelo jogador: o acompanhamento automático não desfaz neste quadro.
    pub fn girar(&mut self, d: f64) {
        self.giro += d;
        self.girou_na_mao = true;
    }

    pub fn inclinar(&mut self, d: f64) {
        self.inclinacao = (self.inclinacao + d).clamp(-INCLINACAO_MAXIMA, INCLINACAO_MAXIMA);
    }

    /// Um clique da roda (`sinal` positivo afasta).
    pub fn roda(&mut self, sinal: f64) {
        let fator = (self.haste_pedida() / (DISTANCIA_PADRAO - MARGEM)).max(1.0);
        self.zoom = (self.zoom + sinal * PASSO_RODA * fator).clamp(ZOOM_MIN, ZOOM_MAX);
    }

    pub fn haste_pedida(&self) -> f64 {
        (DISTANCIA_BASE + self.zoom - MARGEM).max(0.0)
    }

    pub fn vista_padrao(&mut self) {
        self.inclinacao = INCLINACAO_ENTRADA;
        self.zoom = DISTANCIA_PADRAO - DISTANCIA_BASE;
    }

    /// Meia altura do cilindro (unidades L2), do servidor.
    pub fn definir_altura(&mut self, uu: f64) {
        self.meia_altura = (uu.is_finite() && uu > 0.0).then_some(uu * L2);
    }

    /// Altura do foco acima dos pés: centro do cilindro, subindo para o peito no zoom perto.
    pub fn foco_acima(&self) -> f64 {
        let centro = self.meia_altura.unwrap_or(self.altura_modelo / 2.0);
        let padrao = DISTANCIA_PADRAO - MARGEM;
        let minima = DISTANCIA_BASE + ZOOM_MIN - MARGEM;
        let t = ((padrao - self.haste_pedida()) / (padrao - minima)).clamp(0.0, 1.0);
        centro * (1.0 + SUBIDA_PERTO * t * t * (3.0 - 2.0 * t))
    }

    /// Ângulo vertical, em radianos.
    pub fn abertura(&self) -> f64 {
        self.campo_de_visao
    }

    /// Opção "Field of view", em graus (a janela vai de 45 a 85). Valor fora do possível não muda nada.
    pub fn definir_campo_de_visao(&mut self, graus: f64) {
        if (1.0..180.0).contains(&graus) {
            self.campo_de_visao = graus.to_radians();
            self.invalidar();
        }
    }

    pub fn invalidar(&mut self) {
        self.lembrada = None;
    }

    pub fn camera(&self) -> contratos::cena::Camera {
        // Com a haste recolhida o alvo é o próprio olho, e sem direção não se desenha nada.
        let encostada = self.olho.distance_squared(self.alvo) < ENCOSTADA_M * ENCOSTADA_M;
        contratos::cena::Camera {
            olho: self.olho,
            alvo: if encostada {
                self.olho + self.visada()
            } else {
                self.alvo
            },
            abertura: self.abertura() as f32,
        }
    }

    /// Direção para onde a câmera olha.
    pub fn visada(&self) -> Vec3 {
        let (sp, cp) = self.inclinacao.sin_cos();
        let (sg, cg) = self.giro.sin_cos();
        Vec3::new((sg * cp) as f32, -sp as f32, (cg * cp) as f32)
    }

    /// Onde a câmera estava antes do personagem aparecer: o acompanhamento vira a partir daí.
    pub fn vir_de(&mut self, olho: Vec3) {
        self.anterior = Some(olho);
    }

    pub fn atualizar(&mut self, pes: Vec3, cena: &dyn Cenario) {
        let alvo = pes + Vec3::Y * self.foco_acima() as f32;
        let mexeu = self.lembrada.is_none_or(|l| l.alvo != alvo);

        if self.acompanha
            && !self.girou_na_mao
            && mexeu
            && let Some(antes) = self.anterior
        {
            let (tx, tz) = (f64::from(alvo.x - antes.x), f64::from(alvo.z - antes.z));
            if tx * tx + tz * tz > 1e-8 {
                let mut d = tx.atan2(tz) - self.giro;
                d -= (d / TAU).round() * TAU;
                self.giro += (ACOMPANHA * d * UNIDADES_DE_GIRO).trunc() / UNIDADES_DE_GIRO;
            }
        }
        self.girou_na_mao = false;

        let vista = self.visada();
        let revisao = cena.revisao();
        // Parada, a câmera antiga vale sem traçar de novo: não pisca.
        let haste = match self.lembrada {
            Some(l)
                if !mexeu
                    && l.giro == self.giro
                    && l.inclinacao == self.inclinacao
                    && l.zoom == self.zoom
                    && l.revisao == revisao =>
            {
                l.haste
            }
            _ => self.haste_livre(alvo, vista, cena),
        };
        self.lembrada = Some(Lembrada {
            alvo,
            giro: self.giro,
            inclinacao: self.inclinacao,
            zoom: self.zoom,
            revisao,
            haste,
        });
        self.alvo = alvo;
        self.olho = alvo - vista * haste as f32;
        self.anterior = Some(self.olho);
    }

    fn haste_livre(&self, alvo: Vec3, vista: Vec3, cena: &dyn Cenario) -> f64 {
        let mut haste = self.haste_pedida();
        let distancia = haste + MARGEM;
        if let Some(t) = cena.tracar(alvo, -vista, (distancia + MARGEM) as f32) {
            haste = (distancia.min(f64::from(t.distancia)) - MARGEM).max(0.0);
            haste = haste.min(self.limite_do_plano(alvo, vista, &t));
        }
        // Um chão logo abaixo da câmera ainda pode cortar o plano de perto.
        let tan_v = (self.abertura() / 2.0).tan();
        let alcance = PLANO_PERTO * (1.0 + tan_v * tan_v + (tan_v * self.aspecto).powi(2)).sqrt()
            + FOLGA_PLANO;
        let embaixo = cena.tracar(alvo - vista * haste as f32, Vec3::NEG_Y, alcance as f32);
        if let Some(t) = embaixo {
            haste = haste.min(self.limite_do_plano(alvo, vista, &t));
        }
        haste
    }

    /// Maior haste cujo retângulo de perto fica na frente do plano atingido.
    fn limite_do_plano(&self, alvo: Vec3, vista: Vec3, t: &Toque) -> f64 {
        let Some(n) = t.normal else {
            return f64::INFINITY;
        };
        let direita = vista.cross(Vec3::Y).try_normalize().unwrap_or(Vec3::X);
        let cima = direita.cross(vista);
        let tan_v = (self.abertura() / 2.0).tan();
        let perto = PLANO_PERTO;
        let nv = f64::from(n.dot(vista));
        let alcance = perto * nv
            - perto
                * tan_v
                * (f64::from(n.dot(cima)).abs() + self.aspecto * f64::from(n.dot(direita)).abs());
        let h0 = f64::from(n.dot(alvo - t.ponto));
        if nv <= 1e-6 {
            return f64::INFINITY;
        }
        ((h0 + alcance - FOLGA_PLANO) / nv).max(0.0)
    }
}

#[cfg(test)]
mod testes;
