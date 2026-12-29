//! Câmeras que o servidor impõe: tomada, primeira pessoa e observador (cliente anterior `app/world-fx.js`,
//! `app/stadium.js`). A câmera que segue continua por baixo e volta quando acabam.
use super::Jogo;
use crate::camera::cinema::{Pose, SEQUENCIA_MAXIMA_S, Tomada, duracao};
use crate::cenario::Cenario;
use crate::corpo::M;
use contratos::cena::Camera;
use glam::DVec3;
use rede::Pedido;
use rede::mensagem::Cinema;

const PASSEIO_MAXIMO_M: f64 = 40.0;
const PASSEIO_M_POR_S: f64 = 18.0;

#[derive(Debug, Default)]
pub(super) struct Cameras {
    tomada: Option<Tomada>,
    sequencia: f64,
    pulado_ate: f64,
    pub primeira_pessoa: bool,
    /// Assistindo: quanto o olhar se afastou de mim.
    observando: Option<DVec3>,
    forcada: Option<Camera>,
}

impl Cameras {
    pub fn corpo_oculto(&self) -> bool {
        self.primeira_pessoa || self.observando.is_some()
    }
}

/// O que quem só assiste não pode pedir.
fn permitido(p: &Pedido) -> bool {
    !matches!(
        p,
        Pedido::MoveTo { .. }
            | Pedido::ValidatePosition { .. }
            | Pedido::ValidateOnVehicle { .. }
            | Pedido::BoardVehicle { .. }
            | Pedido::LeaveVehicle { .. }
            | Pedido::MoveInVehicle { .. }
            | Pedido::StopInVehicle { .. }
            | Pedido::Target { .. }
            | Pedido::Action { .. }
            | Pedido::ActionMod { .. }
            | Pedido::Attack { .. }
            | Pedido::Talk { .. }
            | Pedido::CancelTarget
            | Pedido::UseSkill { .. }
            | Pedido::PetPickup { .. }
    )
}

impl Jogo {
    /// A câmera na tela agora, sem o tremor.
    pub(super) fn camera_vista(&self) -> Camera {
        self.cameras.forcada.unwrap_or_else(|| self.camera.camera())
    }

    /// Uma tomada do servidor está no comando.
    #[must_use]
    pub fn em_cena(&self) -> bool {
        self.cameras.tomada.is_some()
    }

    #[must_use]
    pub fn observando(&self) -> bool {
        self.cameras.observando.is_some()
    }

    /// "Pular cena": também derruba as tomadas seguintes da mesma sequência.
    pub fn pular_cena(&mut self) {
        if let Some(t) = self.cameras.tomada {
            self.cameras.pulado_ate = self.agora + t.dura;
            self.encerrar_tomada();
        }
    }

    pub(super) fn encerrar_tomada(&mut self) {
        self.cameras.tomada = None;
        self.forcar_camera();
    }

    /// Morte ou teleporte: a câmera normal volta já.
    pub(super) fn interromper_cena(&mut self) {
        self.cameras.pulado_ate = 0.0;
        self.tremor.parar();
        self.encerrar_tomada();
    }

    pub(super) fn filmar_tomada(&mut self, c: &Cinema) {
        let agora = self.agora;
        let Some(filmado) = self
            .seres
            .ver(c.id)
            .map(|s| (s.pos, s.meia_altura * M, s.giro))
        else {
            return;
        };
        let Some(meus_pes) = self.meu_corpo().map(|s| s.pos) else {
            return;
        };
        if agora < self.cameras.pulado_ate {
            self.cameras.pulado_ate = agora + duracao(c);
            return;
        }
        let de = if let Some(t) = &self.cameras.tomada {
            t.pose(agora)
        } else {
            self.cameras.sequencia = agora;
            let foco = meus_pes + DVec3::Y * self.camera.foco_acima();
            Pose::de(foco, self.camera_vista().olho.as_dvec3())
        };
        let mut t = Tomada::nova(c, de, filmado, agora, self.menos_movimento);
        t.dura = t
            .dura
            .min(self.cameras.sequencia + SEQUENCIA_MAXIMA_S - agora)
            .max(0.0);
        self.cameras.tomada = Some(t);
        self.forcar_camera();
    }

    /// O "Voltar" da barra quando o servidor não responde (a página desiste em 5 s).
    pub fn parar_de_observar(&mut self) {
        if self.observando() {
            self.observar(false);
        }
    }

    pub(super) fn observar(&mut self, sim: bool) {
        self.cameras.observando = sim.then_some(DVec3::ZERO);
        if sim {
            self.esquecer_ordens();
        }
        self.camera.invalidar();
    }

    /// Quem assiste move o olhar, não o personagem. Devolve a direção que sobra para andar.
    pub(super) fn passear(&mut self, direcao: Option<DVec3>, dt: f64) -> Option<DVec3> {
        let Some(fora) = self.cameras.observando else {
            return direcao;
        };
        if let Some(d) = direcao {
            let fora = fora + d * PASSEIO_M_POR_S * dt;
            self.olhar_para(fora);
        }
        None
    }

    fn olhar_para(&mut self, fora: DVec3) {
        let plano = DVec3::new(fora.x, 0.0, fora.z).clamp_length_max(PASSEIO_MAXIMO_M);
        self.cameras.observando = Some(plano);
    }

    /// Toque no chão enquanto assiste.
    pub(super) fn olhar_o_ponto(&mut self, ponto: DVec3) -> bool {
        let Some(pos) = self.meu_corpo().map(|c| c.pos) else {
            return false;
        };
        if self.cameras.observando.is_none() {
            return false;
        }
        self.olhar_para(ponto - pos);
        true
    }

    /// O ponto que a câmera segue.
    pub(super) fn foco(&self, pes: DVec3, cena: &dyn Cenario) -> DVec3 {
        let Some(fora) = self.cameras.observando else {
            return pes;
        };
        let mut f = pes + fora;
        if let Some(h) = self.piso(cena).altura(f.x, f.z, f.y) {
            f.y = f.y.max(h);
        }
        f
    }

    pub(super) fn forcar_camera(&mut self) {
        let agora = self.agora;
        if self.cameras.tomada.is_some_and(|t| t.vencida(agora)) {
            self.cameras.tomada = None;
        }
        let abertura = self.camera.abertura() as f32;
        self.cameras.forcada = if let Some(t) = &self.cameras.tomada {
            Some(t.camera(agora, abertura))
        } else if self.cameras.primeira_pessoa {
            self.meu_corpo().map(|c| {
                // O olho a 1,8 da meia altura, olhando para onde a câmera olhava.
                let olho = c.pos + DVec3::Y * (c.meia_altura * M * 1.8);
                let (s, co) = self.camera.giro().sin_cos();
                let frente = DVec3::new(s, -self.camera.inclinacao.tan(), co);
                Camera {
                    olho: olho.as_vec3(),
                    alvo: (olho + frente).as_vec3(),
                    abertura,
                }
            })
        } else {
            None
        };
    }

    pub(super) fn filtrar_pedidos(&mut self) {
        if self.cameras.observando.is_some() {
            self.saidas.retain(permitido);
        }
    }
}
