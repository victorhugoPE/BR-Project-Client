//! A linha do tempo de uma magia: conjurar, soltar, voar e acertar (`skills.js` + `skillvfx*.js`).
use crate::cena::{Cena, Corpo};
use crate::efeito::{EAM_NENHUM, Efeito, Lugar, encaixe_possivel};
use crate::flecha::{AoChegar, Flecha};
use crate::motor::{Marco, Motor, Pendente, Tarefa};
use crate::plano::{self, Legado, Plano};
use crate::tabelas::{Acao, Situacao};
use crate::voo::{Voo, mirando};
use glam::{Quat, Vec3};
use serde_json::Value;
use std::f32::consts::FRAC_PI_2;
use std::sync::Arc;

mod cubo;
pub(crate) use cubo::GolpeDoCubico;

const NO_ALVO: u8 = 1;
const TODOS_OS_ALVOS: u8 = 2;
const LANCAMENTO_TARDIO_S: f64 = 1.5;
/// No plano, a flecha não é classe de efeito: é o `NArrow`.
const CLASSE_DA_FLECHA: &str = "s_u003_d";
/// `SkillEffectUnionDDTarget`.
const ESTILO_UNIAO: i64 = 12;
/// O meio da magia não encurta com a velocidade de conjuração (`skills.js`).
const ESTILO_SEM_RITMO: i64 = 13;

fn e_flecha(e: &Value) -> bool {
    e["cls"] == CLASSE_DA_FLECHA
}

#[derive(Debug, Clone)]
pub(crate) struct Conjuracao {
    id: u32,
    nivel: u32,
    alvo: i32,
    canal: Option<(f64, f32)>,
    tiro_em: f64,
    alvos: Vec<i32>,
    disparada: bool,
}

/// Uma ação da tabela esperando a sua hora.
#[derive(Debug, Clone)]
pub(crate) struct Notificacao {
    acao: Acao,
    origem: i32,
    alvo: i32,
    conjurador: Option<i32>,
    tiro: f32,
    vida: Option<f32>,
    giro: Option<Quat>,
    raio_volta: bool,
}

/// Um tiro no ar esperando para explodir.
#[derive(Debug, Clone)]
pub(crate) struct Lancamento {
    numero: u32,
    id: u32,
    nivel: u32,
    conjurador: i32,
    alvo: i32,
    alvos: Vec<i32>,
    explosao: Vec<Acao>,
    nativa: Vec<Value>,
    explodiu: bool,
}

pub(crate) fn giro_do_ator(c: &Corpo) -> Quat {
    Quat::from_rotation_y(c.giro - FRAC_PI_2)
}

/// Sem giro próprio, o efeito olha de quem faz para quem recebe.
pub(crate) fn giro_do_par(cena: &dyn Cena, origem: i32, alvo: i32) -> Quat {
    let Some(a) = cena.corpo(origem) else {
        return Quat::IDENTITY;
    };
    match cena.corpo(alvo) {
        Some(b) if b.centro().distance(a.centro()) >= 1e-4 => mirando(b.centro() - a.centro()),
        _ => giro_do_ator(&a),
    }
}

fn voadora(nome: Option<&str>, velocidade: Option<[f32; 2]>) -> bool {
    velocidade.is_some() || nome.is_some_and(|n| n.ends_with("_fl"))
}

/// A cúpula de Volcano, Cyclone, Raging Waves e Gehenna é do NPC invisível do ponto marcado
/// (`skill_dummy_01_a` em `npceffects.json`). No conjurador, onde a tabela a põe sem confirmar,
/// cobria meia tela por 5 minutos.
fn do_ponto_no_chao(e: &serde_json::Value) -> bool {
    e["cls"].as_str().is_some_and(|c| c.starts_with("s_u808_"))
}

impl Motor {
    pub(crate) fn conjurar(
        &mut self,
        cena: &dyn Cena,
        quem: i32,
        alvo: i32,
        id: u32,
        nivel: u32,
        duracao: f32,
    ) {
        if self.e_tiro(id) {
            self.clarao_de_tiro(cena, quem, id);
            return;
        }
        let Some(corpo) = cena.corpo(quem) else {
            return;
        };
        if self.golpe_do_cubico(cena, quem, alvo, id, nivel) {
            return;
        }
        let estilo = self.tabelas.estilo(id, nivel);
        if estilo == Some(0) {
            self.imediato(cena, quem, alvo, id, nivel);
            return;
        }
        self.cancelar(quem);
        let voo = match self.tabelas.magia(id, nivel) {
            Situacao::Objeto(o) => Some(plano::tempo_de_voo(estilo, o.f)),
            _ => None,
        };
        let tiro = (duracao - plano::antecedencia(estilo, voo)).max(0.0);
        let ritmo = if estilo == Some(ESTILO_SEM_RITMO) {
            1.0
        } else {
            cena.ritmo_de_conjuracao(quem)
        };
        let canal = self
            .canaliza(id, nivel)
            .then(|| plano::canal(tiro, ritmo))
            .flatten();
        let c = Conjuracao {
            id,
            nivel,
            alvo,
            canal: canal.map(|(em, vida)| (self.agora + f64::from(em), vida)),
            tiro_em: self.agora + f64::from(tiro),
            alvos: Vec::new(),
            disparada: false,
        };
        self.casts.push((quem, c));
        match self.tabelas.magia(id, nivel) {
            Situacao::Objeto(o) => {
                for acao in o.c.clone() {
                    let n = Notificacao {
                        conjurador: Some(quem),
                        tiro,
                        ..Notificacao::de(acao, quem, alvo)
                    };
                    self.notificar(cena, n);
                }
            }
            Situacao::Nativa => {
                if let Some(l) = self.legado(id, nivel) {
                    // O `AttackPreShot` já mostra a flecha no arco; ela sai no tiro.
                    if l.antes.iter().any(e_flecha)
                        && let Some(f) =
                            Flecha::nova(cena, self.agora, (quem, alvo), 0.0, Some(tiro))
                    {
                        self.por_flecha(f);
                    }
                    for e in l.init {
                        self.nativo(
                            cena,
                            &e,
                            quem,
                            alvo,
                            Fase::Inicio {
                                tiro,
                                morto: corpo.morto,
                            },
                        );
                    }
                }
            }
            Situacao::Sem => {}
        }
    }

    fn e_tiro(&self, id: u32) -> bool {
        self.tabelas.tiros["shots"].get(id.to_string()).is_some()
    }

    fn legado(&self, id: u32, nivel: u32) -> Option<Legado> {
        match plano::plano(
            &self.tabelas.nativo,
            self.tabelas.estilo(id, nivel),
            id,
            nivel,
        ) {
            Some(Plano::Legado(l)) => Some(l),
            _ => None,
        }
    }

    fn canaliza(&self, id: u32, nivel: u32) -> bool {
        match self.tabelas.magia(id, nivel) {
            Situacao::Objeto(o) => !o.h.is_empty(),
            Situacao::Nativa => self.legado(id, nivel).is_some_and(|l| !l.canal.is_empty()),
            Situacao::Sem => false,
        }
    }

    /// Sem animação de conjuração (itens, poções, pergaminhos): toca na hora.
    fn imediato(&mut self, cena: &dyn Cena, quem: i32, alvo: i32, id: u32, nivel: u32) {
        match self.tabelas.magia(id, nivel) {
            Situacao::Objeto(o) => {
                for acao in o.c.clone() {
                    self.notificar(cena, Notificacao::de(acao, quem, alvo));
                }
            }
            Situacao::Nativa => {
                if let Some(Plano::Imediato(l)) =
                    plano::plano(&self.tabelas.nativo, Some(0), id, nivel)
                {
                    for e in l {
                        self.nativo(cena, &e, quem, alvo, Fase::Solta);
                    }
                }
            }
            Situacao::Sem => {}
        }
    }

    /// O clarão de soulshot/spiritshot nas mãos (`planShotFlash`).
    fn clarao_de_tiro(&mut self, cena: &dyn Cena, quem: i32, id: u32) {
        self.marcos.push(Marco::Tiro {
            conjurador: quem,
            id,
            nivel: 1,
        });
        let Some(c) = cena.corpo(quem) else { return };
        let t = &self.tabelas.tiros;
        let tiro = &t["shots"][id.to_string()];
        let (Some(tipo), Some(grau)) = (tiro["kind"].as_str(), tiro["grade"].as_u64()) else {
            return;
        };
        let Some(linha) = t["effects"][tipo]
            .as_array()
            .and_then(|l| l.iter().find(|r| r["grade"].as_u64() == Some(grau)))
        else {
            return;
        };
        const ARMAS: [&str; 8] = [
            "HAND", "1HS", "2HS", "DUAL", "POLE", "BOW", "THROW", "DUALFIST",
        ];
        let maos = &t["hands"][ARMAS[usize::from(c.arma).min(7)]];
        let ocupadas = [
            ("lh", c.escudo || c.arma == 5, "Weapon_L_Bone"),
            ("rh", c.arma != 0, "Weapon_R_Bone"),
        ];
        let mut tocar = Vec::new();
        for (mao, ocupada, osso) in ocupadas {
            let Some(v @ (0 | 1)) = maos[mao].as_i64() else {
                continue;
            };
            if !ocupada {
                continue;
            }
            let varetas = v == 1;
            let Some(classe) = linha[if varetas { "sticks" } else { "books" }].as_str() else {
                continue;
            };
            let guinada = if mao == "lh" && !varetas {
                FRAC_PI_2
            } else {
                0.0
            };
            tocar.push((
                classe.rsplit('.').next().unwrap_or(classe).to_owned(),
                osso,
                guinada,
                varetas,
            ));
        }
        for (classe, osso, guinada, varetas) in tocar {
            let lugar = Lugar::Osso {
                ator: quem,
                nome: osso.to_owned(),
                giro: guinada,
            };
            let Some(mut e) = self.montar(&classe, lugar, 1.0) else {
                continue;
            };
            if varetas {
                // O comprimento da arma vai para a velocidade X dos dois primeiros emissores.
                for p in e.emissores.iter_mut().take(2) {
                    let mut d = (*p.def).clone();
                    let v = d.v.unwrap_or_default();
                    d.v = Some([[30.0, 30.0], v[1], v[2]]);
                    p.def = Arc::new(d);
                }
            }
            e.dono = Some(quem);
            if e.colocar(cena, 0.0) {
                self.por(e);
            }
        }
    }

    /// `MagicSkillLaunched`: um pacote por alvo.
    pub(crate) fn associar(&mut self, cena: &dyn Cena, quem: i32, alvo: i32, id: u32) {
        let Some((_, c)) = self
            .casts
            .iter_mut()
            .find(|(q, c)| *q == quem && c.id == id)
        else {
            return;
        };
        let repetido = c.alvos.contains(&alvo);
        let uniao = self.tabelas.estilo(id, c.nivel) == Some(ESTILO_UNIAO);
        // Na magia de chão cada pulso lança de novo (`SkillEffectUnionDDTarget`).
        if (repetido && !uniao) || cena.corpo(alvo).is_none() {
            return;
        }
        if !repetido {
            c.alvos.push(alvo);
        }
        let (nivel, disparada, principal) = (c.nivel, c.disparada, c.alvo);
        if uniao {
            if matches!(self.tabelas.magia(id, nivel), Situacao::Nativa) {
                let efeitos = self.legado(id, nivel).map(|l| l.uniao).unwrap_or_default();
                if repetido {
                    // O pulso novo troca o anterior: não acumula no celular.
                    self.efeitos.retain(|x| {
                        x.dono != Some(alvo) || !efeitos.iter().any(|e| e["cls"] == x.nome.as_str())
                    });
                }
                for mut e in efeitos {
                    e["on"] = "target".into();
                    self.nativo(cena, &e, quem, alvo, Fase::Solta);
                }
            }
        } else if disparada && alvo != principal {
            self.alvo_tardio(cena, quem, alvo, id, nivel);
        }
    }

    /// Depois do tiro só se repetem as ações de vários alvos (`addTarget`).
    fn alvo_tardio(&mut self, cena: &dyn Cena, quem: i32, alvo: i32, id: u32, nivel: u32) {
        match self.tabelas.magia(id, nivel) {
            Situacao::Objeto(o) => {
                let tiro = o.s.clone();
                for a in tiro.iter().filter(|a| a.g & TODOS_OS_ALVOS != 0) {
                    let voa = a.g & NO_ALVO == 0
                        && voadora(None, self.tabelas.fx(a.f).and_then(|f| f.velocidade));
                    if !voa {
                        self.notificar(cena, Notificacao::de(a.clone(), quem, alvo));
                    }
                }
            }
            Situacao::Nativa => {
                let Some(l) = self.legado(id, nivel) else {
                    return;
                };
                for e in l.antes.iter().chain(&l.tiro) {
                    if e["on"] != "projectile" && plano::colocacao(e, false).no_alvo {
                        self.nativo(cena, e, quem, alvo, Fase::Tiro);
                    }
                }
            }
            Situacao::Sem => {}
        }
        // A explosão que ainda não aconteceu alcança o novo alvo.
        if let Some(l) = self
            .lancamentos
            .iter_mut()
            .find(|l| l.conjurador == quem && l.id == id && !l.alvos.contains(&alvo))
        {
            l.alvos.push(alvo);
        }
    }

    /// Cancelamento, morte ou saída: as auras somem na hora.
    pub(crate) fn cancelar(&mut self, quem: i32) {
        self.casts.retain(|(q, _)| *q != quem);
        self.pendentes.retain(|p| p.de != Some(quem));
        self.efeitos.retain(|e| e.conjurador != Some(quem));
        let agora = self.agora;
        self.flechas
            .retain(|f| f.conjurador != Some(quem) || f.solta(agora));
    }

    /// Tiro vencido sem quadros não sai; o meio da magia ainda no ar segue pelo que falta.
    pub(crate) fn descartar_conjuracoes(&mut self) {
        self.descartar_golpes_do_cubico();
        let agora = self.agora;
        let vencidas: Vec<i32> = self
            .casts
            .iter()
            .filter(|(_, c)| !c.disparada && c.tiro_em <= agora)
            .map(|(q, _)| *q)
            .collect();
        for quem in vencidas {
            self.cancelar(quem);
        }
        for (_, c) in &mut self.casts {
            if let Some((em, vida)) = c.canal
                && em <= agora
            {
                let resta = (em - agora) as f32 + vida;
                c.canal = (resta > 0.0).then_some((em, resta));
            }
        }
    }

    pub(crate) fn descartar_lancamentos(&mut self, numeros: &[u32]) {
        self.lancamentos.retain(|l| !numeros.contains(&l.numero));
    }

    pub(crate) fn andar_conjuracoes(&mut self, cena: &dyn Cena) {
        let agora = self.agora;
        let mut i = 0;
        while i < self.casts.len() {
            let (quem, c) = (self.casts[i].0, &mut self.casts[i].1);
            if c.disparada {
                if agora > c.tiro_em + LANCAMENTO_TARDIO_S {
                    self.casts.remove(i);
                } else {
                    i += 1;
                }
                continue;
            }
            if cena.corpo(quem).is_none_or(|x| x.morto) {
                self.cancelar(quem);
                continue;
            }
            let canal = c.canal.filter(|(em, _)| agora >= *em);
            if canal.is_some() {
                c.canal = None;
            }
            let disparar = agora >= c.tiro_em;
            c.disparada |= disparar;
            if canal.is_none() && !disparar {
                i += 1;
                continue;
            }
            let copia = c.clone();
            if let Some((_, vida)) = canal {
                self.canalizar(cena, quem, &copia, vida);
            }
            if disparar {
                self.disparar(cena, quem, &copia);
            }
            i += 1;
        }
    }

    fn canalizar(&mut self, cena: &dyn Cena, quem: i32, c: &Conjuracao, vida: f32) {
        match self.tabelas.magia(c.id, c.nivel) {
            Situacao::Objeto(o) => {
                for acao in o.h.clone() {
                    let mut n = Notificacao::de(acao, quem, c.alvo);
                    (n.conjurador, n.vida, n.raio_volta) = (Some(quem), Some(vida), true);
                    self.notificar(cena, n);
                }
            }
            Situacao::Nativa => {
                for e in self
                    .legado(c.id, c.nivel)
                    .map(|l| l.canal)
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|e| !do_ponto_no_chao(e))
                {
                    self.nativo(cena, &e, quem, c.alvo, Fase::Canal { vida });
                }
            }
            Situacao::Sem => {}
        }
    }

    fn disparar(&mut self, cena: &dyn Cena, quem: i32, c: &Conjuracao) {
        for e in self
            .efeitos
            .iter_mut()
            .filter(|e| e.conjurador == Some(quem))
        {
            e.soltar();
        }
        self.pendentes.retain(|p| p.de != Some(quem));
        self.marcos.push(Marco::Tiro {
            conjurador: quem,
            id: c.id,
            nivel: c.nivel,
        });
        let alvos = if c.alvos.is_empty() {
            vec![c.alvo]
        } else {
            c.alvos.clone()
        };
        self.serie = self.serie.wrapping_add(1);
        let numero = self.serie;
        let mut l = Lancamento {
            numero,
            id: c.id,
            nivel: c.nivel,
            conjurador: quem,
            alvo: c.alvo,
            alvos: alvos.clone(),
            explosao: Vec::new(),
            nativa: Vec::new(),
            explodiu: false,
        };
        let mut voando = false;
        let estilo = self.tabelas.estilo(c.id, c.nivel);
        match self.tabelas.magia(c.id, c.nivel) {
            Situacao::Objeto(o) => {
                let (tiro, voo) = (o.s.clone(), plano::tempo_de_voo(estilo, o.f));
                l.explosao = o.x.clone();
                self.lancamentos.push(l);
                for a in &tiro {
                    let para: &[i32] = if a.g & TODOS_OS_ALVOS != 0 {
                        &alvos
                    } else {
                        std::slice::from_ref(&c.alvo)
                    };
                    for &t in para {
                        let fx = self.tabelas.fx(a.f);
                        let voa =
                            a.g & NO_ALVO == 0 && voadora(None, fx.and_then(|f| f.velocidade));
                        if voa {
                            voando |= self.atirar(cena, a, quem, t, voo, numero);
                        } else {
                            self.notificar(cena, Notificacao::de(a.clone(), quem, t));
                        }
                    }
                }
                if !voando {
                    if voo > 0.0 {
                        let em = self.agora + f64::from(voo);
                        self.pendentes.push(Pendente {
                            em,
                            de: None,
                            tarefa: Tarefa::Explodir(numero),
                        });
                    } else {
                        self.explodir(cena, numero, None);
                    }
                }
            }
            Situacao::Nativa => {
                let Some(plano) = self.legado(c.id, c.nivel) else {
                    return;
                };
                l.nativa = plano.explosao;
                self.lancamentos.push(l);
                for e in plano.antes.iter().chain(&plano.tiro) {
                    if e_flecha(e) {
                        continue;
                    }
                    if e["on"] == "projectile" {
                        voando |= self.atirar_nativo(cena, e, quem, c.alvo, numero);
                        continue;
                    }
                    if plano::colocacao(e, false).no_alvo {
                        for &t in &alvos {
                            self.nativo(cena, e, quem, t, Fase::Tiro);
                        }
                    } else {
                        self.nativo(cena, e, quem, c.alvo, Fase::Tiro);
                    }
                }
                // A chegada da flecha é a explosão.
                if let Some(f) = self
                    .flechas
                    .iter_mut()
                    .find(|f| f.conjurador == Some(quem) && f.ao_chegar == AoChegar::Nada)
                {
                    f.ao_chegar = AoChegar::Explodir(numero);
                    voando = true;
                }
                if !voando {
                    self.explodir(cena, numero, None);
                }
            }
            Situacao::Sem => {
                self.lancamentos.push(l);
                self.explodir(cena, numero, None);
            }
        }
    }

    pub(crate) fn explodir(&mut self, cena: &dyn Cena, numero: u32, giro: Option<Quat>) {
        let Some(i) = self
            .lancamentos
            .iter()
            .position(|l| l.numero == numero && !l.explodiu)
        else {
            return;
        };
        let l = self.lancamentos.remove(i);
        let giro = giro.unwrap_or_else(|| giro_do_par(cena, l.conjurador, l.alvo));
        for a in &l.explosao {
            let para: &[i32] = if a.g & TODOS_OS_ALVOS != 0 {
                &l.alvos
            } else {
                std::slice::from_ref(&l.alvo)
            };
            for &t in para {
                let mut n = Notificacao::de(a.clone(), l.conjurador, t);
                n.giro = Some(giro);
                self.notificar(cena, n);
            }
        }
        for e in &l.nativa {
            if plano::colocacao(e, true).no_alvo {
                for &t in &l.alvos {
                    self.nativo(cena, e, l.conjurador, t, Fase::Explosao { giro });
                }
            } else {
                self.nativo(cena, e, l.conjurador, l.alvo, Fase::Explosao { giro });
            }
        }
        if let Some(c) = cena.corpo(l.alvo) {
            self.marcos.push(Marco::Impacto {
                id: l.id,
                nivel: l.nivel,
                onde: c.centro(),
            });
        }
    }

    fn atirar(
        &mut self,
        cena: &dyn Cena,
        a: &Acao,
        quem: i32,
        alvo: i32,
        tempo: f32,
        numero: u32,
    ) -> bool {
        let (Some(de), Some(para), Some(fx)) =
            (cena.corpo(quem), cena.corpo(alvo), self.tabelas.fx(a.f))
        else {
            return false;
        };
        let mut origem = de.centro();
        if let Some(o) = a.o {
            let q = if a.g & 8 != 0 {
                giro_do_ator(&de)
            } else {
                giro_do_par(cena, quem, alvo)
            };
            origem += q * Vec3::new(o[0] * de.raio, o[2] * de.altura, -o[1] * 0.01);
        }
        let v = fx.velocidade;
        let voo = Voo::novo(
            origem,
            alvo,
            para.centro(),
            v.map(|v| v[0]),
            v.map(|v| v[1]),
            tempo,
        );
        let mut e = Efeito::novo(
            format!("fx{}", a.f),
            &fx.emissores,
            self.semente(),
            Lugar::Voo(voo),
        );
        e.ajustar(Efeito::mult_da_acao(a.g, &de), None);
        e.lancamento = Some(numero);
        e.alvo_do_raio = Some(alvo);
        e.dono = Some(quem);
        (e.pos, e.giro) = (voo.atual, voo.giro);
        self.por(e);
        true
    }

    fn notificar(&mut self, cena: &dyn Cena, n: Notificacao) {
        let espera = n.acao.d;
        if espera > 0.0 {
            let em = self.agora + f64::from(espera);
            let de = n.conjurador;
            self.pendentes.push(Pendente {
                em,
                de,
                tarefa: Tarefa::Acao(Box::new(n)),
            });
        } else {
            self.acionar(cena, n);
        }
    }

    pub(crate) fn acionar(&mut self, cena: &dyn Cena, n: Notificacao) {
        let a = &n.acao;
        let ator = if a.g & NO_ALVO != 0 { n.alvo } else { n.origem };
        let (Some(c), Some(fx)) = (cena.corpo(ator), self.tabelas.fx(a.f)) else {
            return;
        };
        let metodo = a.at;
        if metodo != EAM_NENHUM && !encaixe_possivel(cena, ator, &c, metodo, a.b.as_deref()) {
            return;
        }
        let giro = n
            .giro
            .unwrap_or_else(|| giro_do_par(cena, n.origem, n.alvo));
        let vida = if n.tiro > 0.0 {
            Some(if a.d > 0.0 {
                n.tiro - a.d
            } else {
                n.tiro + 0.2
            })
        } else {
            n.vida
        };
        let lugar = Lugar::Acao {
            ator,
            metodo,
            flags: a.g,
            desloc: a.o,
            giro,
            nome: a.b.clone().filter(|_| metodo == 3),
        };
        let mut e = Efeito::novo(format!("fx{}", a.f), &fx.emissores, self.semente(), lugar);
        e.ajustar(Efeito::mult_da_acao(a.g, &c), vida);
        e.conjurador = n.conjurador;
        e.alvo_do_raio = Some(if n.raio_volta { n.origem } else { n.alvo });
        e.dono = Some(ator);
        if e.colocar(cena, 0.0) {
            self.por(e);
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum Fase {
    Inicio { tiro: f32, morto: bool },
    Canal { vida: f32 },
    Tiro,
    Solta,
    Explosao { giro: Quat },
}

impl Notificacao {
    fn de(acao: Acao, origem: i32, alvo: i32) -> Self {
        Self {
            acao,
            origem,
            alvo,
            conjurador: None,
            tiro: 0.0,
            vida: None,
            giro: None,
            raio_volta: false,
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_cupula_do_volcano_nao_fica_no_conjurador() {
        assert!(do_ponto_no_chao(
            &json!({"cls": "s_u808_red_a", "on": "caster"})
        ));
        assert!(!do_ponto_no_chao(&json!({"cls": "s_u807_mage_ca"})));
        assert!(!do_ponto_no_chao(&json!({})));
    }
}
