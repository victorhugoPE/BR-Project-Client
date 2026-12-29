//! Ninguém atravessa ninguém na tela. O servidor só confere paredes, então as posições dele se
//! atravessam; aqui o desenho ganha um afastamento, e `Corpo::pos` continua a do servidor.
//! Monstro que anda cede a todos (`leque.rs`); morador, mascote, guarda e o que não sai do lugar
//! (baú, estátua) seguem a regra daqui: só com pessoas, e cede quem anda.
//! Nem o original nem o cliente anterior fazem: pedido do dono (27/12/2026).
use super::Jogo;
use super::leque::{Bicho, Leque};
use crate::corpo::{Corpo, M, Piso, SNAP_M, curto};
use contratos::cena::Tipo;
use glam::{DVec2, DVec3};
use std::f64::consts::PI;

/// Mais longe de mim que isto ninguém repara.
const ALCANCE_M: f64 = 40.0;
/// O desvio começa a esta distância, em somas de raios. Com 2,5 a curva passa por fora do círculo.
pub(super) const RAMPA: f64 = 2.5;
/// O raio do servidor é o do tronco: sobra para os braços. Quem ataca para a 40 do centro.
const FOLGA_M: f64 = 0.06;
/// Menos que isto é estar parado (m/s).
pub(super) const PARADO_M_POR_S: f64 = 0.05;
/// Com que velocidade o desvio se desfaz em quem está parado (m/s).
const VOLTA_M_POR_S: f64 = 0.5;
/// E em quem saiu voando numa investida (m/s).
const LARGA_M_POR_S: f64 = 2.0;
/// Chefes gigantes: longe demais do ponto do servidor o clique e o golpe não combinam.
const MAXIMO_M: f64 = 1.5;
/// Desnível que o desvio não atravessa.
const DEGRAU_M: f64 = 0.35;
/// O corpo desenhado passa do raio de regra no máximo isto: asa e cauda de chefe não contam.
const SOBRA_DO_DESENHO_M: f64 = 0.20;
const GIRO_MAXIMO: f64 = 0.6;
const GIRO_POR_S: f64 = 10.0;

/// O afastamento de um corpo entre a tela e o servidor.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Desvio {
    pub fora: DVec3,
    pub giro: f64,
    /// Rumo na tela de quem encara alguém ao lado.
    rumo: Option<f64>,
    antes: Option<DVec3>,
    /// Quando andou pela última vez: quem chegou por último é quem se afasta.
    andou_em: f64,
}

/// O que interessa de um corpo neste quadro, no plano (x, z).
#[derive(Debug, Clone, Copy)]
pub(super) struct Um {
    i: usize,
    pub id: i32,
    pub npc: bool,
    pub pos: DVec2,
    pub visto: DVec2,
    pub vel: DVec2,
    pub anda: bool,
    andou_em: f64,
    /// Pés e cabeça.
    alturas: (f64, f64),
    raio: f64,
    /// Raio do corpo desenhado, nunca menor que o de regra, medido da malha (`Jogo::definir_raio_desenhado`).
    pub largura: f64,
    pub segue: Option<i32>,
    /// Quem ele persegue ou encara.
    pub mira: Option<i32>,
    pub destino: Option<DVec2>,
}

/// Todos os lados, reaproveitados a cada quadro.
#[derive(Debug, Default)]
pub(super) struct Lados {
    gente: Vec<Um>,
    moradores: Vec<Um>,
    leque: Leque,
}

fn plano(p: DVec3) -> DVec2 {
    DVec2::new(p.x, p.z)
}

impl Um {
    fn novo(i: usize, c: &Corpo, peao: Option<DVec3>, dt: f64) -> Self {
        let vel = c
            .desvio
            .antes
            .map_or(DVec2::ZERO, |a| plano(c.pos - a) / dt);
        Self {
            i,
            id: c.id,
            npc: c.tipo == Tipo::Npc,
            pos: plano(c.pos),
            visto: plano(c.visto()),
            vel,
            anda: vel.length() > PARADO_M_POR_S,
            andou_em: c.desvio.andou_em,
            alturas: (c.pos.y, c.pos.y + c.meia_altura * 2.0 * M),
            raio: c.raio * M,
            largura: c.raio_desenhado.map_or(c.raio * M, |r| {
                r.clamp(c.raio * M, c.raio * M + SOBRA_DO_DESENHO_M)
            }),
            segue: c.perseguindo,
            mira: c.perseguindo.or(c.encarando),
            destino: c.destino.or(peao).map(plano),
        }
    }

    /// Um não está por cima nem por baixo do outro.
    pub fn mesma_altura(&self, o: &Um) -> bool {
        self.alturas.0 <= o.alturas.1 && o.alturas.0 <= self.alturas.1
    }

    /// Distância entre os centros em que os corpos desenhados não se tocam.
    pub fn juntos_de_verdade(&self, o: &Um) -> f64 {
        self.largura + o.largura + FOLGA_M
    }

    /// O caminho acaba no outro (ou acabou agora), em vez de passar por ele: para na borda.
    fn vai_ate(&self, o: &Um, juntos: f64) -> bool {
        self.segue == Some(o.id)
            || self
                .destino
                .is_none_or(|d| (d - o.pos).dot(self.vel.normalize_or_zero()) < juntos * 0.5)
    }

    /// Quanto do afastamento cabe a este corpo.
    fn parte(&self, o: &Um, juntos: f64) -> f64 {
        let todo = match (self.anda, o.anda) {
            (true, false) => true,
            (false, true) => false,
            (true, true) => match (self.vai_ate(o, juntos), o.vai_ate(self, juntos)) {
                (true, false) => true,
                (false, true) => false,
                _ => return 0.5,
            },
            (false, false) if self.andou_em == o.andou_em => self.npc,
            (false, false) => self.andou_em > o.andou_em,
        };
        f64::from(u8::from(todo))
    }

    /// Quanto sair do ponto do servidor (já somado `fora`) por causa de um vizinho.
    fn afastar(&self, o: &Um, fora: DVec2) -> DVec2 {
        let juntos = self.raio + o.raio + FOLGA_M;
        // Quem anda ainda vai se afastar também: a conta é entre os pontos do servidor.
        let onde = if o.anda { o.pos } else { o.visto };
        let d = self.pos + fora - onde;
        let longe = d.length_squared() >= (juntos * RAMPA).powi(2);
        if longe || !self.mesma_altura(o) {
            return DVec2::ZERO;
        }
        let parte = self.parte(o, juntos);
        if parte == 0.0 {
            return DVec2::ZERO;
        }
        let relativa = self.vel - o.vel;
        let empurra = if self.anda && relativa.length() > PARADO_M_POR_S && !self.vai_ate(o, juntos)
        {
            contornar(d, self.visto - onde, relativa.normalize(), juntos)
        } else {
            encostar(d, self.visto - onde, juntos, self.id)
        };
        empurra * parte
    }
}

/// Fica na borda, do lado em que está.
pub(super) fn encostar(d: DVec2, visto: DVec2, juntos: f64, id: i32) -> DVec2 {
    if d.length() >= juntos {
        return DVec2::ZERO;
    }
    // Quase no centro do outro o lado do servidor não diz nada: vale o que está na tela.
    let lado = if d.length() < juntos / 4.0 { visto } else { d };
    let lado = lado
        .try_normalize()
        .unwrap_or_else(|| DVec2::from_angle(f64::from(id)));
    lado * juntos - d
}

/// Passagem de lado, em curva suave. `d`: do outro até mim; `visto`: o mesmo, como está na tela.
pub(super) fn contornar(d: DVec2, visto: DVec2, rumo: DVec2, juntos: f64) -> DVec2 {
    let lado = rumo.perp();
    let caminho = (d.dot(rumo).abs() / (juntos * RAMPA)).min(1.0);
    let preciso = juntos * (1.0 + (PI * caminho).cos()) / 2.0;
    let (meu, na_tela) = (d.dot(lado), visto.dot(lado));
    // De frente os dois lados servem: fica no que já escolheu.
    let escolhido = if meu.abs() < juntos / 2.0 && na_tela.abs() > 1e-3 {
        na_tela
    } else {
        meu
    };
    let sinal = if escolhido < 0.0 { -1.0 } else { 1.0 };
    lado * sinal * (preciso - sinal * meu).max(0.0)
}

impl Corpo {
    /// Onde o corpo aparece na tela; `pos` é o ponto do servidor.
    #[must_use]
    pub fn visto(&self) -> DVec3 {
        self.pos + self.desvio.fora + DVec3::Y * self.boia
    }

    /// Para onde o corpo aparece virado.
    #[must_use]
    pub fn giro_visto(&self) -> f64 {
        self.giro + self.desvio.giro
    }

    /// Leva o desvio até `alvo` sem salto, sem atravessar parede nem sair do piso.
    fn desviar(&mut self, alvo: DVec2, passo: f64, um: &Um, dt: f64, piso: &Piso<'_>) {
        let antes = plano(self.desvio.fora);
        let quer = antes + (alvo - antes).clamp_length_max(passo);
        if quer != antes || um.anda {
            // Na beira de parede ou degrau fica onde já coube; só encolhe se nem isso cabe mais.
            let menor = antes - antes.clamp_length_max(passo);
            self.desvio.fora = [quer, antes, menor, menor * 0.5]
                .into_iter()
                .find_map(|f| self.cabe(f, piso))
                .unwrap_or(DVec3::ZERO);
        }
        let vista = um.vel + (plano(self.desvio.fora) - antes) / dt;
        let vira = if um.anda && vista.dot(um.vel) > 0.0 {
            curto(vista.x.atan2(vista.y) - um.vel.x.atan2(um.vel.y))
                .clamp(-GIRO_MAXIMO, GIRO_MAXIMO)
        } else {
            0.0
        };
        self.desvio.giro += (vira - self.desvio.giro) * (GIRO_POR_S * dt).min(1.0);
    }

    /// Encarando alguém: o rumo parte de onde os dois aparecem, não de onde o servidor os põe.
    fn encarar_na_tela(&mut self, alvo: DVec3, dt: f64) {
        let d = plano(alvo - self.visto());
        if d.length() < 1e-3 {
            return;
        }
        let quer = d.x.atan2(d.y);
        let rumo = self.desvio.rumo.unwrap_or(self.giro + self.desvio.giro);
        let rumo = rumo + curto(quer - rumo) * (GIRO_POR_S * dt).min(1.0);
        self.desvio.rumo = Some(rumo);
        self.desvio.giro = curto(rumo - self.giro);
    }

    /// Quem saiu do chão não contorna ninguém: volta ao ponto do servidor sem salto.
    fn largar_desvio(&mut self, dt: f64) {
        let d = &mut self.desvio;
        d.fora -= d.fora.clamp_length_max(LARGA_M_POR_S * dt);
        d.giro -= d.giro * (GIRO_POR_S * dt).min(1.0);
    }

    fn cabe(&self, fora: DVec2, piso: &Piso<'_>) -> Option<DVec3> {
        if fora == DVec2::ZERO {
            return Some(DVec3::ZERO);
        }
        let p = plano(self.pos) + fora;
        if piso.tem_parede(plano(self.pos), p, self.pos.y) {
            return None;
        }
        let sobe = piso
            .altura(p.x, p.y, self.pos.y)
            .filter(|_| !self.nadando)
            .map_or(0.0, |h| h - self.pos.y);
        (sobe.abs() <= DEGRAU_M).then_some(DVec3::new(fora.x, sobe, fora.y))
    }
}

impl Jogo {
    /// Raio do corpo desenhado (m), medido da malha quando o modelo chega.
    pub fn definir_raio_desenhado(&mut self, id: i32, raio: f64) {
        if let Some(c) = self.seres.mudar(id) {
            c.raio_desenhado = Some(raio);
        }
    }

    /// Depois de todos assentarem no ponto do servidor.
    pub(super) fn desviar(&mut self, dt: f64, cena: &dyn crate::Cenario) {
        if dt <= 0.0 {
            return;
        }
        let Some(eu) = self.meu_corpo().map(|c| c.pos) else {
            return;
        };
        let mut lados = std::mem::take(&mut self.lados);
        self.juntar_lados(&mut lados, eu, dt);
        let Lados {
            gente,
            moradores,
            leque,
        } = &mut lados;
        let piso = Piso {
            chao: &self.chao,
            cena,
        };
        for (meus, outros) in [(&*gente, &*moradores), (&*moradores, &*gente)] {
            for um in meus {
                let alvo = outros
                    .iter()
                    .fold(DVec2::ZERO, |fora, o| fora + um.afastar(o, fora))
                    .clamp_length_max(MAXIMO_M);
                let passo = (um.vel.length() + VOLTA_M_POR_S) * dt;
                self.seres.lista[um.i].desviar(alvo, passo, um, dt, &piso);
            }
        }
        for g in &mut *gente {
            g.visto = plano(self.seres.lista[g.i].visto());
        }
        leque.abrir(gente, dt);
        for b in &leque.bichos {
            let alvo = (b.p - b.um.pos).clamp_length_max(MAXIMO_M);
            self.seres.lista[b.um.i].desviar(alvo, f64::INFINITY, &b.um, dt, &piso);
        }
        for um in gente.iter().chain(leque.bichos.iter().map(|b| &b.um)) {
            self.virar_para_a_mira(um, dt);
        }
        self.lados = lados;
    }

    fn juntar_lados(&mut self, lados: &mut Lados, eu: DVec3, dt: f64) {
        lados.gente.clear();
        lados.moradores.clear();
        lados.leque.bichos.clear();
        for i in 0..self.seres.lista.len() {
            let c = &self.seres.lista[i];
            let peao = c
                .perseguindo
                .and_then(|id| self.seres.ver(id))
                .map(|p| p.pos);
            let c = &mut self.seres.lista[i];
            let saltou = c.desvio.antes.is_some_and(|a| a.distance(c.pos) > SNAP_M);
            let preso = c.embarcado || c.antes_da_cadeira.is_some();
            let livre = !(preso || c.morto || c.voando || c.voo.is_some() || c.fantasma.is_some());
            let longe = plano(c.pos).distance(plano(eu)) > ALCANCE_M;
            if saltou || preso || longe {
                c.desvio = Desvio::default();
            } else if !livre && !c.morto {
                // O morto fica onde caiu.
                c.largar_desvio(dt);
            }
            if livre && !longe {
                let um = Um::novo(i, c, peao, dt);
                if um.anda {
                    c.desvio.andou_em = self.agora;
                }
                if !um.npc {
                    lados.gente.push(um);
                } else if c.atacavel == Some(true) && c.velocidade_base() > 0.0 {
                    lados.leque.bichos.push(Bicho::novo(um));
                } else {
                    lados.moradores.push(um);
                }
            }
            c.desvio.antes = Some(c.pos);
        }
    }

    fn virar_para_a_mira(&mut self, um: &Um, dt: f64) {
        let mira = um
            .mira
            .filter(|_| !um.anda)
            .and_then(|id| self.seres.ver(id))
            .filter(|m| !m.morto)
            .map(|m| (m.visto(), m.desvio.fora));
        let c = &mut self.seres.lista[um.i];
        match mira {
            // Sem ninguém fora do lugar, o rumo do servidor já serve.
            Some((onde, fora)) if c.desvio.fora != DVec3::ZERO || fora != DVec3::ZERO => {
                c.encarar_na_tela(onde, dt);
            }
            _ => c.desvio.rumo = None,
        }
    }
}
