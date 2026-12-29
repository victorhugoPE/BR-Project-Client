//! O meu personagem: ordens de andar, posição no servidor e o que se informa a ele
//! (cliente anterior `app/navigation.js`, `app/movement.js`). Online o servidor manda; não há rota local.
use super::Jogo;
use crate::cenario::{Cenario, SemCena};
use crate::corpo::{Corpo, M, Piso, SNAP_M, l2, para_l2, rumo_do_giro};
use crate::geodata::DESLOCAMENTO_Z;
use glam::{DVec3, Vec3};
use rede::Pedido;
use rede::mensagem::{Andar, Posicao};

/// Chegou: 2 células de geodata.
const CHEGOU_L2: f64 = 32.0;
/// Parado há este tempo sem novo trecho: a ordem acabou.
const FOLGA_TRECHO_S: f64 = 1.2;
const CORR_FRACAO: f64 = 0.5;
const VALIDAR_A_CADA_S: f64 = 1.2;
const ANDANDO_ACIMA_DE: f64 = 0.04;
const PERNA_M: f64 = 3.2;
const REENVIAR_M: f64 = 1.4;
const VIRAR_RAD: f64 = 0.28;
const PERNA_MIN_S: f64 = 0.14;
const LEVANTAR_S: f64 = 2.5;

#[derive(Debug, Clone, Copy)]
pub(super) struct Meta {
    destino: [i32; 2],
    pub marca: Vec3,
    /// Fim do último trecho que o servidor mandou desde o clique.
    ultimo: Option<[i32; 2]>,
    parado_desde: Option<f64>,
}

#[derive(Debug, Default)]
pub(super) struct Eu {
    pub id: Option<i32>,
    pub nome: String,
    /// Última posição que o servidor afirmou (L2).
    pub servidor: Option<[i32; 3]>,
    pub time: i32,
    pub nivel: i32,
    pub assentar: bool,
    pub meta: Option<Meta>,
    ultimo_validar: f64,
    andava: bool,
    perna: Option<(DVec3, DVec3, f64)>,
    levantando_ate: f64,
}

impl Eu {
    pub fn lembrar(&mut self, x: Option<i32>, y: Option<i32>, z: Option<i32>) {
        let (Some(x), Some(y), Some(z)) = (x, y, z) else {
            return;
        };
        self.servidor = Some([x, y, z]);
        if self.meta.is_some_and(|m| perto(m.destino, x, y)) {
            self.meta = None;
        }
    }
}

fn perto(a: [i32; 2], x: i32, y: i32) -> bool {
    f64::from(a[0] - x).hypot(f64::from(a[1] - y)) <= CHEGOU_L2
}

/// Este trecho é o último da ordem clicada?
fn trecho_final(meta: Option<Meta>, a: &Andar) -> bool {
    let Some(m) = meta else { return true };
    if perto(m.destino, a.tx, a.ty) {
        return true;
    }
    let (Some(x), Some(y)) = (a.x, a.y) else {
        return false;
    };
    let (dx, dy) = (f64::from(a.tx - x), f64::from(a.ty - y));
    let l2 = dx * dx + dy * dy;
    if l2 <= 0.0 {
        return false;
    }
    let (gx, gy) = (f64::from(m.destino[0] - x), f64::from(m.destino[1] - y));
    let u = (gx * dx + gy * dy) / l2;
    u >= 1.0 && (gx * dy - gy * dx).abs() / l2.sqrt() <= CHEGOU_L2
}

impl Jogo {
    fn meu(&mut self) -> Option<&mut Corpo> {
        let id = self.eu.id?;
        self.seres.mudar(id)
    }

    /// Põe o meu corpo onde o servidor diz; o Z dele é o chão mais 16.
    /// Guarda o chão mais baixo que o servidor acaba de afirmar para mim.
    fn apoiar(&mut self, z: impl IntoIterator<Item = Option<i32>>) {
        let chao = z.into_iter().flatten().min();
        if let Some(z) = chao
            && let Some(c) = self.meu()
        {
            c.apoio = Some((f64::from(z) - DESLOCAMENTO_Z) * M);
        }
    }

    fn afirmar(&mut self, x: Option<i32>, y: Option<i32>, z: Option<i32>) {
        if let (Some(x), Some(y), Some(z)) = (x, y, z)
            && let Some(c) = self.meu()
        {
            c.afirmado = Some(l2(x, y, z));
        }
    }

    fn colocar_no_servidor(&mut self, p: DVec3) {
        let p = p - DVec3::Y * (DESLOCAMENTO_Z * M);
        let piso = Piso {
            chao: &self.chao,
            cena: &SemCena,
        };
        if let Some(c) = self.eu.id.and_then(|id| self.seres.mudar(id)) {
            c.saltar(p, &piso);
        }
        self.eu.assentar = true;
    }

    pub(super) fn saltar_se_longe(&mut self, p: DVec3) -> bool {
        let longe = self.meu().is_some_and(|c| p.distance(c.pos) > SNAP_M);
        if longe {
            self.colocar_no_servidor(p);
            if let Some(c) = self.meu() {
                c.zerar_correcao();
            }
        }
        longe
    }

    pub(super) fn meu_andar(&mut self, a: &Andar) {
        self.eu.lembrar(a.x, a.y, a.z);
        let final_ = trecho_final(self.eu.meta, a);
        if let Some(m) = &mut self.eu.meta {
            m.ultimo = Some([a.tx, a.ty]);
            m.parado_desde = None;
        }
        self.apoiar([a.z, Some(a.tz)]);
        self.afirmar(Some(a.tx), Some(a.ty), Some(a.tz));
        let alvo = l2(a.tx, a.ty, a.tz);
        let origem = Self::ponto_l2(a.x, a.y, a.z);
        if let Some(aqui) = origem {
            self.saltar_se_longe(aqui);
        } else if let Some(c) = self.meu()
            && alvo.distance(c.pos) > SNAP_M
        {
            c.pos = alvo;
        }
        let Some(c) = self.meu() else { return };
        c.andar_para(alvo, final_, false);
        // Chega junto com o servidor: velocidade + correção durante origem→destino.
        let (mut corr, mut dura) = (0.0, 0.0);
        if let Some(aqui) = origem {
            let perna = (alvo.x - aqui.x).hypot(alvo.z - aqui.z);
            let v = c.velocidade_base();
            if v > 0.0 && perna > 0.0 {
                dura = perna / v;
                let falta = (alvo.x - c.pos.x).hypot(alvo.z - c.pos.z);
                corr = ((falta - perna) / dura).clamp(-CORR_FRACAO * v, CORR_FRACAO * v);
            }
        }
        c.corr = corr;
        c.corr_resta = dura;
    }

    pub(super) fn meu_validar(&mut self, p: &Posicao, ponto: DVec3) {
        self.eu.lembrar(p.x, p.y, p.z);
        self.apoiar([p.z]);
        self.afirmar(p.x, p.y, p.z);
        // O alvo do passeio fica: validar diz onde estou, não que parei.
        self.saltar_se_longe(ponto);
    }

    pub(super) fn meu_parar(&mut self, p: &Posicao) {
        self.eu.lembrar(p.x, p.y, p.z);
        self.apoiar([p.z]);
        self.afirmar(p.x, p.y, p.z);
        let ponto = Corpo::ponto_de(p);
        if let Some(c) = self.meu() {
            c.parar_ordens();
            c.vel = glam::DVec2::ZERO;
            c.zerar_correcao();
        }
        if let Some(ponto) = ponto
            && !self.saltar_se_longe(ponto)
            && let Some(c) = self.meu()
            && ponto.distance(c.pos) > 0.3
        {
            c.andar_para(ponto, true, true);
        }
        // Parada da ordem substituída, antes da resposta ao clique novo: a marca fica.
        if self.eu.meta.is_none_or(|m| m.ultimo.is_some()) {
            self.eu.meta = None;
        }
    }

    pub(super) fn meu_teleporte(&mut self, p: &Posicao, ponto: DVec3) {
        self.eu.lembrar(p.x, p.y, p.z);
        self.apoiar([p.z]);
        self.afirmar(p.x, p.y, p.z);
        self.esquecer_ordens();
        self.colocar_no_servidor(ponto);
        self.camera.invalidar();
    }

    pub(super) fn parar_de_andar(&mut self) {
        self.eu.meta = None;
        if let Some(c) = self.meu() {
            c.parar_ordens();
        }
    }

    pub(super) fn esquecer_ordens(&mut self) {
        self.eu.perna = None;
        self.parar_de_andar();
        if let Some(c) = self.meu() {
            c.zerar_correcao();
        }
    }

    pub(super) fn morri(&mut self) {
        self.esquecer_ordens();
    }

    pub(super) fn revivi(&mut self) {
        self.esquecer_ordens();
    }

    /// Posição que se informa ao servidor: o Z é o da geodata, não o do desenho.
    fn para_o_servidor(&self, p: DVec3) -> [i32; 3] {
        let [x, y, mut z] = para_l2(p);
        let (fx, fy) = (f64::from(x), f64::from(y));
        if self.meu_corpo().is_some_and(|c| c.voando) {
            return [x, y, z];
        }
        if let Some(g) = self.chao.em(fx, fy)
            && let Some(h) = g.mais_proxima(fx, fy, f64::from(z))
        {
            // Só vai camada do piso em que estou; a de outro andar seria inventar altura.
            let meu = (h - f64::from(z)).abs() <= crate::geodata::ANCORA_MAXIMA;
            z = if meu {
                h.round() as i32
            } else {
                z + DESLOCAMENTO_Z as i32
            };
        }
        [x, y, z]
    }

    /// Ordem de andar até um ponto da cena. A geodata local é só um molde: recusa o que
    /// claramente não é chão; o servidor valida e traça o caminho.
    pub(super) fn andar_ate(&mut self, destino: DVec3, marcar: bool) -> bool {
        let Some((pos, morto, sentado)) = self.meu_corpo().map(|c| (c.pos, c.morto, c.sentado))
        else {
            return false;
        };
        self.eu.meta = None;
        if self.olhar_o_ponto(destino) {
            return false;
        }
        if morto || sentado || self.eu.id.is_some_and(|id| self.barcos.a_bordo(id)) {
            return false;
        }
        let [x, y, mut z] = para_l2(destino);
        let (fx, fy) = (f64::from(x), f64::from(y));
        if let Some(veredito) = self
            .chao
            .em(fx, fy)
            .and_then(|g| g.chao_do_clique(fx, fy, destino.y / M))
        {
            let Some(h) = veredito else {
                self.eu.perna = None;
                return false;
            };
            z = h.round() as i32;
        }
        if let Some(c) = self.meu() {
            c.zerar_correcao();
        }
        let [ox, oy, oz] = self.para_o_servidor(pos);
        self.saidas.push(Pedido::MoveTo {
            x,
            y,
            z,
            ox,
            oy,
            oz,
        });
        if marcar {
            self.eu.meta = Some(Meta {
                destino: [x, y],
                marca: destino.as_vec3(),
                ultimo: None,
                parado_desde: None,
            });
        }
        true
    }

    pub(super) fn levantar_ou_sentar(&mut self) {
        let ocupado = self.estados.minha_loja || self.agora < self.eu.levantando_ate;
        if ocupado || self.meu_corpo().is_none_or(|c| c.morto) {
            return;
        }
        // A transição no servidor leva ~2,5 s: repetir alternaria de novo.
        self.eu.levantando_ate = self.agora + LEVANTAR_S;
        self.mirar_trono();
        self.saidas.push(Pedido::Action { action_id: 0 });
    }

    /// Manche e WASD: pernas curtas na direção `dir`; ao soltar, para na hora.
    pub(super) fn conduzir(&mut self, dir: Option<DVec3>, cena: &dyn Cenario) {
        let Some((pos, morto, sentado)) = self.meu_corpo().map(|c| (c.pos, c.morto, c.sentado))
        else {
            return;
        };
        let Some(dir) = dir.filter(|_| !morto) else {
            if self.eu.perna.take().is_some() && !morto && !sentado {
                if let Some(c) = self.meu() {
                    c.parar_ordens();
                }
                self.andar_ate(pos, false);
            }
            return;
        };
        if sentado {
            self.levantar_ou_sentar();
            return;
        }
        let vencida = self.eu.perna.is_none_or(|(destino, d, _)| {
            (destino.x - pos.x).hypot(destino.z - pos.z) < REENVIAR_M
                || d.angle_between(dir) > VIRAR_RAD
        });
        if !vencida
            || self
                .eu
                .perna
                .is_some_and(|(_, _, t)| self.agora - t < PERNA_MIN_S)
        {
            return;
        }
        let mut destino = pos + dir * PERNA_M;
        destino.y = self
            .piso(cena)
            .altura(destino.x, destino.z, pos.y)
            .unwrap_or(pos.y);
        self.eu.perna = self
            .andar_ate(destino, false)
            .then_some((destino, dir, self.agora));
    }

    /// `ValidatePosition` a cada 1,2 s andando e uma ao parar; marca do clique.
    pub(super) fn informar(&mut self) {
        // A bordo a posição vai relativa ao barco.
        if self.eu.id.is_some_and(|id| self.barcos.a_bordo(id)) {
            return;
        }
        let Some((pos, giro, v, morto, andando)) = self.meu_corpo().map(|c| {
            let andando = c.destino.is_some() || c.perseguindo.is_some();
            (c.pos, c.giro, c.velocidade_atual(), c.morto, andando)
        }) else {
            return;
        };
        if morto {
            self.eu.andava = false;
            return;
        }
        let anda = v > ANDANDO_ACIMA_DE;
        let parou = self.eu.andava && !anda;
        self.eu.andava = anda;
        if parou || (anda && self.agora - self.eu.ultimo_validar >= VALIDAR_A_CADA_S) {
            self.eu.ultimo_validar = self.agora;
            let [x, y, z] = self.para_o_servidor(pos);
            self.saidas.push(Pedido::ValidatePosition {
                x,
                y,
                z,
                heading: rumo_do_giro(giro),
            });
        }
        let agora = self.agora;
        if let Some(m) = &mut self.eu.meta {
            if andando {
                m.parado_desde = None;
                return;
            }
            let desde = *m.parado_desde.get_or_insert(agora);
            let chega = m.ultimo.is_some_and(|u| perto(m.destino, u[0], u[1]));
            if chega || agora - desde > FOLGA_TRECHO_S {
                self.eu.meta = None;
            }
        }
    }
}
