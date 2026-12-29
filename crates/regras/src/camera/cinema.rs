//! Tomada de câmera do servidor (`specialCamera`, cliente anterior `app/world-fx.js`). Metros e segundos.
use contratos::cena::Camera;
use glam::DVec3;
use rede::mensagem::Cinema;
use std::f64::consts::{FRAC_PI_2, TAU};

/// A câmera volta sozinha: os chefes não mandam `NormalCamera`.
const FOLGA_S: f64 = 1.5;
const TOMADA_MAXIMA_S: f64 = 60.0;
pub const SEQUENCIA_MAXIMA_S: f64 = 120.0;
const INCLINA_LIMITE: f64 = 85.0 * std::f64::consts::PI / 180.0;
const DISTANCIA_MINIMA_L2: i32 = 30;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pose {
    pub alvo: DVec3,
    pub giro: f64,
    /// Positiva olha de cima.
    pub inclinacao: f64,
    pub distancia: f64,
}

impl Pose {
    /// A pose de uma câmera que já está na tela, para a primeira tomada sair dela.
    pub fn de(alvo: DVec3, olho: DVec3) -> Self {
        let d = alvo - olho;
        let distancia = d.length().max(1e-3);
        Self {
            alvo,
            giro: d.x.atan2(d.z),
            inclinacao: (-d.y / distancia).clamp(-1.0, 1.0).asin(),
            distancia,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Tomada {
    de: Pose,
    para: Pose,
    chao: f64,
    comeco: f64,
    pub dura: f64,
    mover: f64,
    segurar: f64,
    girar: f64,
    subir: f64,
}

/// Quanto dura a tomada, com a folga.
pub fn duracao(c: &Cinema) -> f64 {
    (f64::from(c.duration.max(c.time).max(0)) / 1000.0 + FOLGA_S).min(TOMADA_MAXIMA_S)
}

fn parte(passado: f64, total: f64) -> f64 {
    if total > 0.0 {
        (passado / total).clamp(0.0, 1.0)
    } else {
        1.0
    }
}

impl Tomada {
    /// `pes`, `altura` (meia altura do cilindro) e `rumo` são do ser filmado.
    pub fn nova(
        c: &Cinema,
        de: Pose,
        (pes, altura, rumo): (DVec3, f64, f64),
        agora: f64,
        parada: bool,
    ) -> Self {
        let base = if c.relative { rumo } else { FRAC_PI_2 };
        let para = Pose {
            alvo: pes + DVec3::Y * altura,
            giro: base + f64::from(c.yaw).to_radians(),
            inclinacao: f64::from(c.pitch)
                .to_radians()
                .clamp(-INCLINA_LIMITE, INCLINA_LIMITE),
            distancia: f64::from(c.dist.max(DISTANCIA_MINIMA_L2)) * 0.01,
        };
        let ms = |v: i32| f64::from(v.max(0)) / 1000.0;
        let ou_nada = |v: f64| if parada { 0.0 } else { v };
        Self {
            de,
            para,
            // Nunca abaixo do chão em que o ser está.
            chao: pes.y + 0.3,
            comeco: agora,
            dura: duracao(c),
            mover: ou_nada(ms(c.time)),
            segurar: ms(c.duration),
            girar: ou_nada(f64::from(c.turn).to_radians()),
            subir: ou_nada(f64::from(c.rise).to_radians()),
        }
    }

    pub fn vencida(&self, agora: f64) -> bool {
        agora - self.comeco >= self.dura
    }

    pub fn pose(&self, agora: f64) -> Pose {
        let passado = agora - self.comeco;
        let t = parte(passado, self.mover);
        let k = t * t * (3.0 - 2.0 * t);
        let p = parte(passado, self.segurar);
        let (de, para) = (self.de, self.para);
        let volta = (para.giro - de.giro) - ((para.giro - de.giro) / TAU).round() * TAU;
        Pose {
            alvo: de.alvo.lerp(para.alvo, k),
            giro: de.giro + volta * k + self.girar * p,
            inclinacao: (de.inclinacao + (para.inclinacao - de.inclinacao) * k + self.subir * p)
                .clamp(-INCLINA_LIMITE, INCLINA_LIMITE),
            distancia: de.distancia + (para.distancia - de.distancia) * k,
        }
    }

    pub fn camera(&self, agora: f64, abertura: f32) -> Camera {
        let p = self.pose(agora);
        let (sp, cp) = p.inclinacao.sin_cos();
        let (sg, cg) = p.giro.sin_cos();
        let mut olho = p.alvo + DVec3::new(-sg * cp, sp, -cg * cp) * p.distancia;
        olho.y = olho.y.max(self.chao);
        Camera {
            olho: olho.as_vec3(),
            alvo: p.alvo.as_vec3(),
            abertura,
        }
    }
}
