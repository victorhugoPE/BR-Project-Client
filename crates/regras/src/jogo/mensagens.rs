//! O que cada mensagem do gateway faz no mundo (cliente anterior `app/world-events.js`,
//! `app/combat-events.js`, `combat.js`, `entities.js`). Sem cena: o chão desenhado
//! entra no passo seguinte, que reassenta quem acabou de chegar.
use super::{Aparencia, Jogo, Orfa, Queda};
use crate::cenario::SemCena;
use crate::corpo::{Corpo, Golpe, M, Piso, SNAP_M, giro_do_rumo, l2};
use contratos::cena::{Gesto, Tipo};
use contratos::medidas::LADO_DO_MAPA;
use glam::DVec3;
use rede::mensagem::{Ataque, AtePeao, Jogador, Npc, Personagem, Posicao, Recebida, Servidor};

const ORFA_S: f64 = 3.0;
const ATRAS_NO_CENTRO_M: f32 = 1.7;
const ORFAS_MAX: usize = 256;
const ENGAJADO_S: f64 = 10.0;

impl Jogo {
    /// Aplica uma mensagem já interpretada; `Recebida` que não é do mundo não faz nada.
    pub fn receber_recebida(&mut self, r: &Recebida, agora: f64) {
        if let Recebida::Mensagem(m) = r {
            self.receber(m, agora);
        }
    }

    pub fn receber(&mut self, m: &Servidor, agora: f64) {
        self.agora = agora;
        // Hora da ordem: um quadro atrasado não adianta o que acabou de chegar.
        let ordenado = match m {
            Servidor::Andar(a) => Some(a.id),
            Servidor::AndarAtePeao(a) => Some(a.id),
            Servidor::Parar(p) | Servidor::Validar(p) => Some(p.id),
            _ => None,
        };
        if let Some(c) = ordenado.and_then(|id| self.seres.mudar(id)) {
            c.ordem_em = agora;
        }
        self.interrompe(m);
        use Servidor as S;
        match m {
            S::EntrarNoMundo(p) => self.entrar(p),
            S::Ficha(f) => {
                self.eu.time = f.team;
                if let (Some(id), Some(a)) = (self.eu.id, f.abnormal) {
                    self.abnormal(id, a);
                }
                if let Some(c) = self.eu.id.and_then(|id| self.seres.mudar(id)) {
                    c.aplicar_marcha(&f.marcha);
                }
                if let Some(id) = self.eu.id {
                    let c = self.cores_de(id);
                    c.juntar(f.karma, f.pvp_flag);
                    c.nome = f.name_color.or(c.nome);
                    c.titulo = f.title_color.or(c.titulo);
                }
            }
            S::MeuStatus(v) => {
                if let (Some(id), Some(hp), Some(max)) = (self.eu.id, v.hp, v.max_hp) {
                    self.vida.insert(id, (hp, max));
                }
                self.eu.nivel = v.level.unwrap_or(self.eu.nivel);
            }
            S::Status(s) => {
                let v = self.vida.entry(s.id).or_default();
                v.0 = s.vida.hp.unwrap_or(v.0);
                v.1 = s.vida.max_hp.unwrap_or(v.1);
            }
            S::Npc(n) => self.npc(n, agora),
            S::Jogador(j) => self.jogador(j, agora),
            S::Queda(q) => {
                if self.seres.ver(q.id).is_none() && self.quedas.iter().all(|d| d.id != q.id) {
                    let mut pos = l2(q.x, q.y, q.z);
                    pos.y = self
                        .piso(&SemCena)
                        .altura(pos.x, pos.z, pos.y)
                        .unwrap_or(pos.y);
                    let pos = self.queda_nova(q, pos, agora);
                    self.quedas.push(Queda {
                        id: q.id,
                        item_id: q.item_id,
                        quantidade: q.count,
                        pos,
                    });
                }
            }
            S::Remover(r) => self.remover(r.id),
            S::Andar(a) => {
                if Some(a.id) == self.eu.id {
                    self.meu_andar(a);
                } else if self.seres.ver(a.id).is_some() {
                    self.no_corpo(a.id, |c, p| c.ordem_de_andar(a, p));
                    if let Some(c) = self.seres.mudar(a.id) {
                        c.chao_visto = None;
                    }
                } else {
                    self.guardar_orfa(a.id, Orfa::Andar(a.clone()), agora);
                }
            }
            S::AndarAtePeao(a) => self.ate_peao(a, agora),
            S::Parar(p) => self.parar(p),
            S::Validar(p) => {
                let Some(ponto) = crate::corpo::Corpo::ponto_de(p) else {
                    return;
                };
                if Some(p.id) == self.eu.id {
                    self.meu_validar(p, ponto);
                } else {
                    self.no_corpo(p.id, |c, piso| c.conferir(ponto, piso));
                }
            }
            S::Teleporte(p) => self.teleporte(p),
            S::Ataque(a) => self.ataque(a, agora),
            S::AutoAtaque(a) => {
                if let Some(c) = self.seres.mudar(a.id) {
                    c.em_combate = a.on;
                }
            }
            S::Morreu(d) => {
                self.orfas.remove(&d.id);
                self.largar_trono(d.id);
                self.fingir_morte(d.id, false);
                if Some(d.id) == self.eu.id {
                    self.mirando = None;
                    self.morri();
                }
                if let Some(c) = self.seres.mudar(d.id) {
                    c.morto = true;
                    c.acao = None;
                    c.parar_ordens();
                    c.mostrar(Gesto::Morto, 1.0, agora);
                }
            }
            S::Reviveu(r) => {
                if Some(r.id) == self.eu.id {
                    self.revivi();
                }
                if let Some(c) = self.seres.mudar(r.id) {
                    c.morto = false;
                    c.acao = None;
                    c.mostrar(Gesto::Parado, 1.0, agora);
                }
            }
            S::AlvoOk(a) => self.alvo = Some(a.id),
            S::AlvoPerdido(a) => {
                if Some(a.id) == self.eu.id {
                    self.alvo = None;
                }
            }
            S::MudouPasso(p) => {
                if let Some(c) = self.seres.mudar(p.id)
                    && !c.morto
                {
                    c.correndo = p.running;
                }
            }
            S::MudouPostura(p) => {
                if p.wait_type == 1 {
                    self.sair_do_trono(p.id);
                }
                // 0 senta, 1 levanta, 2 finge de morto, 3 volta.
                if self.e_personagem(p.id) && matches!(p.wait_type, 2 | 3) {
                    self.fingir_morte(p.id, p.wait_type == 2);
                }
                if let Some(c) = self.seres.mudar(p.id)
                    && !c.morto
                    && c.tipo != Tipo::Npc
                    && (p.wait_type == 0 || p.wait_type == 1)
                {
                    c.sentado = p.wait_type == 0;
                }
            }
            S::Conjurar(s) => self.conjurar(s.caster_id, s.target_id, s.hit_time, agora),
            S::SkillCancelada(s) => {
                if let Some(c) = self.seres.mudar(s.caster_id)
                    && c.acao.is_some_and(|a| a.gesto == Gesto::Conjurando)
                {
                    c.acao = None;
                }
            }
            S::Girar(g) => {
                if let Some(h) = g.heading
                    && let Some(c) = self.seres.mudar(g.id)
                    && !c.morto
                {
                    c.giro_desejado = Some(giro_do_rumo(h));
                }
            }
            // As de estado; as de sessão não mexem no mundo.
            _ => self.receber_estado(m, agora),
        }
    }

    pub(super) fn no_corpo(&mut self, id: i32, f: impl FnOnce(&mut Corpo, &Piso<'_>)) {
        let piso = Piso {
            chao: &self.chao,
            cena: &SemCena,
        };
        if let Some(c) = self.seres.mudar(id) {
            f(c, &piso);
        }
    }

    /// Corpo novo no ponto do servidor, já no chão que se conhece.
    fn nascer(&self, id: i32, tipo: Tipo, x: i32, y: i32, z: i32, rumo: i32) -> Corpo {
        let mut c = Corpo::novo(id, tipo, l2(x, y, z), giro_do_rumo(rumo));
        // O meu personagem não guarda a altura do servidor (como no cliente anterior): ela ficaria velha.
        if tipo != Tipo::Eu {
            c.server_z = Some(c.pos.y);
        }
        if let Some(h) = self.piso(&SemCena).altura(c.pos.x, c.pos.z, c.pos.y) {
            c.pos.y = h;
        }
        c
    }

    fn entrar(&mut self, p: &Personagem) {
        self.limpar();
        let mut c = self.nascer(p.id, Tipo::Eu, p.x, p.y, p.z, p.heading);
        c.correndo = true;
        c.apoio = Some((f64::from(p.z) - crate::geodata::DESLOCAMENTO_Z) * M);
        c.afirmado = Some(l2(p.x, p.y, p.z));
        self.eu.id = Some(p.id);
        self.eu.nome.clone_from(&p.name);
        self.eu.servidor = Some([p.x, p.y, p.z]);
        self.eu.assentar = true;
        self.camera.vista_padrao();
        self.camera.invalidar();
        // O cliente anterior carrega o mapa com o boneco no meio dele, câmera 1,7 m atrás, antes de pô-lo no
        // lugar do servidor: o acompanhamento sai girado (Elven: -66,8 graus).
        let meio = |v: i32| v.div_euclid(LADO_DO_MAPA) * LADO_DO_MAPA + LADO_DO_MAPA / 2;
        let centro = l2(meio(p.x), meio(p.y), p.z).as_vec3();
        self.camera
            .vir_de(centro - glam::Vec3::Z * ATRAS_NO_CENTRO_M);
        self.seres.colocar(c);
        self.seres.vestir(p.id, Aparencia::Eu(Box::new(p.clone())));
        self.montar(p.id, p.mount_type, p.mount_npc_id);
        self.abnormal(p.id, p.abnormal);
    }

    fn npc(&mut self, n: &Npc, agora: f64) {
        let mesmo = matches!(
            self.seres.aparencia(n.id),
            Some(Aparencia::Npc(a)) if n.npc_id.is_none() || a.npc_id == n.npc_id
        );
        let voltou = self.seres.ver(n.id).is_some_and(|c| c.fantasma.is_some());
        if !mesmo || voltou {
            self.seres.tirar(n.id);
            let mut c = self.nascer(n.id, Tipo::Npc, n.x, n.y, n.z, n.heading);
            c.passadas = self.passada(n.npc_id);
            self.seres.colocar(c);
            self.anotar_chegada(n.id);
        }
        if let Some(c) = self.seres.mudar(n.id) {
            c.aplicar_marcha(&n.marcha);
            if n.is_attackable.is_some() {
                c.atacavel = n.is_attackable;
            }
            c.em_combate = n.combat.unwrap_or(c.em_combate);
            // Um NpcInfo atrasado não levanta um cadáver: só o Revive.
            c.morto |= n.dead;
        }
        let mut nova = n.clone();
        if let Some(Aparencia::Npc(a)) = self.seres.aparencia(n.id)
            && nova.name.is_empty()
        {
            nova.name.clone_from(&a.name);
        }
        if let Some(nome) = self.mundo.nome(n.id) {
            nova.name.clone_from(nome);
        }
        self.seres.vestir(n.id, Aparencia::Npc(Box::new(nova)));
        if let Some(a) = n.abnormal {
            self.abnormal(n.id, a);
        }
        if !mesmo {
            self.aplicar_orfa(n.id, agora);
        }
    }

    fn jogador(&mut self, j: &Jogador, agora: f64) {
        // O servidor pode anunciar o meu próprio personagem como jogador.
        if Some(j.id) == self.eu.id || (!self.eu.nome.is_empty() && j.name == self.eu.nome) {
            return;
        }
        let c = self.cores_de(j.id);
        c.juntar(j.karma, j.pvp_flag);
        c.nome = j.name_color.or(c.nome);
        c.titulo = j.title_color.or(c.titulo);
        let existe = self
            .seres
            .ver(j.id)
            .is_some_and(|c| c.tipo == Tipo::Jogador);
        if !existe {
            self.seres.tirar(j.id);
            let c = self.nascer(j.id, Tipo::Jogador, j.x, j.y, j.z, j.heading);
            self.seres.colocar(c);
        }
        // `alikeDead` inclui quem finge: já avisado, ou que aparece morto e "sentado".
        let avisado = self.finge(j.id);
        let apareceu_fingindo = !existe && j.wait_type == Some(0) && j.store.is_none_or(|s| s == 0);
        let finge = j.dead == Some(true)
            && (apareceu_fingindo || avisado)
            && self.seres.ver(j.id).is_some_and(|c| !c.morto);
        if let Some(c) = self.seres.mudar(j.id) {
            c.aplicar_marcha(&j.marcha);
            if let Some(m) = j.dead {
                c.morto = m && !finge;
            }
            if let Some(w @ (0 | 1)) = j.wait_type.filter(|_| !finge) {
                c.sentado = w == 0;
            }
        }
        if finge && !avisado {
            self.fingir_morte(j.id, true);
        }
        let mut nova = j.clone();
        if nova.paperdoll.is_none()
            && let Some(Aparencia::Jogador(a)) = self.seres.aparencia(j.id)
        {
            nova.paperdoll.clone_from(&a.paperdoll);
        }
        self.mundo.renovar_titulo(j.id);
        self.seres.vestir(j.id, Aparencia::Jogador(Box::new(nova)));
        self.montar(j.id, j.mount_type, j.mount_npc_id);
        if let Some(a) = j.abnormal {
            self.abnormal(j.id, a);
        }
        if let Some(s) = j.store {
            self.loja_de_jogador(j.id, s);
        }
        let boia = j.fishing.as_ref().and_then(|b| {
            let n = |k: &str| b.get(k).and_then(serde_json::Value::as_i64);
            Some([n("x")? as i32, n("y")? as i32, n("z")? as i32])
        });
        self.pescar(j.id, boia);
        if !existe {
            self.aplicar_orfa(j.id, agora);
        }
    }

    fn remover(&mut self, id: i32) {
        self.anotar_saida(id);
        self.orfas.remove(&id);
        self.vida.remove(&id);
        self.estados.esquecer(id);
        self.tronos.esquecer(id);
        self.mundo.esquecer(id);
        for solto in self.barcos.remover(id) {
            if let Some(c) = self.seres.mudar(solto) {
                c.embarcado = false;
            }
        }
        self.barcos.soltar(id);
        self.quedas.retain(|q| q.id != id);
        if self.alvo == Some(id) {
            self.alvo = None;
        }
        if Some(id) != self.eu.id && !self.segurar_na_borda(id) {
            self.seres.tirar(id);
        }
    }

    /// cliente anterior `close`: os outros somem, eu paro, e o mundo fica atrás do aviso.
    pub fn perder_conexao(&mut self) {
        let outros: Vec<i32> = self
            .seres
            .lista
            .iter()
            .map(|c| c.id)
            .filter(|&id| Some(id) != self.eu.id)
            .collect();
        outros.into_iter().for_each(|id| self.remover(id));
        self.quedas.clear();
        if let Some(eu) = self.eu.id.and_then(|id| self.seres.mudar(id)) {
            eu.parar_ordens();
        }
        self.saidas.clear();
    }

    fn guardar_orfa(&mut self, id: i32, o: Orfa, agora: f64) {
        if self.orfas.len() >= ORFAS_MAX {
            self.orfas.retain(|_, (t, _)| agora - *t <= ORFA_S);
        }
        if self.orfas.len() < ORFAS_MAX {
            self.orfas.insert(id, (agora, o));
        }
    }

    fn aplicar_orfa(&mut self, id: i32, agora: f64) {
        let Some((t, o)) = self.orfas.remove(&id) else {
            return;
        };
        if agora - t > ORFA_S || self.seres.ver(id).is_none_or(|c| c.morto) {
            return;
        }
        match o {
            // A posição do nascimento é mais nova que a origem guardada.
            Orfa::Andar(mut a) => {
                (a.x, a.y, a.z) = (None, None, None);
                self.no_corpo(id, |c, p| c.ordem_de_andar(&a, p));
            }
            Orfa::AtePeao(mut a) => {
                (a.x, a.y, a.z) = (None, None, None);
                self.ate_peao(&a, agora);
            }
        }
    }

    fn ate_peao(&mut self, m: &AtePeao, agora: f64) {
        let origem = Self::ponto_l2(m.x, m.y, m.z);
        let peao = self.seres.ver(m.target_id).map(|p| (p.pos, p.raio));
        let meu = Some(m.id) == self.eu.id;
        if meu {
            self.eu.lembrar(m.x, m.y, m.z);
            // Perseguir um alvo conhecido substitui o clique no chão.
            if peao.is_some() {
                self.eu.meta = None;
            }
            if peao.is_none()
                && let Some(p) = origem
            {
                self.saltar_se_longe(p);
            }
        } else if self.seres.ver(m.id).is_none() {
            self.guardar_orfa(m.id, Orfa::AtePeao(m.clone()), agora);
            return;
        }
        let Some((onde, raio_do_peao)) = peao else {
            return;
        };
        let piso = Piso {
            chao: &self.chao,
            cena: &SemCena,
        };
        let Some(c) = self.seres.mudar(m.id) else {
            return;
        };
        if c.morto {
            return;
        }
        let mut parada = f64::from(m.distance.max(0)) * M;
        if parada == 0.0 && !meu {
            parada = if c.m_atk_spd > c.p_atk_spd && c.m_atk_spd > 250.0 {
                600.0 * M
            } else {
                (c.raio + raio_do_peao) * M + 0.40
            };
        }
        if !meu
            && let Some(p) = origem
            && c.pos.distance(p) > SNAP_M
        {
            c.saltar(p, &piso);
        }
        c.perseguindo = Some(m.target_id);
        c.destino = None;
        c.trecho_final = true;
        c.zerar_correcao();
        if meu {
            // Para uma unidade dentro do alcance, para o servidor me ver nele.
            c.aproximacao = (parada - 0.01).max(0.01);
        } else {
            c.aproximacao = parada;
            if (onde.x - c.pos.x).hypot(onde.z - c.pos.z) > parada {
                c.acao = None;
            }
        }
    }

    fn parar(&mut self, p: &Posicao) {
        self.orfas.remove(&p.id);
        if Some(p.id) == self.eu.id {
            self.meu_parar(p);
        } else {
            let ponto = Corpo::ponto_de(p);
            self.no_corpo(p.id, |c, piso| c.parar_remoto(ponto, piso));
        }
    }

    fn teleporte(&mut self, p: &Posicao) {
        let Some(ponto) = Corpo::ponto_de(p) else {
            return;
        };
        self.barcos.soltar(p.id);
        self.largar_trono(p.id);
        if let Some(c) = self.seres.mudar(p.id) {
            c.embarcado = false;
            c.voo = None;
        }
        if Some(p.id) == self.eu.id {
            self.meu_teleporte(p, ponto);
            return;
        }
        let rumo = p.heading;
        self.no_corpo(p.id, |c, piso| {
            c.deslize = None;
            c.server_z = Some(ponto.y);
            c.parar_ordens();
            c.saltar(ponto, piso);
            c.gesto = Gesto::Parado;
            if c.tipo == Tipo::Jogador
                && let Some(h) = rumo
            {
                c.giro = giro_do_rumo(h);
            }
        });
    }

    fn ataque(&mut self, a: &Ataque, agora: f64) {
        let meu = self.eu.id;
        if Some(a.target_id) == meu
            && Some(a.id) != meu
            && let Some(c) = self.seres.mudar(a.id)
        {
            c.engajado_ate = agora + ENGAJADO_S;
        }
        // Antes do golpe, o atacante vai para onde o pacote diz.
        if Some(a.id) != meu
            && let Some(p) = Self::ponto_l2(a.x, a.y, a.z)
        {
            self.no_corpo(a.id, |c, piso| {
                if c.pos.distance(p) > SNAP_M {
                    c.saltar(p, piso);
                } else {
                    c.deslizar(p, piso);
                }
            });
        }
        // Um balanço por pacote: o segundo golpe de uma arma dupla não recomeça.
        if a.hit_index > 0 {
            return;
        }
        let alvo: Option<DVec3> = self.seres.ver(a.target_id).map(|c| c.pos);
        let Some(c) = self.seres.mudar(a.id) else {
            return;
        };
        if c.morto {
            return;
        }
        if let Some(p) = alvo {
            c.encarar(a.target_id, p);
        }
        // O golpe para o corpo de quem for, como no original; senão a corrida o apaga.
        c.parar_para_agir();
        c.folga_parado = 0.0;
        let golpe = Golpe {
            hit_delay_ms: a.hit_delay.filter(|d| *d > 0.0),
            arco: a.attack_type == "BOW",
            duplo: a.attack_type == "DUAL" || a.attack_type == "DUALFIST",
            ritmo_base: c.atk_spd_mul,
            critico: a.critical,
            errou: a.miss,
            soulshot: a.soulshot,
        };
        let dura = crate::corpo::duracao_sem_clipe(&golpe, c.p_atk_spd);
        c.golpe = Some(golpe);
        c.acao = Some(crate::corpo::Acao {
            gesto: Gesto::Atacando,
            ate: agora + dura,
            ritmo: c.atk_spd_mul,
        });
        // Um golpe novo recomeça o gesto.
        c.gesto = Gesto::Atacando;
        c.gesto_desde = agora;
        c.ritmo = c.atk_spd_mul;
    }

    fn conjurar(&mut self, quem: i32, em: i32, hit_time: i32, agora: f64) {
        // Tiro de alma e poção chegam com tempo zero: sem gesto.
        if hit_time <= 0 {
            return;
        }
        let alvo = self.seres.ver(em).map(|c| c.pos);
        if Some(quem) == self.eu.id {
            self.parar_de_andar();
        }
        let Some(c) = self.seres.mudar(quem) else {
            return;
        };
        if c.morto {
            return;
        }
        // A magia para o corpo onde está desenhado, de quem for.
        c.parar_para_agir();
        if em == quem {
            c.encarando = None;
        } else if let Some(p) = alvo {
            c.encarar(em, p);
        }
        let ritmo = if c.m_atk_spd > 0.0 {
            c.m_atk_spd / 333.0
        } else {
            1.0
        };
        c.acao = Some(crate::corpo::Acao {
            gesto: Gesto::Conjurando,
            ate: agora + f64::from(hit_time) / 1000.0,
            ritmo,
        });
        c.golpe = None;
        c.gesto = Gesto::Conjurando;
        c.gesto_desde = agora;
        c.ritmo = ritmo;
    }
}
