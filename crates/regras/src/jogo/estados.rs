//! O que o servidor diz de cada ser além de onde está: montaria, efeitos, poses, lojas,
//! relações, grupo e mascotes. O desenho pergunta por aqui (`Jogo::estado`).
use super::Jogo;
use crate::corpo::{M, l2};
use crate::queda::{ALTURA_DA_QUEDA_L2, Arremesso, duracao_do_arremesso, ponto_do_arco};
use contratos::cena::Tipo;
pub use contratos::cena::{Anormal, Estado, Pose};
use glam::{DVec3, Vec3};
use rede::mensagem::{Medidor, Membro, Ponto, Queda as QuedaMsg, Servidor};
use std::collections::{HashMap, HashSet};

/// Montarias do Interlude.
pub const STRIDER: i32 = 1;
pub const WYVERN: i32 = 2;
/// Autoral: o clipe de pegar não informa a duração.
const PEGAR_S: f64 = 1.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TipoLoja {
    Venda,
    Compra,
    Manufatura,
}

/// Placa da loja particular; o título chega quando alguém abre a loja.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Placa {
    pub tipo: TipoLoja,
    pub titulo: String,
}

/// Barra do servidor (`SetupGauge`): `blue` conjuração, `cyan` fôlego debaixo d'água.
#[derive(Debug, Clone, PartialEq)]
pub struct Barra {
    pub cor: String,
    pub resta: f32,
    pub total: f32,
}

#[derive(Debug, Default)]
pub(super) struct Estados {
    montarias: HashMap<i32, (i32, i32)>,
    anormais: HashMap<i32, u32>,
    sociais: HashMap<i32, (i32, f64)>,
    pegando: HashMap<i32, f64>,
    pescando: HashMap<i32, Vec3>,
    fingindo: HashSet<i32>,
    lojas: HashMap<i32, Placa>,
    relacoes: HashMap<i32, i32>,
    pub cores: HashMap<i32, super::cores::Cores>,
    pub alvos_dos_outros: HashMap<i32, i32>,
    grupo: Vec<Membro>,
    posicoes: Vec<Ponto>,
    mascotes: Vec<i32>,
    duelo: bool,
    pub minha_loja: bool,
    /// (cor, fim, total) em segundos.
    barra: Option<(String, f64, f64)>,
    /// Recarga por habilidade: (fim, total) em segundos.
    recargas: HashMap<i32, (f64, f64)>,
    arremessos: HashMap<i32, Arremesso>,
    /// Tipo de animação de queda por item (`dropmesh.json`).
    pub animacoes: Option<HashMap<i32, i32>>,
}

impl Estados {
    /// Fim da sessão; a tabela de quedas fica.
    pub fn limpar(&mut self) {
        let animacoes = self.animacoes.take();
        *self = Self {
            animacoes,
            ..Self::default()
        };
    }

    pub fn esquecer(&mut self, id: i32) {
        self.montarias.remove(&id);
        self.anormais.remove(&id);
        self.sociais.remove(&id);
        self.pegando.remove(&id);
        self.pescando.remove(&id);
        self.fingindo.remove(&id);
        self.lojas.remove(&id);
        self.relacoes.remove(&id);
        self.cores.remove(&id);
        self.alvos_dos_outros.remove(&id);
        self.arremessos.remove(&id);
        self.mascotes.retain(|m| *m != id);
    }
}

fn tipo_de_loja(operate: i32) -> Option<TipoLoja> {
    match operate {
        1 | 8 => Some(TipoLoja::Venda),
        3 => Some(TipoLoja::Compra),
        5 => Some(TipoLoja::Manufatura),
        _ => None,
    }
}

impl Jogo {
    pub(super) fn abnormal(&mut self, id: i32, mascara: i32) {
        if mascara == 0 {
            self.estados.anormais.remove(&id);
        } else {
            self.estados.anormais.insert(id, mascara as u32);
        }
    }

    /// Montaria do `ride`, `addPlayer` ou `enterWorld`; só strider e wyvern.
    pub(super) fn montar(&mut self, id: i32, tipo: i32, npc_id: i32) {
        if tipo == 0 {
            self.estados.montarias.remove(&id);
        } else if (tipo == STRIDER || tipo == WYVERN) && npc_id > 0 {
            self.estados.montarias.insert(id, (tipo, npc_id));
        } else {
            return;
        }
        let voa = self
            .estados
            .montarias
            .get(&id)
            .is_some_and(|m| m.0 == WYVERN);
        if let Some(c) = self.seres.mudar(id) {
            c.voando = voa;
            c.chao_visto = None;
        }
    }

    pub(super) fn loja_de_jogador(&mut self, id: i32, operate: i32) {
        match tipo_de_loja(operate) {
            Some(tipo) => {
                let p = self.estados.lojas.entry(id).or_insert(Placa {
                    tipo,
                    titulo: String::new(),
                });
                p.tipo = tipo;
            }
            None => {
                self.estados.lojas.remove(&id);
            }
        }
    }

    pub(super) fn pescar(&mut self, id: i32, boia: Option<[i32; 3]>) {
        match boia {
            Some([x, y, z]) => {
                self.estados.pescando.insert(id, l2(x, y, z).as_vec3());
            }
            None => {
                self.estados.pescando.remove(&id);
            }
        }
    }

    pub(super) fn finge(&self, id: i32) -> bool {
        self.estados.fingindo.contains(&id)
    }

    pub(super) fn fingir_morte(&mut self, id: i32, sim: bool) {
        if sim {
            self.estados.fingindo.insert(id);
            if let Some(c) = self.seres.mudar(id) {
                c.parar_ordens();
                c.acao = None;
            }
        } else {
            self.estados.fingindo.remove(&id);
        }
    }

    /// Item no chão: arremessado por quem morreu ou só aparecido. Devolve onde ele está agora.
    pub(super) fn queda_nova(&mut self, q: &QuedaMsg, chao: DVec3, agora: f64) -> Vec3 {
        let fim = chao.as_vec3();
        let voa = |a: &HashMap<i32, i32>| matches!(a.get(&q.item_id), Some(1..=3));
        if !q.thrown || self.estados.animacoes.as_ref().is_some_and(|a| !voa(a)) {
            return fim;
        }
        let de = q.dropper_id.and_then(|id| self.seres.ver(id)).map_or_else(
            || fim + Vec3::Y * (ALTURA_DA_QUEDA_L2 * M) as f32,
            |c| (c.visto() + DVec3::Y * (c.meia_altura * M)).as_vec3(),
        );
        let duracao = duracao_do_arremesso(f64::from(de.distance(fim)) / M);
        if duracao <= 0.0 {
            return fim;
        }
        let a = Arremesso {
            de,
            ate: fim,
            comeco: agora,
            duracao,
        };
        self.estados.arremessos.insert(q.id, a);
        de
    }

    /// Itens em voo andam; emote e pegar acabam quando o ser se mexe.
    pub(super) fn passo_dos_estados(&mut self, agora: f64) {
        if !self.estados.arremessos.is_empty() {
            for q in &mut self.quedas {
                if let Some(a) = self.estados.arremessos.get(&q.id) {
                    let u = ((agora - a.comeco) / a.duracao) as f32;
                    q.pos = ponto_do_arco(a.de, a.ate, u);
                    if u >= 1.0 {
                        self.estados.arremessos.remove(&q.id);
                    }
                }
            }
        }
        let seres = &self.seres;
        self.estados.sociais.retain(|id, _| {
            seres
                .ver(*id)
                .is_some_and(|c| !c.morto && !c.em_movimento() && c.acao.is_none() && !c.sentado)
        });
        self.estados.pegando.retain(|_, ate| agora < *ate);
        if self.estados.barra.as_ref().is_some_and(|b| agora >= b.1) {
            self.estados.barra = None;
        }
    }

    fn barra_nova(&mut self, m: &Medidor, agora: f64) {
        let total = if m.max_time > 0 { m.max_time } else { m.time };
        if m.time <= 0 || total <= 0 {
            // Tempo zero apaga a barra da cor (saiu da água).
            if self.estados.barra.as_ref().is_some_and(|b| b.0 == m.color) {
                self.estados.barra = None;
            }
            return;
        }
        let fim = agora + f64::from(m.time.min(total)) / 1000.0;
        self.estados.barra = Some((m.color.clone(), fim, f64::from(total) / 1000.0));
    }

    /// Mensagens de estado; o movimento fica em `mensagens.rs`.
    pub(super) fn receber_estado(&mut self, m: &Servidor, agora: f64) {
        use Servidor as S;
        match m {
            S::PortaInfo(p) | S::PortaEstado(p) => {
                let e = crate::portas::EstadoPorta {
                    obj_id: p.obj_id,
                    fechada: p.closed,
                    dano: p.damage,
                    atacavel: p.auto_attackable,
                    hp: p.cur_hp,
                    hp_max: p.max_hp,
                    mostrar_hp: p.show_hp.unwrap_or(false),
                };
                self.portas
                    .receber(p.door_id, e, matches!(m, S::PortaInfo(_)));
            }
            S::Montar(r) => {
                let tipo = if r.riding { r.mount_type } else { 0 };
                self.montar(r.id, tipo, r.npc_id);
            }
            S::VeiculoInfo(v) | S::VeiculoParte(v) | S::VeiculoConfere(v) | S::VeiculoMarcha(v) => {
                self.veiculo(m, v)
            }
            S::Embarcou(p)
            | S::Desembarcou(p)
            | S::AndarNoBarco(p)
            | S::PararNoBarco(p)
            | S::ValidarNoBarco(p) => self.passageiro(m, p),
            S::ObjetoEstatico(o) => self.tronos.objeto(o),
            S::Cadeira(c) => self.tronos.sentar(c, agora),
            S::Inventario(i) => self.armas.inventario(&i.items),
            S::MudouInventario(i) => self.armas.mudou(&i.updated),
            S::Tremor(t) => {
                let distancia = self
                    .eu()
                    .map(|eu| f64::from(eu.x - t.x).hypot(f64::from(eu.y - t.y)));
                if let Some(d) = distancia.filter(|_| !self.menos_movimento) {
                    self.tremor
                        .terremoto(t.intensity, t.duration, d, self.celular);
                }
            }
            S::Medidor(g) => self.barra_nova(g, agora),
            S::Social(s) => {
                // 15 e 16 são efeitos (subir de nível, nobreza), não emotes.
                let emote = !matches!(s.action_id, 15 | 16);
                if emote {
                    self.emote(s.id, s.action_id);
                }
            }
            S::Voar(v) => self.voar(v, agora),
            S::Pegar(p) => self.pegar(p.id, p.item_obj_id, agora),
            S::LojaDeOutro(l) => {
                let tipo = if l.tipo == "buy" {
                    TipoLoja::Compra
                } else {
                    TipoLoja::Venda
                };
                let titulo = l.title.clone();
                self.estados.lojas.insert(l.id, Placa { tipo, titulo });
            }
            S::MinhaLoja(l) => self.minha_loja(l.open, &l.tipo),
            S::Relacao(r) => {
                self.cores_de(r.id).juntar(r.karma, r.pvp_flag);
                if r.relation == 0 {
                    self.estados.relacoes.remove(&r.id);
                } else {
                    self.estados.relacoes.insert(r.id, r.relation);
                }
            }
            S::AlvoDoOutro(a) => match a.target_id {
                Some(t) => {
                    self.estados.alvos_dos_outros.insert(a.id, t);
                }
                None => {
                    self.estados.alvos_dos_outros.remove(&a.id);
                }
            },
            S::Grupo(g) => {
                self.estados.grupo.clone_from(&g.members);
                if g.members.is_empty() {
                    self.estados.posicoes.clear();
                }
            }
            S::VidaDoGrupo(v) => {
                if let Some(m) = self.estados.grupo.iter_mut().find(|m| m.id == v.id) {
                    (m.hp, m.max_hp) = (v.hp, v.max_hp);
                }
            }
            S::PosicoesDoGrupo(p) => {
                let eu = self.eu.id;
                self.estados.posicoes.clear();
                self.estados
                    .posicoes
                    .extend(p.list.iter().filter(|m| Some(m.id) != eu).cloned());
            }
            S::Mascote(p) => {
                if !self.estados.mascotes.contains(&p.id) {
                    self.estados.mascotes.push(p.id);
                }
            }
            S::MascoteStatus(s) => {
                let v = self.vida.entry(s.id).or_default();
                v.0 = s.vida.hp.unwrap_or(v.0);
                v.1 = s.vida.max_hp.unwrap_or(v.1);
            }
            S::MascoteSaiu(p) => self.estados.mascotes.retain(|m| *m != p.id),
            S::PescaComeca(p) => {
                self.pescar(p.id, Some([p.x, p.y, p.z]));
                self.gesto_de_pesca(p.id, contratos::cena::Gesto::Atacando);
            }
            S::Mundo(m) => self.receber_mundo(m, agora),
            S::PescaFim(p) => self.pescar(p.id, None),
            S::Recargas(r) => {
                for s in &r.skills {
                    let total = s.reuse.unwrap_or(0.0);
                    let resta = s.remaining.unwrap_or(total);
                    if total > 0.0 && resta > 0.0 {
                        self.estados.recargas.insert(s.id, (agora + resta, total));
                    } else {
                        self.estados.recargas.remove(&s.id);
                    }
                }
            }
            S::DueloComeca => self.estados.duelo = true,
            S::DueloFim => self.estados.duelo = false,
            _ => {}
        }
    }

    pub(super) fn emote(&mut self, id: i32, acao: i32) {
        if self.seres.ver(id).is_some_and(|c| !c.morto) {
            self.estados.sociais.insert(id, (acao, self.agora));
        }
    }

    pub(super) fn colocar_placa(&mut self, id: i32, tipo: TipoLoja, titulo: &str) {
        let titulo = titulo.to_owned();
        self.estados.lojas.insert(id, Placa { tipo, titulo });
    }

    /// `getItem`: vira para o item e faz o gesto; o passeio até ele é do servidor.
    fn pegar(&mut self, id: i32, item: i32, agora: f64) {
        let item = self.quedas.iter().find(|q| q.id == item);
        let item = item.map(|q| q.pos.as_dvec3());
        let Some(c) = self.seres.mudar(id).filter(|c| !c.morto) else {
            return;
        };
        if let Some(i) = item {
            let (dx, dz) = (i.x - c.pos.x, i.z - c.pos.z);
            if dx != 0.0 || dz != 0.0 {
                c.giro_desejado = Some(dx.atan2(dz));
            }
        }
        self.estados.pegando.insert(id, agora + PEGAR_S);
    }

    fn minha_loja(&mut self, aberta: bool, tipo: &str) {
        self.estados.minha_loja = aberta;
        let Some(id) = self.eu.id else { return };
        if !aberta {
            self.estados.lojas.remove(&id);
            return;
        }
        let tipo = match tipo {
            "buy" => TipoLoja::Compra,
            "craft" => TipoLoja::Manufatura,
            _ => TipoLoja::Venda,
        };
        let titulo = String::new();
        self.estados.lojas.insert(id, Placa { tipo, titulo });
        if let Some(c) = self.seres.mudar(id) {
            c.sentado = true;
            c.parar_ordens();
        }
    }

    /// Estado extra do ser, para o desenho.
    #[must_use]
    pub fn estado(&self, id: i32) -> Estado {
        let Some(c) = self.seres.ver(id) else {
            return Estado::default();
        };
        let e = &self.estados;
        let desde = |t: f64| (self.agora - t).max(0.0) as f32;
        let pose = if e.fingindo.contains(&id) {
            Pose::FingindoMorte
        } else if let Some(boia) = e.pescando.get(&id) {
            Pose::Pescando(*boia)
        } else if let Some(ate) = e.pegando.get(&id) {
            Pose::Pegando(desde(*ate - PEGAR_S))
        } else if let Some((acao, t)) = e.sociais.get(&id) {
            Pose::Social(*acao, desde(*t))
        } else {
            Pose::Normal
        };
        let anormal = e.anormais.get(&id).copied().filter(|_| !c.morto);
        Estado {
            montaria: e.montarias.get(&id).copied(),
            anormal: Anormal(anormal.unwrap_or(0)),
            pose,
            nadando: c.nadando,
            voando: c.voando,
            embarcado: c.embarcado,
            inclinacao: (c.inclinacao.0 as f32, c.inclinacao.1 as f32),
            nome_escondido: c.vista.nome_escondido,
        }
    }

    #[must_use]
    pub fn placa(&self, id: i32) -> Option<&Placa> {
        self.estados.lojas.get(&id)
    }

    /// Seres com loja aberta, para as placas.
    pub fn placas(&self) -> impl Iterator<Item = (i32, &Placa)> {
        self.estados.lojas.iter().map(|(id, p)| (*id, p))
    }

    /// Ícones de cerco e guerra ao lado do nome.
    #[must_use]
    pub fn icones_de_relacao(&self, id: i32) -> &'static [&'static str] {
        crate::relacao::icones(self.estados.relacoes.get(&id).copied().unwrap_or(0))
    }

    #[must_use]
    pub fn grupo(&self) -> &[Membro] {
        &self.estados.grupo
    }

    /// Posições dos membros do grupo (L2), para radar e mapa.
    #[must_use]
    pub fn posicoes_do_grupo(&self) -> &[Ponto] {
        &self.estados.posicoes
    }

    /// Meus mascotes e invocações (ids de `addNpc`).
    #[must_use]
    pub fn mascotes(&self) -> &[i32] {
        &self.estados.mascotes
    }

    #[must_use]
    pub fn em_duelo(&self) -> bool {
        self.estados.duelo
    }

    /// A barra do servidor em curso (conjuração ou fôlego).
    #[must_use]
    pub fn barra(&self) -> Option<Barra> {
        let (cor, fim, total) = self.estados.barra.as_ref()?;
        let resta = fim - self.agora;
        (resta > 0.0).then(|| Barra {
            cor: cor.clone(),
            resta: resta as f32,
            total: *total as f32,
        })
    }

    /// Recarga de uma habilidade: (resta, total) em segundos.
    #[must_use]
    pub fn recarga(&self, skill_id: i32) -> Option<(f32, f32)> {
        let (fim, total) = self.estados.recargas.get(&skill_id)?;
        let resta = fim - self.agora;
        (resta > 0.0).then_some((resta as f32, *total as f32))
    }

    pub(super) fn e_personagem(&self, id: i32) -> bool {
        self.seres.ver(id).is_some_and(|c| c.tipo != Tipo::Npc)
    }
}
