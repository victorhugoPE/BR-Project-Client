//! Dedo, mouse, teclas e manche (cliente anterior `app/input.js`, `camera.js`, `ui/mobile-controls.js`).
use super::Jogo;
use super::mundo::{TUTORIAL_GIRO, TUTORIAL_ZOOM};
use crate::cenario::Cenario;
use crate::corpo::{Corpo, M};
use crate::toque::{
    ALCANCE_CLIQUE, ARRASTO_MOUSE_PX, ARRASTO_TOQUE_PX, FOLGA_AMIGO_PX, FOLGA_MONSTRO_PX,
    NORMAL_ANDAVEL, distancia_ao_segmento, projetar, raio_da_tela, raio_no_cilindro,
};
use contratos::pagina::{FasePonteiro, ParaMotor};
use glam::{DVec3, Vec2, Vec3};
use rede::Pedido;

const ARRASTO_GIRO: f64 = 0.005;
const ARRASTO_INCLINA: f64 = 0.004;
const DEDO_GIRO: f64 = 0.007;
const DEDO_INCLINA: f64 = 0.0055;
const PINCA_POR_PX: f64 = 0.015;
const TECLA_GIRO_POR_S: f64 = 10000.0 / 65536.0 * std::f64::consts::TAU;
const MARCA_ITEM_M: f32 = 0.25;
/// cliente anterior `mobile-controls.js`: no celular, o dedo neste canto é do manche e não mexe na câmera.
const MANCHE_ATE_X: f32 = 0.28;
const MANCHE_DESDE_Y: f32 = 0.45;

const TECLAS: [&str; 6] = ["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE"];

#[derive(Debug, Clone, Copy)]
struct Dedo {
    id: i32,
    botao: u8,
    inicio: Vec2,
    onde: Vec2,
    arrastou: bool,
    /// Este dedo gira e faz pinça.
    camera: bool,
}

#[derive(Debug)]
pub(super) struct Controles {
    pub tela: Vec2,
    pub toque: bool,
    pub shift: bool,
    pub ctrl: bool,
    teclas: [bool; 6],
    manche: Vec2,
    dedos: [Option<Dedo>; 2],
    /// Distância inicial da pinça e o zoom naquela hora.
    pinca: Option<(f32, f64)>,
    /// Opção `do_jogo.camInvert`: o arrasto do dedo gira ao contrário.
    inverter: bool,
}

impl Default for Controles {
    fn default() -> Self {
        Self {
            tela: Vec2::new(1280.0, 720.0),
            toque: false,
            shift: false,
            ctrl: false,
            teclas: [false; 6],
            manche: Vec2::ZERO,
            dedos: [None; 2],
            pinca: None,
            inverter: false,
        }
    }
}

impl Controles {
    /// O jogador está mexendo na câmera.
    pub fn gesticulando(&self) -> bool {
        self.dedos.iter().flatten().any(|d| d.camera && d.arrastou)
    }

    fn achar(&self, id: i32) -> Option<usize> {
        self.dedos
            .iter()
            .position(|d| d.is_some_and(|d| d.id == id))
    }

    fn distancia_dos_dedos(&self) -> Option<f32> {
        match self.dedos {
            [Some(a), Some(b)] if a.camera && b.camera => Some(a.onde.distance(b.onde)),
            _ => None,
        }
    }

    /// `(frente, direita)` pedidos; a frente é para longe da câmera.
    fn pedido(&self) -> Option<(f64, f64)> {
        if self.manche != Vec2::ZERO {
            return Some((f64::from(-self.manche.y), f64::from(self.manche.x)));
        }
        let [w, a, s, d, ..] = self.teclas.map(|t| f64::from(u8::from(t)));
        let (f, r) = (w - s, d - a);
        (f != 0.0 || r != 0.0).then_some((f, r))
    }
}

impl Jogo {
    /// Um recado da página. `cena` responde o raio do clique no chão.
    pub fn entrada(&mut self, r: &ParaMotor, cena: &dyn Cenario, agora: f64) {
        self.agora = agora;
        match r {
            ParaMotor::Tamanho { largura, altura } => {
                self.controles.tela = Vec2::new((*largura).max(1) as f32, (*altura).max(1) as f32);
                self.camera.aspecto = f64::from(self.controles.tela.x / self.controles.tela.y);
                self.camera.invalidar();
            }
            ParaMotor::Ponteiro {
                fase,
                id,
                x,
                y,
                botao,
                toque,
            } => {
                self.controles.toque = *toque;
                self.ponteiro(*fase, *id, Vec2::new(*x, *y), *botao, cena);
            }
            ParaMotor::Roda { delta } => {
                if *delta != 0.0 && delta.is_finite() {
                    self.camera.roda(f64::from(delta.signum()));
                    self.tutorial(TUTORIAL_ZOOM);
                }
            }
            ParaMotor::Tecla { codigo, apertada } => self.tecla(codigo, *apertada),
            ParaMotor::Direcional { x, y } => {
                let v = Vec2::new(*x, *y);
                self.controles.manche = if v.is_finite() {
                    v.clamp_length_max(1.0)
                } else {
                    Vec2::ZERO
                };
            }
            ParaMotor::Alvo { id } => self.alvo = *id,
            ParaMotor::Opcao { chave, valor } if chave == "fov" => {
                // o controle deslizante pode mandar o número como texto
                let graus = valor.as_f64().or_else(|| valor.as_str()?.parse().ok());
                if let Some(graus) = graus {
                    self.camera.definir_campo_de_visao(graus);
                }
            }
            // cliente anterior `resetToDefaultView` (botão "Repor câmera").
            ParaMotor::Opcao { chave, .. } if chave == "do_jogo.camReset" => {
                self.camera.vista_padrao()
            }
            ParaMotor::Opcao { chave, valor } if chave == "do_jogo.camInvert" => {
                // o cliente anterior guarda como "1" ou "0"
                self.controles.inverter = valor.as_bool().unwrap_or(valor.as_str() == Some("1"));
            }
            ParaMotor::Visivel { visivel } => {
                if !visivel {
                    // A aba sumiu: nada fica apertado.
                    self.controles.teclas = [false; 6];
                    self.controles.manche = Vec2::ZERO;
                    self.controles.dedos = [None; 2];
                    self.controles.pinca = None;
                    (self.controles.shift, self.controles.ctrl) = (false, false);
                }
            }
            ParaMotor::Conectar { .. }
            | ParaMotor::Adiantar { .. }
            | ParaMotor::Desconectar
            | ParaMotor::Saguao { .. }
            | ParaMotor::TelaDoJogo
            | ParaMotor::Enviar { .. }
            | ParaMotor::Opcao { .. }
            | ParaMotor::HabilidadeNoChao { .. }
            | ParaMotor::Densidade { .. }
            | ParaMotor::PularCena
            | ParaMotor::PararDeObservar
            | ParaMotor::SeguirNaTela { .. } => {}
        }
    }

    fn tecla(&mut self, codigo: &str, apertada: bool) {
        match codigo {
            "ShiftLeft" | "ShiftRight" => self.controles.shift = apertada,
            "ControlLeft" | "ControlRight" => self.controles.ctrl = apertada,
            _ => {}
        }
        if let Some(i) = TECLAS.iter().position(|t| *t == codigo) {
            self.controles.teclas[i] = apertada;
            return;
        }
        match codigo {
            "Escape" if apertada && self.mirando.is_some() => self.mirando = None,
            "Escape" if apertada => self.cancelar_alvo(),
            "KeyF" if apertada => self.saquear_alvo(),
            _ => {}
        }
    }

    fn ponteiro(&mut self, fase: FasePonteiro, id: i32, p: Vec2, botao: u8, cena: &dyn Cenario) {
        let toque = self.controles.toque;
        match fase {
            FasePonteiro::Baixou => {
                let vaga = self
                    .controles
                    .achar(id)
                    .or_else(|| self.controles.dedos.iter().position(Option::is_none));
                let tela = self.controles.tela;
                let no_manche = toque
                    && self.celular
                    && p.x < tela.x * MANCHE_ATE_X
                    && p.y > tela.y * MANCHE_DESDE_Y;
                if let Some(i) = vaga {
                    self.controles.dedos[i] = Some(Dedo {
                        id,
                        botao,
                        inicio: p,
                        onde: p,
                        arrastou: false,
                        camera: !no_manche,
                    });
                }
                self.controles.pinca = self
                    .controles
                    .distancia_dos_dedos()
                    .map(|d| (d, self.camera.zoom));
                if self.controles.pinca.is_some() {
                    for d in self.controles.dedos.iter_mut().flatten() {
                        d.arrastou = true;
                    }
                }
            }
            FasePonteiro::Moveu => {
                let Some(i) = self.controles.achar(id) else {
                    return;
                };
                let Some(mut d) = self.controles.dedos[i] else {
                    return;
                };
                let delta = p - d.onde;
                d.onde = p;
                let limite = if toque {
                    ARRASTO_TOQUE_PX
                } else {
                    ARRASTO_MOUSE_PX
                };
                d.arrastou |= d.inicio.distance(p) > limite;
                self.controles.dedos[i] = Some(d);
                if let Some((inicial, zoom)) = self.controles.pinca {
                    if let Some(atual) = self.controles.distancia_dos_dedos() {
                        self.camera.zoom =
                            (zoom + f64::from(inicial - atual) * PINCA_POR_PX).clamp(-2.0, 2.5);
                    }
                } else if toque {
                    // Desde o primeiro ponto, como no cliente anterior; o limite só separa o clique.
                    if d.camera {
                        let lado = if self.controles.inverter { -1.0 } else { 1.0 };
                        self.arrastar_camera(delta, lado * DEDO_GIRO, DEDO_INCLINA);
                    }
                } else if !toque && d.botao != 0 {
                    self.arrastar_camera(delta, ARRASTO_GIRO, ARRASTO_INCLINA);
                }
            }
            FasePonteiro::Soltou | FasePonteiro::Cancelou => {
                let Some(i) = self.controles.achar(id) else {
                    return;
                };
                let d = self.controles.dedos[i].take();
                self.controles.pinca = None;
                if fase == FasePonteiro::Soltou
                    && let Some(d) = d
                    && d.botao == 0
                    && !d.arrastou
                {
                    self.clique(p, cena);
                }
            }
        }
    }

    fn arrastar_camera(&mut self, delta: Vec2, giro: f64, inclina: f64) {
        let (g, i) = (f64::from(delta.x) * giro, f64::from(delta.y) * inclina);
        self.camera.girar(g);
        self.camera.inclinar(i);
        // cliente anterior `tutorialRotationInput`: mais de 100 unidades num movimento.
        let unidades = 65536.0 / std::f64::consts::TAU;
        if [g, i].iter().any(|d| (d * unidades).trunc().abs() > 100.0) {
            self.tutorial(TUTORIAL_GIRO);
        }
    }

    /// Magia de área mirada pela página (`groundPoint` do cliente anterior): chão, prédio ou pedra sob o ponto
    /// do quadro. Verdadeiro: o pedido saiu.
    pub fn habilidade_no_chao(
        &mut self,
        skill_id: i32,
        x: f32,
        y: f32,
        ctrl: bool,
        shift: bool,
        cena: &dyn Cenario,
    ) -> bool {
        if self.meu_corpo().is_none() {
            return false;
        }
        let camera = self.camera.camera();
        let dir = raio_da_tela(&camera, self.controles.tela, Vec2::new(x, y));
        let Some(t) = cena.tracar(camera.olho, dir, ALCANCE_CLIQUE) else {
            return false;
        };
        let [x, y, z] = crate::corpo::para_l2(t.ponto.as_dvec3());
        self.saidas.push(Pedido::SkillUseGround {
            skill_id,
            x,
            y,
            z,
            ctrl,
            shift,
        });
        self.mirando = None;
        true
    }

    /// Ser ou item na frente do mundo; no celular, quem está mais perto do dedo; senão, o chão.
    fn clique(&mut self, ponto: Vec2, cena: &dyn Cenario) {
        if self.meu_corpo().is_none() {
            return;
        }
        let camera = self.camera_vista();
        let dir = raio_da_tela(&camera, self.controles.tela, ponto);
        let mundo = cena.tracar(camera.olho, dir, ALCANCE_CLIQUE);
        // Quem assiste só leva o olhar ao ponto do chão.
        if self.observando() {
            if let Some(t) = mundo {
                self.olhar_o_ponto(t.ponto.as_dvec3());
            }
            return;
        }
        let limite = mundo.map_or(ALCANCE_CLIQUE, |t| t.distancia);
        if self.soltar_no_chao(mundo.map(|t| t.ponto)) {
            return;
        }
        let escolhido = self
            .acertado(camera.olho, dir, limite)
            .or_else(|| self.perto_do_dedo(ponto));
        if let Some(id) = escolhido {
            self.tocou = Some(Some(id));
            if self.controles.ctrl && self.alvo == Some(id) && self.e_personagem(id) {
                self.atacar_alvo();
            } else {
                self.clicar(id);
            }
            return;
        }
        self.tocou = Some(None);
        if self.clique_no_barco(camera.olho, dir, mundo.map(|t| t.ponto)) {
            return;
        }
        // Porta: primeiro seleciona; a atacável já selecionada recebe o ataque.
        if let Some((t, obj)) = self.portas.tracar(camera.olho, dir, ALCANCE_CLIQUE)
            && t.distancia <= limite + 0.05
        {
            let atacavel = self.portas.por_objeto(obj).is_some_and(|p| p.1);
            self.saidas.push(if atacavel && self.alvo == Some(obj) {
                Pedido::Attack { id: obj }
            } else {
                Pedido::Target { id: obj }
            });
            self.alvo = Some(obj);
            return;
        }
        // Só o primeiro acerto vale: parede ou telhado na frente recusa o clique.
        if let Some(t) = mundo
            && t.normal
                .is_some_and(|n| n.normalize_or_zero().y >= NORMAL_ANDAVEL)
        {
            self.andar_ate(t.ponto.as_dvec3(), true);
        }
    }

    pub(super) fn acertado(&self, olho: Vec3, dir: Vec3, limite: f32) -> Option<i32> {
        // Shift alcança os corpos (cliente anterior `pickPawn`).
        let ser = self.ser_no_raio(olho, dir, limite, self.controles.shift, false);
        let item = self.item_no_raio(olho, dir, limite);
        ser.into_iter()
            .chain(item)
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map(|(_, id)| id)
    }

    /// O ser (não eu) mais perto no raio, antes de `limite`.
    pub(super) fn ser_no_raio(
        &self,
        olho: Vec3,
        dir: Vec3,
        limite: f32,
        mortos: bool,
        escondidos: bool,
    ) -> Option<(f32, i32)> {
        self.seres
            .lista
            .iter()
            .filter(|c| {
                Some(c.id) != self.eu.id
                    && c.fantasma.is_none()
                    && (mortos || !c.morto)
                    && (escondidos || !c.escondido)
            })
            .filter_map(|c| Some((cilindro(c, olho, dir)?, c.id)))
            .filter(|(t, _)| *t < limite)
            .min_by(|a, b| a.0.total_cmp(&b.0))
    }

    pub(super) fn item_no_raio(&self, olho: Vec3, dir: Vec3, limite: f32) -> Option<(f32, i32)> {
        self.quedas
            .iter()
            .filter_map(|q| {
                let t = raio_no_cilindro(olho, dir, q.pos, MARCA_ITEM_M, MARCA_ITEM_M)?;
                Some((t, q.id))
            })
            .filter(|(t, _)| *t < limite)
            .min_by(|a, b| a.0.total_cmp(&b.0))
    }

    fn perto_do_dedo(&self, ponto: Vec2) -> Option<i32> {
        if !self.controles.toque {
            return None;
        }
        let camera = self.camera.camera();
        let tela = self.controles.tela;
        self.seres
            .lista
            .iter()
            .filter(|c| {
                Some(c.id) != self.eu.id && c.fantasma.is_none() && !c.morto && !c.escondido
            })
            .filter_map(|c| {
                let pes = projetar(&camera, tela, c.visto().as_vec3())?;
                let topo = c.visto() + DVec3::Y * (c.meia_altura * 2.0 * M);
                let cabeca = projetar(&camera, tela, topo.as_vec3())?;
                let folga = if self.atacavel(c.id) {
                    FOLGA_MONSTRO_PX
                } else {
                    FOLGA_AMIGO_PX
                };
                let d = distancia_ao_segmento(ponto, pes, cabeca);
                (d < folga).then_some((d, c.id))
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map(|(_, id)| id)
    }

    /// Q/E giram; o manche para a frente alinha a câmera; devolve a direção de andar.
    pub(super) fn direcao(&mut self, dt: f64) -> Option<DVec3> {
        let [.., q, e] = self.controles.teclas;
        let gira = f64::from(u8::from(e)) - f64::from(u8::from(q));
        if gira != 0.0 {
            self.camera.girar(gira * TECLA_GIRO_POR_S * dt);
        }
        let (frente, direita) = self.controles.pedido()?;
        let (s, c) = self.camera.giro().sin_cos();
        // Tela espelhada: a direita que se vê é `frente × Y` invertido.
        let dir =
            (DVec3::new(s, 0.0, c) * frente + DVec3::new(c, 0.0, -s) * direita).try_normalize()?;
        if self.controles.manche.y < -0.15 && !self.controles.gesticulando() {
            let d = crate::corpo::curto(dir.x.atan2(dir.z) - self.camera.giro());
            self.camera.girar(d * (dt * 1.8).min(1.0));
        }
        Some(dir)
    }
}

fn cilindro(c: &Corpo, olho: Vec3, dir: Vec3) -> Option<f32> {
    let r = ((c.raio + 0.1) * M) as f32;
    let h = (c.meia_altura * 2.0 * M) as f32;
    raio_no_cilindro(olho, dir, c.visto().as_vec3(), r, h)
}
