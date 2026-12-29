//! Um efeito tocando: seus emissores, onde fica e até quando (`Instance` e `EffectClassHandle`).
use crate::cena::{Cena, Corpo};
use crate::emissor::Emissor;
use crate::particulas::{Particulas, UU, de_ue};
use crate::raios::FIM_POR_ATOR;
use crate::voo::Voo;
use glam::{Quat, Vec3};
use std::f32::consts::FRAC_PI_2;
use std::sync::Arc;

pub const EAM_NENHUM: u8 = 0;
pub const EAM_APELIDO: u8 = 4;
pub const EAM_RASTRO: u8 = 5;
const ESCALA_PELO_TAMANHO: u8 = 4;
const GIRO_DO_CORPO: u8 = 8;
const ABSOLUTO: u8 = 16;
const EM_UNIDADES: u8 = 32;
/// Fora de uma conjuração ou voo, quem renasce para de nascer aqui.
const ALIMENTA_S: f32 = 1.5;
const MARGEM_S: f32 = 1.0;
/// Daqui em diante é marca de buff: sai com o ator morto.
const LONGO_S: f32 = 10.5;

/// Onde o efeito fica.
#[derive(Debug, Clone)]
pub enum Lugar {
    /// Posição e giro dados ao nascer.
    Fixo,
    /// `LocateEffect`: ator, ponto de encaixe e deslocamento.
    Acao {
        ator: i32,
        metodo: u8,
        flags: u8,
        desloc: Option<[f32; 3]>,
        giro: Quat,
        /// Osso nomeado pela ação (`EAM_BoneName`).
        nome: Option<String>,
    },
    /// Aura de monstro: num osso dele, com deslocamento, ou no centro (`npc-effects.js`).
    Preso {
        ator: i32,
        osso: Option<String>,
        desloc: Vec3,
    },
    Osso {
        ator: i32,
        nome: String,
        giro: f32,
    },
    /// Ponto do plano nativo: meia altura acima ou abaixo, raios à frente.
    Ponto {
        ator: i32,
        cima: f32,
        frente: f32,
    },
    /// Segue o ser: fração da altura de colisão e metros a mais (estado anormal, herói).
    Ser {
        ator: i32,
        alturas: f32,
        acima: f32,
    },
    /// Sobre o osso da cabeça (atordoado, dormindo, silenciado).
    Cabeca {
        ator: i32,
    },
    Voo(Voo),
}

pub struct Efeito {
    pub emissores: Vec<Particulas>,
    pub pos: Vec3,
    pub giro: Quat,
    pub lugar: Lugar,
    /// Ser cuja conjuração mantém o efeito; `None` acaba sozinho.
    pub conjurador: Option<i32>,
    /// Ser de quem é: escondido ele, não se desenha.
    pub dono: Option<i32>,
    /// Ator do fim dos raios.
    pub alvo_do_raio: Option<i32>,
    pub idade: f32,
    fim: f32,
    pub um_tiro: bool,
    /// Teto de vida (`LifeSpan`).
    pub vida_max: f32,
    autodestroi: bool,
    pub parado: bool,
    /// Continua com o ser morto (aura de herói).
    pub no_morto: bool,
    fade: Option<(f32, f32)>,
    /// Número do lançamento a explodir quando o voo chegar.
    pub lancamento: Option<u32>,
    pub chegou: bool,
    pub nome: String,
    /// Número dado pelo motor.
    pub serie: u32,
}

fn fim_do_que_se_ve(emissores: &[Particulas]) -> f32 {
    emissores
        .iter()
        .map(|e| {
            let d = &e.def;
            let vida = e.vida[1];
            let alimenta = if d.rs != Some(0) {
                ALIMENTA_S
            } else if d.au != Some(0) {
                vida
            } else {
                d.pps
                    .filter(|&p| p > 0.0)
                    .map_or(0.0, |p| d.maximo() as f32 / p)
            };
            alimenta + vida + d.dl.map_or(0.0, |d| d[1])
        })
        .fold(0.0, f32::max)
}

/// Deslocamento do `LocateEffect` em metros: relativo ao cilindro ou em unidades.
fn deslocamento(o: [f32; 3], c: &Corpo, em_unidades: bool) -> Vec3 {
    if em_unidades {
        return de_ue(o) * UU;
    }
    Vec3::new(o[0] * c.raio, o[2] * c.altura, -o[1] * UU)
}

fn giro_do_ator(c: &Corpo) -> Quat {
    Quat::from_rotation_y(c.giro - FRAC_PI_2)
}

impl Efeito {
    #[must_use]
    pub fn novo(nome: String, defs: &[Arc<Emissor>], semente: u32, lugar: Lugar) -> Self {
        Self {
            emissores: defs
                .iter()
                .enumerate()
                .map(|(i, d)| Particulas::nova(d.clone(), semente.wrapping_add(i as u32 * 7919)))
                .collect(),
            pos: Vec3::ZERO,
            giro: Quat::IDENTITY,
            lugar,
            conjurador: None,
            dono: None,
            alvo_do_raio: None,
            idade: 0.0,
            fim: 0.0,
            um_tiro: true,
            vida_max: 0.0,
            autodestroi: false,
            parado: false,
            no_morto: false,
            fade: None,
            lancamento: None,
            chegou: false,
            nome,
            serie: 0,
        }
    }

    /// Escala de tamanho e vida forçada (`AdjustparticleLife`); chame antes da primeira atualização.
    pub fn ajustar(&mut self, mult_tamanho: f32, vida: Option<f32>) {
        for e in &mut self.emissores {
            e.mult_tamanho = mult_tamanho;
        }
        if let Some(segundos) = vida {
            for e in &mut self.emissores {
                e.forcar_reservatorio(segundos);
            }
            let maior = self
                .emissores
                .iter()
                .filter(|e| e.def.fl.is_some())
                .map(|e| e.vida[1])
                .fold(0.0, f32::max);
            if maior > 0.0 {
                let dif = segundos.max(0.05) - maior;
                for e in &mut self.emissores {
                    e.ajustar_vida(dif);
                }
            }
        }
        self.fim = fim_do_que_se_ve(&self.emissores) + MARGEM_S;
    }

    pub fn marcar_autodestrutivo(&mut self) {
        self.autodestroi = true;
    }

    pub fn parar(&mut self) {
        self.parado = true;
        for e in &mut self.emissores {
            e.parado = true;
        }
    }

    /// O tiro soltou a aura de conjuração: daqui ela acaba sozinha.
    pub fn soltar(&mut self) {
        self.conjurador = None;
        if self.emissores.iter().any(|e| e.def.rs != Some(0)) {
            self.parar();
        }
    }

    pub fn sumir(&mut self, segundos: f32) {
        self.parar();
        let s = segundos.max(1e-3);
        self.fade = Some((s, s));
    }

    #[must_use]
    pub fn voando(&self) -> bool {
        matches!(self.lugar, Lugar::Voo(_)) && !self.chegou
    }

    /// Move para onde o efeito fica agora; falso se o ator sumiu.
    pub fn colocar(&mut self, cena: &dyn Cena, dt: f32) -> bool {
        match &mut self.lugar {
            Lugar::Fixo => true,
            Lugar::Voo(v) => {
                let alvo = cena.corpo(v.alvo).map(|c| c.centro());
                if !self.chegou && v.passo(dt, alvo) {
                    self.chegou = true;
                }
                self.pos = v.atual;
                self.giro = v.giro;
                true
            }
            Lugar::Acao {
                ator,
                metodo,
                flags,
                desloc,
                giro,
                nome,
            } => {
                let (ator, metodo, flags, desloc, giro) = (*ator, *metodo, *flags, *desloc, *giro);
                // Sem encaixe (`EAM_None`) o efeito fica onde nasceu.
                if metodo == EAM_NENHUM && self.idade > 0.0 {
                    return cena.corpo(ator).is_some();
                }
                let Some(c) = cena.corpo(ator) else {
                    return false;
                };
                let mut q = giro;
                let osso = osso_do_encaixe(cena, ator, &c, metodo, nome.as_deref());
                let mut p = match osso {
                    Some((p, qb)) => {
                        if flags & ABSOLUTO == 0 {
                            q = qb;
                        }
                        p
                    }
                    None => {
                        if flags & GIRO_DO_CORPO != 0 {
                            q = giro_do_ator(&c);
                        }
                        let mut p = c.centro();
                        if metodo == EAM_APELIDO {
                            p.y += c.altura;
                        }
                        p
                    }
                };
                if let Some(o) = desloc {
                    p += q * deslocamento(o, &c, flags & EM_UNIDADES != 0);
                }
                if metodo == EAM_APELIDO && osso.is_some() {
                    p.y += 8.0 * UU;
                }
                self.pos = p;
                self.giro = q;
                true
            }
            Lugar::Preso { ator, osso, desloc } => {
                let Some(c) = cena.corpo(*ator) else {
                    return false;
                };
                let no_osso = osso.as_deref().and_then(|n| cena.osso(*ator, n));
                let giro = Quat::from_rotation_y(c.giro);
                (self.pos, self.giro) = match no_osso {
                    Some((p, q)) => (p + q * *desloc, q),
                    // Sem o osso: meia altura; sem osso pedido: a partir dos pés.
                    None if osso.is_some() => (c.centro(), giro),
                    None => (c.pes + giro * *desloc, giro),
                };
                true
            }
            Lugar::Osso { ator, nome, giro } => match osso_nomeado(cena, *ator, nome) {
                Some((p, q)) => {
                    self.pos = p;
                    self.giro = q * Quat::from_rotation_y(*giro);
                    true
                }
                None => false,
            },
            &mut Lugar::Ponto { ator, cima, frente } => {
                let Some(c) = cena.corpo(ator) else {
                    return false;
                };
                let mut p = c.centro();
                p.y += cima * c.altura;
                if frente != 0.0 {
                    p += Vec3::new(c.giro.sin(), 0.0, c.giro.cos()) * (frente * c.raio);
                    self.giro = giro_do_ator(&c);
                }
                self.pos = p;
                true
            }
            &mut Lugar::Cabeca { ator } => {
                let vivo = cena.corpo(ator).is_some_and(|c| !c.morto);
                let Some((p, _)) = cena.osso(ator, "Bip01_head").filter(|_| vivo) else {
                    return false;
                };
                self.pos = p + Vec3::Y * (8.5 * UU);
                true
            }
            &mut Lugar::Ser {
                ator,
                alturas,
                acima,
            } => {
                let no_morto = self.no_morto;
                let Some(c) = cena.corpo(ator).filter(|c| no_morto || !c.morto) else {
                    return false;
                };
                self.pos = c.pes + Vec3::Y * (alturas * c.altura + acima);
                true
            }
        }
    }

    /// Falso quando acabou.
    pub fn atualizar(&mut self, dt: f32, cena: &dyn Cena) -> bool {
        self.idade += dt;
        let dt_particulas = dt.min(0.1);
        let preso = !matches!(self.lugar, Lugar::Voo(_)) && self.conjurador.is_none();
        if preso && self.um_tiro {
            if !self.parado
                && self.idade >= ALIMENTA_S
                && self.emissores.iter().any(|e| e.def.rs != Some(0))
            {
                self.parar();
            }
            if self.idade >= self.fim {
                return false;
            }
            if self.fim >= LONGO_S
                && self
                    .dono
                    .and_then(|d| cena.corpo(d))
                    .is_some_and(|c| c.morto)
            {
                return false;
            }
        }
        if self.vida_max > 0.0 && self.idade >= self.vida_max {
            return false;
        }
        if !self.colocar(cena, dt_particulas) {
            return false;
        }
        if let Some((resta, total)) = &mut self.fade {
            *resta -= dt;
            if *resta <= 0.0 {
                return false;
            }
            let f = *resta / *total;
            for e in &mut self.emissores {
                e.fade = f;
            }
        }
        let fim_do_raio = self.alvo_do_raio.and_then(|a| cena.corpo(a)).map(|c| {
            let l = self.giro.inverse() * (c.centro() - self.pos);
            [l.x / UU, -l.z / UU, l.y / UU]
        });
        let mut vivo = false;
        for e in &mut self.emissores {
            if e.def.bm.as_ref().is_some_and(|b| b.by == FIM_POR_ATOR) {
                e.ator_fim = fim_do_raio;
            }
            e.mover_dono(self.pos, self.giro, dt_particulas);
            vivo |= e.atualizar(dt_particulas);
        }
        if self.chegou {
            return false;
        }
        // O projétil vive até acertar, mesmo com as partículas gastas.
        vivo || self.voando() || (!self.um_tiro && !self.autodestroi && !self.parado)
    }

    /// Marca para o plano: metros da escala pelo tamanho.
    #[must_use]
    pub fn mult_da_acao(flags: u8, c: &Corpo) -> f32 {
        if flags & ESCALA_PELO_TAMANHO != 0 {
            c.raio / UU / 9.0
        } else {
            1.0
        }
    }
}

/// Soquetes do monstro, que não tem `Weapon_*_Bone` (`NPC_HAND_SOCKETS`).
const MAO_DIREITA_DO_MONSTRO: [&str; 5] = [
    "Weapon_R_Bone",
    "Sword_Bone",
    "Sword Bone",
    "Bow_Bone",
    "Bow Bone",
];
const MAO_ESQUERDA_DO_MONSTRO: [&str; 3] = ["Weapon_L_Bone", "Shield_Bone", "Shield Bone"];

/// O osso pedido pelo nome; no monstro sem ele, o da mesma mão.
fn osso_nomeado(cena: &dyn Cena, ator: i32, nome: &str) -> Option<(Vec3, Quat)> {
    cena.osso(ator, nome).or_else(|| {
        let reservas: &[&str] = match nome {
            "Weapon_R_Bone" => &MAO_DIREITA_DO_MONSTRO,
            "Weapon_L_Bone" => &MAO_ESQUERDA_DO_MONSTRO,
            _ => return None,
        };
        cena.corpo(ator).filter(|c| c.npc)?;
        reservas.iter().find_map(|n| cena.osso(ator, n))
    })
}

/// Nomes de osso por encaixe, os soquetes que o cliente anterior usa. `nome` é o da ação (encaixe 3).
pub fn osso_do_encaixe(
    cena: &dyn Cena,
    ator: i32,
    c: &Corpo,
    metodo: u8,
    nome: Option<&str>,
) -> Option<(Vec3, Quat)> {
    let nomes: &[&str] = match metodo {
        1 if c.npc => &MAO_DIREITA_DO_MONSTRO,
        2 if c.npc => &MAO_ESQUERDA_DO_MONSTRO,
        1 => &["Weapon_R_Bone"],
        2 => &["Weapon_L_Bone"],
        3 => return cena.osso(ator, nome?),
        EAM_APELIDO => &["Bip01_head"],
        6 => &["Bip01_R_Foot"],
        7 => &["Bip01_L_Foot"],
        _ => &[],
    };
    nomes.iter().find_map(|n| cena.osso(ator, n))
}

/// O encaixe pede um osso que o corpo não tem: o cliente anterior não desenha (`resolveActionAttachment`).
#[must_use]
pub fn encaixe_possivel(
    cena: &dyn Cena,
    ator: i32,
    c: &Corpo,
    metodo: u8,
    nome: Option<&str>,
) -> bool {
    match metodo {
        EAM_NENHUM | EAM_RASTRO => true,
        // Só o apelido `e_bone` tem coordenadas conhecidas.
        EAM_APELIDO if nome != Some("e_bone") => false,
        // Monstro sem mão ou sem cabeça conhecida: centro ou topo.
        1 | 2 | EAM_APELIDO if c.npc => true,
        1..=7 => osso_do_encaixe(cena, ator, c, metodo, nome).is_some(),
        _ => false,
    }
}
