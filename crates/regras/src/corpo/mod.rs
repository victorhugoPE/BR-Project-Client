//! Um ser do mundo: posição, ordem de andar, postura. Posições em metros da cena (`f64`).
mod golpe;
mod npc;
mod personagem;
mod remoto;
pub(crate) mod voo;

use crate::cenario::Cenario;
use crate::geodata::Chao;
use contratos::cena::{Gesto, Tipo};
use glam::{DVec2, DVec3};
use rede::mensagem::Marcha;
use std::f64::consts::{FRAC_PI_2, PI, TAU};

pub(crate) use golpe::duracao_sem_clipe;
pub use golpe::{Golpe, PlanoDeGolpe, planejar_golpe};
pub use remoto::SNAP_M;

/// Igual a `medidas::L2_PARA_M`, em `f64` exato (o `f32` erraria 7 mm a cada 300 km).
pub const M: f64 = 0.01;
/// `RotationRate.Yaw` do original: 65000 unidades por segundo em 65536 por volta.
pub const GIRO_POR_S: f64 = 65000.0 / 65536.0 * TAU;
/// Sem velocidade informada (m/s).
const PASSO_NPC: f64 = 1.6;
/// Só contra dado estragado: há NPC parado com ritmo 160 na tabela.
const RITMO_DO_NPC: [f64; 2] = [0.1, 4.0];
const RITMO_DO_JOGADOR: [f64; 2] = [0.5, 3.0];
const DEGRAU_QUEDA: f64 = 0.2;
const GRAVIDADE: f64 = 9.5;

#[must_use]
pub fn l2(x: i32, y: i32, z: i32) -> DVec3 {
    DVec3::new(f64::from(x), f64::from(z), -f64::from(y)) * M
}

/// Volta um ponto da cena para L2, arredondado.
#[must_use]
pub fn para_l2(p: DVec3) -> [i32; 3] {
    [p.x, -p.z, p.y].map(|v| (v / M).round() as i32)
}

#[must_use]
pub fn giro_do_rumo(rumo: i32) -> f64 {
    FRAC_PI_2 + f64::from(rumo) * TAU / 65536.0
}

#[must_use]
pub fn rumo_do_giro(giro: f64) -> i32 {
    (((giro - FRAC_PI_2) / TAU * 65536.0).round() as i64).rem_euclid(65536) as i32
}

/// Ângulo de `d` pelo lado curto.
/// Diferença de ângulo em [-π, π]; a meia volta exata mantém o sinal, como no `Character` do cliente anterior.
pub(crate) fn curto(mut d: f64) -> f64 {
    while d > PI {
        d -= TAU;
    }
    while d < -PI {
        d += TAU;
    }
    d
}

fn planar(a: DVec3, b: DVec3) -> f64 {
    (b.x - a.x).hypot(b.z - a.z)
}

/// Onde fica o chão: a geodata escolhe o andar, a cena desenhada dá a altura.
#[derive(Clone, Copy)]
pub struct Piso<'a> {
    pub chao: &'a Chao,
    pub cena: &'a dyn Cenario,
}

impl Piso<'_> {
    /// Altura (metros) em (x, z) para quem está na altura `y`; `None` sem nada carregado.
    #[must_use]
    pub fn altura(&self, x: f64, z: f64, y: f64) -> Option<f64> {
        let (lx, ly, lz) = (x / M, -z / M, y / M);
        if let Some(h) = self.chao.piso_de_masmorra(lx, ly, lz) {
            return Some(h * M);
        }
        let terreno = self.cena.altura_desenhada(x, y, z).map(|h| h / M);
        let Some(geo) = self.chao.em(lx, ly) else {
            return terreno.map(|h| h * M);
        };
        // cliente anterior `_drawnGroundL2`: sobre o terreno, o piso de prédio ou objeto que a geodata descreve.
        let desenhado = match self.chao.piso_em(lx, ly) {
            Some(p) => p.chao_desenhado(geo, lx, ly, terreno, Some(lz)),
            None => terreno,
        };
        match desenhado {
            Some(d) => geo.ancorada(lx, ly, Some(lz), d),
            None => geo.andando(lx, ly, lz, crate::geodata::SUBIDA_MAXIMA),
        }
        .map(|h| h * M)
    }
}

/// Desnível que ninguém desce sem o servidor dizer que está lá embaixo.
const QUEDA_SEM_ORDEM_M: f64 = crate::geodata::SUBIDA_MAXIMA * M;

impl Corpo {
    /// O chão sob (x, z) para este corpo. Uma queda brusca para baixo de tudo o que o servidor
    /// afirmou é piso que falta (célula de parede, balcão), não degrau: fica na altura em que está.
    pub(crate) fn chao_em(&self, piso: &Piso<'_>, x: f64, z: f64) -> Option<f64> {
        let h = piso.altura(x, z, self.pos.y)?;
        let apoio = if self.tipo == Tipo::Eu {
            self.apoio
        } else {
            self.server_z
        };
        let falta =
            h < self.pos.y - QUEDA_SEM_ORDEM_M && apoio.is_some_and(|a| h < a - QUEDA_SEM_ORDEM_M);
        Some(if falta { self.pos.y } else { h })
    }
}

impl Piso<'_> {
    /// Há parede da geodata entre dois pontos (x, z) para quem está na altura `y`.
    pub(crate) fn tem_parede(&self, de: DVec2, ate: DVec2, y: f64) -> bool {
        // Meia célula de geodata.
        let n = (de.distance(ate) / 0.08).ceil() as u32;
        let em = |i: u32| {
            let q = de.lerp(ate, f64::from(i) / f64::from(n));
            (q.x / M, -q.y / M)
        };
        (0..n).any(|i| {
            let (de, ate) = (em(i), em(i + 1));
            // `passavel` só olha um eixo: na quina, um de cada vez.
            let quina = (ate.0, de.1);
            [(de, quina), (quina, ate)].into_iter().any(|(de, ate)| {
                self.chao
                    .em(de.0, de.1)
                    .is_some_and(|g| !g.passavel(de, ate, Some(y / M)))
            })
        })
    }

    /// Quantos metros de água há acima dos pés.
    pub(crate) fn fundo_na_agua(&self, pes: DVec3) -> f64 {
        self.chao
            .superficie(pes.x / M, -pes.z / M, pes.y / M)
            .map_or(0.0, |s| s * M - pes.y)
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Acao {
    pub gesto: Gesto,
    pub ate: f64,
    pub ritmo: f64,
}

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Vista {
    pub candidato: bool,
    /// Longe demais para sumir: só o nome é testado.
    pub so_nome: bool,
    pub nome_escondido: bool,
    pub bloqueios: u8,
    pub ultimo: Option<f64>,
    pub ultima_cena: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct Corpo {
    pub id: i32,
    pub tipo: Tipo,
    pub pos: DVec3,
    pub giro: f64,
    /// Altura que o servidor disse, em metros: escolhe o andar.
    pub server_z: Option<f64>,
    /// Meu corpo: o chão mais baixo que o servidor afirmou na última ordem (metros).
    pub(crate) apoio: Option<f64>,
    /// Meu corpo: o último ponto que o servidor afirmou, na cena, com o z dele sem desconto.
    pub(crate) afirmado: Option<DVec3>,
    pub destino: Option<DVec3>,
    pub perseguindo: Option<i32>,
    pub aproximacao: f64,
    pub giro_desejado: Option<f64>,
    pub encarando: Option<i32>,
    pub morto: bool,
    pub sentado: bool,
    pub em_combate: bool,
    /// Andar ou correr (`ChangeMoveType`), nunca a distância.
    pub correndo: bool,
    pub atacavel: Option<bool>,
    /// Raio e meia altura do cilindro, em unidades L2.
    pub raio: f64,
    pub meia_altura: f64,
    /// Raio do corpo desenhado (m), quando o modelo já chegou.
    pub raio_desenhado: Option<f64>,
    pub escondido: bool,
    /// Quando voltou a aparecer depois de escondido.
    pub(crate) reapareceu_em: f64,
    pub gesto: Gesto,
    pub ritmo: f64,
    pub(crate) gesto_desde: f64,
    pub(crate) acao: Option<Acao>,
    pub(crate) golpe: Option<Golpe>,
    pub(crate) engajado_ate: f64,
    pub(crate) trecho_final: bool,
    /// `None`: o servidor não disse. Zero dito é quem não sai do lugar.
    base_corrida: Option<f64>,
    base_andar: Option<f64>,
    /// Ritmo dos clipes de correr e de andar deste NPC (`npc_speed` do original).
    pub(crate) passadas: [f64; 2],
    mult: f64,
    pub(crate) p_atk_spd: f64,
    pub(crate) m_atk_spd: f64,
    pub(crate) atk_spd_mul: f64,
    pub(crate) corr: f64,
    pub(crate) corr_resta: f64,
    pub(crate) vel: DVec2,
    vel_vertical: f64,
    caindo: bool,
    /// NPC: só vira parado depois desta folga sem trecho novo.
    pub(crate) folga_parado: f64,
    /// Há quanto tempo um personagem está em marcha sem parar (s).
    pub(crate) andando_ha: f64,
    pub(crate) deslize: Option<(DVec2, f64)>,
    pub(crate) chao_visto: Option<(f64, f64, u64)>,
    pub(crate) vista: Vista,
    /// Quando chegou a última ordem do servidor (cliente anterior `_orderAt`).
    pub(crate) ordem_em: f64,
    pub(crate) nadando: bool,
    /// Quem nada aparece na superfície, isto acima do fundo onde o servidor o põe (metros).
    pub(crate) boia: f64,
    /// Arfagem e rolagem no declive.
    pub(crate) inclinacao: (f64, f64),
    /// Montaria voadora: a altura é a do servidor, não a do chão.
    pub(crate) voando: bool,
    pub(crate) embarcado: bool,
    pub(crate) voo: Option<voo::Voo>,
    /// Está num trono: onde o corpo estava antes.
    pub(crate) antes_da_cadeira: Option<DVec3>,
    /// O servidor tirou só porque a linha da visão dele passou (`jogo/borda.rs`).
    pub(crate) fantasma: Option<crate::jogo::Fantasma>,
    /// Entre o ponto do servidor e a tela (`jogo/desvio.rs`).
    pub(crate) desvio: crate::jogo::Desvio,
}

impl Corpo {
    #[must_use]
    pub fn novo(id: i32, tipo: Tipo, pos: DVec3, giro: f64) -> Self {
        Self {
            id,
            tipo,
            pos,
            giro,
            server_z: None,
            apoio: None,
            afirmado: None,
            destino: None,
            perseguindo: None,
            aproximacao: 0.0,
            giro_desejado: None,
            encarando: None,
            morto: false,
            sentado: false,
            em_combate: false,
            correndo: true,
            atacavel: None,
            raio: 8.0,
            meia_altura: 20.0,
            raio_desenhado: None,
            escondido: false,
            reapareceu_em: f64::NEG_INFINITY,
            fantasma: None,
            desvio: crate::jogo::Desvio::default(),
            gesto: Gesto::Parado,
            ritmo: 1.0,
            gesto_desde: 0.0,
            acao: None,
            golpe: None,
            engajado_ate: 0.0,
            trecho_final: true,
            // Tabela do guerreiro humano; NPC sem dado usa PASSO_NPC.
            base_corrida: (tipo != Tipo::Npc).then_some(115.0),
            base_andar: (tipo != Tipo::Npc).then_some(80.0),
            passadas: [1.0; 2],
            mult: 1.0,
            p_atk_spd: 0.0,
            m_atk_spd: 0.0,
            atk_spd_mul: 1.0,
            corr: 0.0,
            corr_resta: 0.0,
            vel: DVec2::ZERO,
            vel_vertical: 0.0,
            caindo: false,
            folga_parado: 0.0,
            andando_ha: 0.0,
            deslize: None,
            chao_visto: None,
            vista: Vista::default(),
            ordem_em: f64::NEG_INFINITY,
            nadando: false,
            boia: 0.0,
            inclinacao: (0.0, 0.0),
            voando: false,
            embarcado: false,
            voo: None,
            antes_da_cadeira: None,
        }
    }

    /// Campos ausentes não mudam nada; o multiplicador vale para as duas velocidades.
    pub fn aplicar_marcha(&mut self, m: &Marcha) {
        let positivo = |v: Option<f64>| v.filter(|v| *v > 0.0);
        let npc = self.tipo == Tipo::Npc;
        let base = |v: Option<f64>| v.filter(|v| *v > 0.0 || (npc && *v == 0.0));
        self.base_corrida = base(m.run_speed).or(self.base_corrida);
        self.base_andar = base(m.walk_speed).or(self.base_andar);
        if let Some(v) = positivo(m.speed_mul) {
            self.mult = v;
        }
        if let Some(v) = positivo(m.p_atk_spd) {
            self.p_atk_spd = v;
        }
        if let Some(v) = positivo(m.m_atk_spd) {
            self.m_atk_spd = v;
        }
        if let Some(v) = positivo(m.atk_spd_mul) {
            self.atk_spd_mul = v;
        }
        if let Some(v) = m.running {
            self.correndo = v;
        }
        if let Some(v) = positivo(m.collision_radius) {
            self.raio = v;
        }
        if let Some(v) = positivo(m.collision_height) {
            self.meia_altura = v;
        }
    }

    /// Velocidade da postura atual, sem correção (m/s).
    #[must_use]
    pub fn velocidade_base(&self) -> f64 {
        let base = if self.correndo {
            self.base_corrida
        } else {
            self.base_andar
        };
        base.map_or(PASSO_NPC, |b| b * self.mult * M)
    }

    /// Quanto o andar é mais lento que o correr, para modelo sem clipe de andar.
    #[must_use]
    pub fn andar_sobre_correr(&self) -> Option<f64> {
        let (andar, correr) = (self.base_andar?, self.base_corrida?);
        (andar > 0.0 && correr > 0.0).then(|| andar / correr)
    }

    pub(crate) fn velocidade_de_andar(&self) -> f64 {
        self.base_andar.map_or(PASSO_NPC, |b| b * self.mult * M)
    }

    pub(crate) fn velocidade(&self) -> f64 {
        let corr = if self.corr_resta > 0.0 {
            self.corr
        } else {
            0.0
        };
        (self.velocidade_base() + corr).max(0.0)
    }

    /// Velocidade horizontal atual de um personagem (m/s).
    #[must_use]
    pub fn velocidade_atual(&self) -> f64 {
        self.vel.length()
    }

    #[must_use]
    pub fn em_movimento(&self) -> bool {
        self.destino.is_some() || self.perseguindo.is_some()
    }

    pub(crate) fn zerar_correcao(&mut self) {
        self.corr = 0.0;
        self.corr_resta = 0.0;
    }

    pub fn parar_ordens(&mut self) {
        self.destino = None;
        self.perseguindo = None;
    }

    /// Sem alvo, sem embalo e sem correção por vencer: começo de magia e de golpe.
    pub(crate) fn parar_para_agir(&mut self) {
        self.parar_ordens();
        self.vel = DVec2::ZERO;
        self.zerar_correcao();
    }

    /// `final_` falso: o servidor segue depois deste ponto, a velocidade é mantida.
    /// `manter_olhar`: correção de posição, não ordem nova.
    pub(crate) fn andar_para(&mut self, p: DVec3, final_: bool, manter_olhar: bool) {
        self.destino = Some(p);
        self.perseguindo = None;
        self.trecho_final = final_;
        if !manter_olhar {
            self.giro_desejado = None;
            self.encarando = None;
        }
    }

    pub(crate) fn encarar(&mut self, id: i32, onde: DVec3) {
        if id == self.id {
            return;
        }
        self.encarando = Some(id);
        let (dx, dz) = (onde.x - self.pos.x, onde.z - self.pos.z);
        if dx != 0.0 || dz != 0.0 {
            self.giro_desejado = Some(dx.atan2(dz));
        }
    }

    fn girar_para(&mut self, alvo: f64, dt: f64) {
        let mut d = curto(alvo - self.giro);
        // O `NpcEntity` vira a meia volta exata sempre para o lado negativo.
        if self.tipo == Tipo::Npc && d >= PI {
            d = -PI;
        }
        self.giro += d.signum() * d.abs().min(GIRO_POR_S * dt);
    }

    pub(crate) fn mostrar(&mut self, gesto: Gesto, ritmo: f64, agora: f64) {
        if gesto != self.gesto {
            self.gesto = gesto;
            self.gesto_desde = agora;
        }
        self.ritmo = ritmo;
    }

    /// Gesto de quem não está se deslocando.
    fn gesto_parado(&mut self, agora: f64) {
        match self.acao {
            Some(a) => self.mostrar(a.gesto, a.ritmo, agora),
            None if self.sentado => self.mostrar(Gesto::Sentado, 1.0, agora),
            None if self.em_combate => self.mostrar(Gesto::ParadoEmCombate, 1.0, agora),
            None => self.mostrar(Gesto::Parado, 1.0, agora),
        }
    }

    fn gesto_andando(&mut self, correndo: bool, velocidade: f64, agora: f64) {
        let nominal = if correndo == self.correndo {
            self.velocidade_base()
        } else if correndo {
            self.base_corrida.unwrap_or(0.0) * self.mult * M
        } else {
            self.base_andar.unwrap_or(0.0) * self.mult * M
        };
        // `GetRunAnimRate`: a taxa do NPC vezes o multiplicador, sem teto no original.
        let taxa = self.passadas[usize::from(!correndo)];
        let [menor, maior] = if self.tipo == Tipo::Npc {
            RITMO_DO_NPC
        } else {
            RITMO_DO_JOGADOR
        };
        let ritmo = if nominal > 0.0 {
            (taxa * self.mult * velocidade / nominal).clamp(menor, maior)
        } else {
            1.0
        };
        let gesto = if correndo {
            Gesto::Correndo
        } else {
            Gesto::Andando
        };
        self.mostrar(gesto, ritmo, agora);
    }

    /// Um passo de até 0,1 s. `peao` é o perseguido ou encarado: posição e se morreu.
    pub(crate) fn passo(
        &mut self,
        dt: f64,
        agora: f64,
        peao: Option<(DVec3, bool)>,
        piso: &Piso<'_>,
    ) {
        if self.acao.is_some_and(|a| agora >= a.ate) {
            self.acao = None;
        }
        if self.morto {
            self.pousar(piso);
            self.mostrar(Gesto::Morto, 1.0, agora);
            return;
        }
        // A bordo, quem posiciona é o barco.
        if self.embarcado || self.passo_de_voo(agora, piso) {
            return;
        }
        match self.tipo {
            Tipo::Npc => self.passo_npc(dt, agora, peao, piso),
            Tipo::Eu | Tipo::Jogador => self.passo_personagem(dt, agora, peao, piso),
        }
    }
}

#[cfg(test)]
mod testes;
