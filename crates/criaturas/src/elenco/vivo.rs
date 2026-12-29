//! O estado de um ser entre um quadro e outro.
use super::mancha::Mancha;
use crate::anim::animador::Animador;
use crate::anim::conjuracao::Horario;
use crate::anim::golpe::PlanoDeGolpe;
use crate::anim::reacao::Reacao;
use crate::corpo::Corpo;
use crate::cubicos::Cubicos;
use crate::entrada::{Aparencia, Rotulo};
use crate::estado::Visual;
use crate::tabelas::ancora::{self, Pose as PoseDoNome};
use crate::visao::{GIRO_RAD_S, inclinacao, virar};
use contratos::cena::{Estado, Gesto, Pose, Ser, Tipo};
use glam::{Affine3A, Vec3};

/// A montaria sob um ser: corpo, ossos e animação próprios.
#[derive(Debug)]
pub struct Montado {
    pub aparencia: Aparencia,
    pub corpo: Corpo,
    pub ossos: (u32, u32),
    pub globais: Vec<Affine3A>,
    pub animador: Animador,
    /// Osso onde o cavaleiro senta.
    pub sela: Option<usize>,
    /// Clipe de pose do cavaleiro (`riderStrider`, `riderWyvern`).
    pub clipe_do_cavaleiro: String,
}

#[derive(Debug)]
pub struct Vivo {
    pub rotulo: Rotulo,
    pub aparencia: Option<Aparencia>,
    pub corpo: Option<Corpo>,
    pub animador: Animador,
    pub ossos: Option<(u32, u32)>,
    pub globais: Vec<Affine3A>,
    /// Matriz do corpo na cena, do último quadro em que foi visto.
    pub matriz: Affine3A,
    pub giro: Option<f32>,
    pub normal: Vec3,
    pub inclina: (f32, f32),
    pub mancha: Mancha,
    pub acumulado: f32,
    pub intervalo: Option<f32>,
    pub gesto: Option<Gesto>,
    pub tempo_gesto: f32,
    pub fora: bool,
    pub golpe: Option<PlanoDeGolpe>,
    pub ataque: u8,
    pub atraso_s: f32,
    pub horario: Option<Horario>,
    /// Tempo da conjuração em curso ou da que ainda termina o gesto.
    pub cauda: Option<f32>,
    pub sequencia: Option<usize>,
    pub estado: Estado,
    pub visual: Visual,
    /// O visual mudou desde a última pose.
    pub refazer: bool,
    /// Gesto de uma vez em curso: `(clipe, segundos)`.
    pub unico: Option<(usize, f32)>,
    pub reacao: Reacao,
    /// Acabou de reviver.
    pub levantar: bool,
    /// Fingindo de morto: no chão, mas vivo para o resto do jogo.
    pub deitado: bool,
    /// Há quantos segundos está deitado fingindo.
    pub fingindo_s: f32,
    pub cubicos: Cubicos,
    pub montado: Option<Box<Montado>>,
    /// Velocidade no chão entre os dois últimos quadros, em m/s (os cúbicos seguem nela).
    pub velocidade: f32,
    pub ser: Ser,
    pub presente: bool,
}

fn parado(g: Gesto) -> bool {
    matches!(g, Gesto::Parado | Gesto::ParadoEmCombate | Gesto::Sentado)
}

impl Vivo {
    pub fn novo(ser: Ser) -> Self {
        Self {
            rotulo: Rotulo::default(),
            aparencia: None,
            corpo: None,
            animador: Animador::default(),
            ossos: None,
            globais: Vec::new(),
            matriz: Affine3A::IDENTITY,
            giro: None,
            normal: Vec3::Y,
            inclina: (0.0, 0.0),
            mancha: Mancha::default(),
            acumulado: 0.0,
            intervalo: None,
            gesto: None,
            tempo_gesto: 0.0,
            fora: false,
            golpe: None,
            ataque: 0,
            atraso_s: 0.0,
            horario: None,
            cauda: None,
            sequencia: None,
            estado: Estado::default(),
            visual: Visual::default(),
            refazer: false,
            unico: None,
            reacao: Reacao::default(),
            levantar: false,
            deitado: false,
            fingindo_s: 0.0,
            cubicos: Cubicos::default(),
            montado: None,
            velocidade: 0.0,
            ser,
            presente: false,
        }
    }

    pub fn altura(&self) -> f32 {
        self.corpo.as_ref().map_or(1.8, |c| c.altura_m)
    }

    /// Altura do nome sobre os pés.
    pub fn ancora(&self) -> f32 {
        let fator = if self.ser.tipo == Tipo::Npc {
            1.25
        } else {
            1.2
        };
        let pose = match self.ser.gesto {
            _ if self.deitado => PoseDoNome::Morto,
            Gesto::Morto => PoseDoNome::Morto,
            Gesto::Sentado => PoseDoNome::Sentado,
            _ => PoseDoNome::EmPe,
        };
        let altura = ancora::altura(
            self.rotulo.altura_de_colisao,
            self.altura() * fator,
            self.rotulo.ajuste,
            pose,
        );
        // Montado o nome sobe (`MOUNT_LIFT_UU`); sem altura do servidor vale a reserva.
        match (&self.montado, self.rotulo.altura_de_colisao) {
            (Some(m), Some(_)) => altura + ancora::subida_na_montaria(&m.clipe_do_cavaleiro),
            _ => altura,
        }
    }

    /// Começa um gesto de uma vez pelo nome lógico do clipe (na postura da arma).
    pub fn tocar(&mut self, nomes: &[String], nome: &str) {
        let Some(corpo) = &self.corpo else { return };
        if let Some(i) = crate::anim::escolha::clipe_na_postura(nomes, nome, corpo.postura) {
            self.unico = Some((i, 0.0));
        }
    }

    /// Emote e pegar item começam quando a pose muda.
    pub fn definir_estado(&mut self, estado: Estado, nomes: &[String]) {
        let visual = Visual::de(estado.anormal, self.ser.gesto == Gesto::Morto);
        self.refazer |= visual != self.visual;
        self.visual = visual;
        let antes = self.estado.pose;
        self.estado = estado;
        match (antes, estado.pose) {
            (Pose::Pegando(a), Pose::Pegando(b)) if b >= a => {}
            (_, Pose::Pegando(_)) => self.tocar(nomes, "picItem"),
            (Pose::Social(x, a), Pose::Social(y, b)) if x == y && b >= a => {}
            (_, Pose::Social(acao, _)) => {
                let clipe = self.corpo.as_ref().and_then(|c| match c.npc {
                    Some(n) => usize::try_from(acao - 1)
                        .ok()
                        .and_then(|i| n.gestos.get(i).copied()?),
                    None => u32::try_from(acao)
                        .ok()
                        .and_then(|a| c.sociais.get(&a).copied()),
                });
                self.unico = clipe.map(|i| (i, 0.0)).or(self.unico);
            }
            // O arremesso da linha usa o gesto de ataque uma vez.
            (Pose::Pescando(_), Pose::Pescando(_)) => {}
            (_, Pose::Pescando(_)) => self.tocar(nomes, "attack"),
            _ => {}
        }
    }

    /// A magia sai no `hitTime`, mas o corpo ainda termina o movimento (`castplayback.js`),
    /// se ficar parado.
    fn acompanhar_conjuracao(&mut self, s: &Ser, dt: f32) {
        if s.gesto == Gesto::Conjurando {
            self.cauda = Some(s.tempo_gesto);
            return;
        }
        let fim = self.horario.as_ref().map_or(0.0, Horario::duracao);
        self.cauda = self
            .cauda
            .map(|t| t + dt)
            .filter(|t| *t < fim && matches!(s.gesto, Gesto::Parado | Gesto::ParadoEmCombate));
        if self.cauda.is_none() && s.gesto != self.ser.gesto {
            self.horario = None;
            self.sequencia = None;
        }
    }

    /// Deita e levanta quem finge de morto; chame antes de guardar o `Ser` do quadro.
    fn fingir(&mut self, s: &Ser) {
        let deitado = self.estado.pose == Pose::FingindoMorte && s.gesto != Gesto::Morto;
        if deitado == self.deitado {
            return;
        }
        self.deitado = deitado;
        self.refazer = true;
        if deitado {
            (self.fingindo_s, self.unico) = (0.0, None);
        } else if s.gesto == Gesto::Morto {
            self.animador.manter_no_chao();
        } else {
            self.levantar = !self.fora;
        }
    }

    /// Guarda o `Ser` do quadro, gira e inclina o corpo; devolve o giro a desenhar.
    pub fn receber(&mut self, s: &Ser, dt: f32) -> f32 {
        if dt > 0.0 {
            let d = s.pes - self.ser.pes;
            self.velocidade = if self.giro.is_some() {
                d.x.hypot(d.z) / dt
            } else {
                0.0
            };
        }
        self.presente = true;
        self.acompanhar_conjuracao(s, dt);
        if !matches!(s.gesto, Gesto::Atacando | Gesto::Conjurando) {
            self.golpe = None;
            self.atraso_s = 0.0;
        }
        if !parado(s.gesto) {
            self.unico = None;
        }
        // Paralisado ou de pedra o relógio para.
        if let Some((_, t)) = &mut self.unico
            && !self.visual.congelado
        {
            *t += dt;
        }
        if (s.gesto == Gesto::Morto) != (self.ser.gesto == Gesto::Morto) {
            self.visual = Visual::de(self.estado.anormal, s.gesto == Gesto::Morto);
            self.refazer = true;
            // Fora da tela não há pose: ele levantaria minutos depois, ao ser visto.
            self.levantar = s.gesto != Gesto::Morto && s.tipo != Tipo::Npc && !self.fora;
        }
        self.fingir(s);
        if self.deitado && !self.visual.congelado {
            self.fingindo_s += dt;
        }
        self.ser = *s;
        if !self.visual.congelado {
            self.reacao.avancar(dt);
        }
        let giro = self
            .giro
            .map_or(s.giro, |g| virar(g, s.giro, GIRO_RAD_S * dt));
        self.giro = Some(giro);
        let andando = matches!(s.gesto, Gesto::Andando | Gesto::Correndo);
        let alvo = if self.estado.inclinacao != (0.0, 0.0) {
            self.estado.inclinacao
        } else if andando && s.tipo != Tipo::Npc {
            inclinacao(self.normal, giro)
        } else {
            (0.0, 0.0)
        };
        let k = (dt * if andando { 8.0 } else { 6.0 }).min(1.0);
        self.inclina.0 += (alvo.0 - self.inclina.0) * k;
        self.inclina.1 += (alvo.1 - self.inclina.1) * k;
        self.acumulado += dt;
        giro
    }

    /// Raio da sombra, como o `ShadowProjector` de cada tipo.
    pub fn raio_da_sombra(&self) -> f32 {
        if self.ser.tipo == Tipo::Npc {
            self.rotulo.raio_de_colisao.unwrap_or(20.0) * 0.01 * 1.5
        } else {
            0.42
        }
    }
}
