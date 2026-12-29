//! O laço do jogo sem navegador nem placa: recados da página, conexão, regras e que mapas
//! querer. O que sai (recados, ordens de carga) quem cumpre é o `web`.
mod escondida;

use crate::fluxo::{Fluxo, Ordem, Papel};
use crate::povo::{Povo, Tarefa};
use contratos::pagina::{DoMotor, EstadoConexao, FasePonteiro, ParaMotor, QualCursor, Retomada};
use criaturas::{Conjuracao, TipoDeAtaque};
use rede::mensagem::Servidor;
use rede::{Conexao, Evento, Pedido, Recebida, Transporte};
use regras::{Cenario, Cursor, Jogo};

const SITUACAO_A_CADA_S: f64 = 0.1;
const M_PARA_L2: f64 = 100.0;

pub struct Nucleo<T: Transporte> {
    pub jogo: Jogo,
    pub fluxo: Fluxo,
    pub povo: Povo,
    pub sons: som::Sons,
    /// O que os efeitos ainda não viram.
    pub efeitos: Vec<efeitos::Evento>,
    /// Efeito de item caindo no chão: quando, a classe e onde.
    quedas: Vec<(f64, &'static str, glam::Vec3)>,
    conexao: Option<Conexao<T>>,
    novo_transporte: Box<dyn Fn() -> T>,
    saida: Vec<DoMotor>,
    seguir: Vec<i32>,
    retomada: Option<Retomada>,
    estado: EstadoConexao,
    /// Onde o servidor diz que estou (L2).
    servidor: Option<[f64; 2]>,
    /// Posição no passo anterior, para a velocidade.
    antes: Option<([f64; 2], f64)>,
    relogio: crate::relogio::Relogio,
    /// Hora do jogo, 0 a 24.
    pub hora: f32,
    /// Quando ver de novo se há telhado sobre o jogador (som da chuva).
    olhar_o_teto: f64,
    pub coisas: crate::coisas::Coisas,
    /// Golpes a caminho: quando acertam, em quem e de quem.
    golpes: Vec<(f64, i32, i32)>,
    pub alt: bool,
    /// Quem atacou por último de arco.
    pub arqueiros: std::collections::HashSet<i32>,
    proxima_situacao: f64,
    /// Onde o mouse está (pontos do quadro); `None` com o dedo.
    mouse: Option<(f32, f32)>,
    /// Quem acende sob o mouse. Como no cliente anterior, só muda quando o mouse se move (parado não se
    /// traça nada) e fica como está enquanto se arrasta com o botão direito ou do meio.
    pub destaque: Option<i32>,
    cursor: QualCursor,
}

impl<T: Transporte> Nucleo<T> {
    pub fn novo(celular: bool, novo_transporte: impl Fn() -> T + 'static) -> Self {
        let mut jogo = Jogo::novo();
        jogo.definir_celular(celular);
        let mut povo = Povo::default();
        povo.celular = celular;
        Self {
            jogo,
            povo,
            sons: som::Sons::novo(),
            efeitos: Vec::new(),
            quedas: Vec::new(),
            fluxo: Fluxo::novo(celular),
            conexao: None,
            novo_transporte: Box::new(novo_transporte),
            saida: Vec::new(),
            seguir: Vec::new(),
            retomada: None,
            estado: EstadoConexao::Fechada,
            servidor: None,
            antes: None,
            relogio: Default::default(),
            hora: 12.0,
            olhar_o_teto: 0.0,
            coisas: Default::default(),
            golpes: Vec::new(),
            alt: false,
            arqueiros: Default::default(),
            proxima_situacao: 0.0,
            mouse: None,
            destaque: None,
            cursor: QualCursor::Nenhum,
        }
    }

    pub fn recados(&mut self) -> std::vec::Drain<'_, DoMotor> {
        self.saida.drain(..)
    }

    /// Um recado da página. Senhas passam por aqui dentro de `Enviar`: nada é guardado nem registrado.
    pub fn recado(&mut self, r: &ParaMotor, cena: &dyn Cenario, agora: f64) {
        crate::opcoes::receber(r);
        match r {
            ParaMotor::Conectar {
                url,
                aparelho,
                retomada,
            } => {
                self.encerrar();
                let mut c = Conexao::nova((self.novo_transporte)(), aparelho.clone());
                c.definir_retomada(retomada.clone());
                self.retomada.clone_from(retomada);
                c.conectar(url, agora);
                self.conexao = Some(c);
                self.mudar_estado(EstadoConexao::Abrindo);
            }
            ParaMotor::Adiantar { x, y } => self.fluxo.adiantar([*x, *y]),
            ParaMotor::Desconectar => self.desconectar(),
            ParaMotor::Enviar { texto } => {
                if let Some(c) = &mut self.conexao {
                    c.enviar(texto);
                }
            }
            ParaMotor::Opcao { chave, valor } if crate::audio::e_de_som(chave) => {
                let mut o = self.sons.opcoes();
                if crate::audio::opcao(&mut o, chave, valor) {
                    self.sons.definir_opcoes(o);
                }
            }
            // `prefers-reduced-motion`, que só a página enxerga.
            ParaMotor::Opcao { chave, valor } if chave == "prefers-reduced-motion" => {
                self.jogo
                    .definir_menos_movimento(valor.as_bool().unwrap_or(false));
            }
            ParaMotor::HabilidadeNoChao {
                habilidade,
                x,
                y,
                ctrl,
                shift,
            } => {
                let acertou = !self.fluxo.carregando()
                    && self
                        .jogo
                        .habilidade_no_chao(*habilidade, *x, *y, *ctrl, *shift, cena);
                self.pedidos();
                self.saida.push(DoMotor::MiraNoChao {
                    habilidade: *habilidade,
                    acertou,
                });
            }
            // Alt mostra os nomes dos itens no chão; as regras não precisam dela.
            ParaMotor::Tecla { codigo, apertada } if codigo.starts_with("Alt") => {
                self.alt = *apertada;
            }
            ParaMotor::PularCena => self.jogo.pular_cena(),
            ParaMotor::PararDeObservar => self.jogo.parar_de_observar(),
            ParaMotor::SeguirNaTela { ids } => self.seguir.clone_from(ids),
            // Atrás da cortina não se anda nem se escolhe.
            ParaMotor::Ponteiro {
                fase: FasePonteiro::Baixou,
                ..
            }
            | ParaMotor::Direcional { .. }
                if self.fluxo.carregando() => {}
            _ => {
                if let ParaMotor::Ponteiro { x, y, toque, .. } = r {
                    self.mouse = (!toque).then_some((*x, *y));
                }
                self.jogo.entrada(r, cena, agora);
                if let ParaMotor::Ponteiro {
                    fase: FasePonteiro::Moveu,
                    x,
                    y,
                    botao: 0,
                    toque,
                    ..
                } = r
                {
                    self.destaque = self.jogo.ser_sob(*x, *y).filter(|_| !toque);
                }
            }
        }
    }

    /// Fecha a conexão a pedido da página.
    pub fn desconectar(&mut self) {
        if self.conexao.is_some() {
            self.encerrar();
            self.conexao = None;
        }
    }

    fn encerrar(&mut self) {
        if let Some(c) = &mut self.conexao {
            c.desconectar();
        }
        self.mudar_estado(EstadoConexao::Fechada);
    }

    fn mudar_estado(&mut self, estado: EstadoConexao) {
        if estado == self.estado {
            return;
        }
        self.estado = estado;
        match estado {
            EstadoConexao::Fechada => self.jogo.perder_conexao(),
            // Só a ligação nova começa do zero.
            EstadoConexao::Abrindo => {
                self.jogo.limpar();
                self.fluxo.limpar();
                self.povo.limpar();
                self.coisas.esquecer_falhas();
                self.quedas.clear();
                self.servidor = None;
                self.antes = None;
            }
            EstadoConexao::Aberta => {}
        }
        self.saida.push(DoMotor::Conexao { estado });
    }

    /// Esvazia o que chegou do gateway. Chame a cada mensagem do socket e a cada quadro.
    pub fn rede(&mut self, agora: f64, visivel: bool) {
        while let Some(evento) = self
            .conexao
            .as_mut()
            .and_then(|c| c.proximo(agora, visivel))
        {
            match evento {
                Evento::Estado(e) => self.mudar_estado(e),
                Evento::Recebido { texto, msg } => {
                    self.mensagem(&msg, &texto, agora);
                    self.saida.push(DoMotor::Servidor { texto });
                }
                Evento::Falha => self.saida.push(DoMotor::Erro {
                    mensagem: "Não foi possível falar com o servidor.".into(),
                }),
                Evento::Silencio => {
                    self.saida.push(DoMotor::Erro {
                        mensagem: "O servidor parou de responder.".into(),
                    });
                    self.mudar_estado(EstadoConexao::Fechada);
                }
            }
            if !visivel {
                self.descartar_momentaneos();
            }
        }
        let retomada = self.conexao.as_ref().and_then(|c| c.retomada().cloned());
        // Sem conexão nenhuma, a chave guardada pela página continua valendo.
        if self.conexao.is_some() && retomada != self.retomada {
            // Enquanto o `resume` está em voo a chave some: não mandar a página esquecer ainda.
            let gateway_mandou = self
                .conexao
                .as_ref()
                .is_some_and(|c| c.motivo_do_gateway().is_some());
            if retomada.is_some() || gateway_mandou {
                self.saida.push(DoMotor::Retomada {
                    retomada: retomada.clone(),
                });
                self.retomada = retomada;
            }
        }
    }

    /// cliente anterior `drop-arrival.js`: `e_u056_a` na hora para o dinheiro, `e_u056_b` ao bater no chão
    /// para o que voa e na hora para o resto. Item que já estava no chão não tem efeito.
    fn efeito_da_queda(&mut self, q: &rede::mensagem::Queda, agora: f64) {
        const DINHEIRO: i32 = 5;
        let Some((animacao, _)) = self.sons.quedas.item(q.item_id).filter(|_| q.thrown) else {
            return;
        };
        let (_, ate, duracao) = crate::audio::voo_da_queda(&self.jogo, q);
        let classe = if animacao == DINHEIRO {
            "e_u056_a"
        } else {
            "e_u056_b"
        };
        let voo = if som::VOAM.contains(&animacao) {
            f64::from(duracao)
        } else {
            0.0
        };
        self.quedas.push((agora + voo, classe, ate));
    }

    /// Tira da fila os efeitos de queda que já podem tocar.
    pub fn quedas_no_chao(&mut self, agora: f64, mut tocar: impl FnMut(&str, glam::Vec3)) {
        self.quedas.retain(|&(quando, classe, onde)| {
            if quando <= agora {
                tocar(classe, onde);
            }
            quando > agora
        });
    }

    /// Céu dos Sete Selos: como no cliente anterior, só com a hora no modo "Servidor".
    #[must_use]
    pub fn tipo_de_ceu(&self) -> usize {
        let do_servidor = crate::opcoes::relogio().do_servidor;
        match self.jogo.ceu().sete_selos.filter(|_| do_servidor) {
            Some(257) => 1,
            Some(258) => 2,
            _ => 0,
        }
    }

    #[must_use]
    pub fn sol_vermelho(&self, agora: f64) -> bool {
        self.jogo.ceu().vermelho_ate > agora
    }

    /// O brilho e o som de um golpe ou de uma magia, com ou sem gesto.
    fn efeitos_e_sons(&mut self, m: &Servidor, texto: &str) {
        crate::audio::mensagem(&mut self.sons, &self.jogo, m);
        // Só o que os efeitos leem: não interpretar de novo cada passo de cada ser.
        const DE_EFEITO: [&str; 9] = [
            "skillCast",
            "skillLaunch",
            "skillCancel",
            "attack",
            "die",
            "remove",
            "socialAction",
            "sysMsg",
            "status",
        ];
        if DE_EFEITO.iter().any(|op| texto.contains(op))
            && let Ok(v) = serde_json::from_str::<serde_json::Value>(texto)
            && let Some(e) = efeitos::Evento::de_json(&v)
        {
            self.efeitos.push(e);
        }
    }

    /// O que os corpos precisam saber de um golpe ou de uma magia.
    fn animar(&mut self, m: &Servidor) {
        if let Servidor::Ataque(a) = m {
            if a.attack_type == "BOW" {
                self.arqueiros.insert(a.id);
            } else {
                self.arqueiros.remove(&a.id);
            }
        }
        match m {
            Servidor::Ataque(a) if a.hit_index == 0 => {
                let ritmo = self.jogo.golpe(a.id).map_or(1.0, |g| g.ritmo_base);
                self.povo.tarefa(Tarefa::Golpear {
                    id: a.id,
                    hit_delay_ms: a.hit_delay.unwrap_or(0.0) as f32,
                    tipo: match a.attack_type.as_str() {
                        "BOW" => TipoDeAtaque::Arco,
                        "DUAL" | "DUALFIST" => TipoDeAtaque::Duplo,
                        _ => TipoDeAtaque::Comum,
                    },
                    ritmo: ritmo as f32,
                });
            }
            Servidor::Conjurar(s) if s.hit_time > 0 => {
                let taxa = self.jogo.corpo(s.caster_id).map_or(1.0, |c| c.ritmo as f32);
                let hit = s.hit_time.unsigned_abs();
                // Monstro usa o tempo e o número da magia; a letra da animação é dos jogadores.
                let magia = self
                    .povo
                    .tabelas
                    .magia(s.skill_id, s.level.max(1).unsigned_abs(), hit, taxa)
                    .unwrap_or(Conjuracao {
                        skill: s.skill_id.unsigned_abs(),
                        hit_time_ms: hit,
                        taxa,
                        ..Conjuracao::default()
                    });
                self.povo.tarefa(Tarefa::Conjurar(s.caster_id, magia));
            }
            Servidor::SkillCancelada(c) => {
                self.povo.tarefa(Tarefa::LargarConjuracao(c.caster_id));
            }
            _ => {}
        }
    }

    /// Magia sem gesto (cúbico, poção, erva): quem a solta segue andando, batendo ou conjurando.
    fn sem_corpo(&self, m: &Servidor) -> bool {
        matches!(m, Servidor::Conjurar(s)
            if self.sons.magias.sem_corpo(s.skill_id.unsigned_abs(), s.level.max(1).unsigned_abs()))
    }

    fn mensagem(&mut self, msg: &Recebida, texto: &str, agora: f64) {
        let sem_corpo = matches!(msg, Recebida::Mensagem(m) if self.sem_corpo(m));
        if !sem_corpo {
            self.jogo.receber_recebida(msg, agora);
        }
        self.jogo.receber_texto(texto, agora);
        // Mensagens que as regras não leem também alimentam os efeitos (`sysMsg`, `skillLaunch`).
        let Recebida::Mensagem(m) = msg else {
            if (texto.contains("sysMsg")
                || texto.contains("skillLaunch")
                || texto.contains("socialAction"))
                && let Ok(v) = serde_json::from_str::<serde_json::Value>(texto)
                && let Some(e) = efeitos::Evento::de_json(&v)
            {
                self.efeitos.push(e);
            }
            return;
        };
        self.efeitos_e_sons(m, texto);
        if !sem_corpo {
            self.animar(m);
        }
        // Quem morre ou some antes do contato não acerta mais; o que já venceu fica.
        if let Some(fora) = match m {
            Servidor::Morreu(d) => Some(d.id),
            Servidor::Remover(r) => Some(r.id),
            _ => None,
        } {
            self.golpes
                .retain(|&(quando, _, de)| de != fora || quando <= agora);
        }
        if let Servidor::Ataque(a) = m
            && !a.miss
        {
            let quando = agora + a.hit_delay.unwrap_or(0.0).max(0.0) / 1000.0;
            self.golpes.push((quando, a.target_id, a.id));
        }
        if let Servidor::EntrarNoMundo(_) = m {
            self.povo.meu_equipamento(Default::default());
        }
        let meu = self.jogo.meu_id();
        let ponto = |x: Option<i32>, y: Option<i32>| Some([f64::from(x?), f64::from(y?)]);
        match m {
            Servidor::EntrarNoMundo(p) => {
                let p = [f64::from(p.x), f64::from(p.y)];
                self.servidor = Some(p);
                self.antes = None;
                self.fluxo.entrar(p, agora);
            }
            Servidor::Teleporte(p) if Some(p.id) == meu => {
                if let Some(destino) = ponto(p.x, p.y) {
                    self.arqueiros.clear();
                    self.fluxo.teleporte(self.servidor, destino, agora);
                    self.servidor = Some(destino);
                    self.antes = None;
                }
            }
            Servidor::Validar(p) | Servidor::Parar(p) if Some(p.id) == meu => {
                self.servidor = ponto(p.x, p.y).or(self.servidor);
            }
            Servidor::Queda(q) => self.efeito_da_queda(q, agora),
            Servidor::Andar(a) if Some(a.id) == meu => {
                self.servidor = ponto(a.x, a.y).or(self.servidor);
            }
            _ => {}
        }
    }

    /// Um quadro: regras, fronteira, pedidos ao gateway e o que as janelas leem.
    pub fn passo(&mut self, dt: f32, agora: f64, cena: &dyn Cenario) {
        self.jogo.passo(dt, agora, cena);
        self.hora = self
            .relogio
            .hora(agora, crate::opcoes::relogio(), self.jogo.ceu().hora);
        let eu = self.jogo.eu();
        if let Some(eu) = &eu {
            let p = [f64::from(eu.x), f64::from(eu.y)];
            let v = self.antes.map_or([0.0; 2], |(a, t)| {
                let dt = (agora - t).max(1e-3);
                // Salto (teleporte) não é velocidade.
                let v = [(p[0] - a[0]) / dt, (p[1] - a[1]) / dt];
                if v[0].hypot(v[1]) > 20.0 * M_PARA_L2 {
                    [0.0; 2]
                } else {
                    v
                }
            });
            if self.antes.is_none_or(|(_, t)| agora - t >= 0.1) {
                self.antes = Some((p, agora));
            }
            self.fluxo.passo(p, v, agora);
        } else {
            self.fluxo.passo([0.0; 2], [0.0; 2], agora);
        }
        self.pedidos();
        if let Some(p) = self.jogo.roupa_nova() {
            self.povo.meu_equipamento(p);
        }
        self.povo.sincronizar(&self.jogo);
        self.povo.informar_raios(&mut self.jogo);
        self.acertar_golpes(agora);
        // Quem saiu (`remove`, outra cena, outra sessão) deixa de ser arqueiro.
        self.arqueiros.retain(|&id| self.jogo.corpo(id).is_some());
        self.coisas.sincronizar(&self.jogo);
        // Não há recado próprio no contrato: vai como o `screenMessage` do gateway.
        for aviso in self.jogo.avisos() {
            let texto = serde_json::json!({"op": "screenMessage", "text": aviso.texto()});
            self.saida.push(DoMotor::Servidor {
                texto: texto.to_string(),
            });
        }
        let cursor = self
            .mouse
            .map_or(QualCursor::Nenhum, |(x, y)| match self.jogo.cursor(x, y) {
                Cursor::Nenhum => QualCursor::Nenhum,
                Cursor::Atacar => QualCursor::Atacar,
                Cursor::Interagir => QualCursor::Interagir,
                Cursor::Pegar => QualCursor::Pegar,
            });
        if cursor != self.cursor {
            self.cursor = cursor;
            self.saida.push(DoMotor::Cursor { qual: cursor });
        }
        let c = self.jogo.camera();
        self.sons
            .ouvinte(c.olho, (c.alvo - c.olho).normalize_or_zero(), glam::Vec3::Y);
        if let Some(eu) = self.jogo.meu_id().and_then(|id| self.jogo.corpo(id)) {
            let pos = eu.pos.as_vec3();
            self.sons.avancar(dt, pos, self.hora);
            if agora >= self.olhar_o_teto {
                self.olhar_o_teto = agora + 0.5;
                self.sons.chover(crate::audio::chove(pos, cena));
            }
        }
        let comandos: Vec<_> = self.sons.comandos().collect();
        if !comandos.is_empty() {
            self.saida.push(DoMotor::Sons { comandos });
        }
        if let Some(id) = self.jogo.tocou() {
            self.saida.push(DoMotor::Tocou { id });
        }
        if let Some(texto) = self.jogo.relatorio_de_sumicos() {
            self.saida.push(DoMotor::Diario { texto });
        }
        if let Some(parte) = self.fluxo.parte() {
            self.saida.push(DoMotor::Carregando { parte });
        }
        if agora >= self.proxima_situacao && self.estado == EstadoConexao::Aberta {
            self.proxima_situacao = agora + SITUACAO_A_CADA_S;
            let mut seres = Vec::new();
            self.jogo.lugares(&mut seres);
            self.saida.push(DoMotor::Situacao {
                eu,
                giro_camera: self.jogo.giro_camera(),
                mapa: self.jogo.mapa(),
                seres,
            });
        }
        if !self.seguir.is_empty() {
            let itens = self
                .seguir
                .iter()
                .filter_map(|&id| self.jogo.na_tela(id))
                .collect();
            self.saida.push(DoMotor::Posicoes { itens });
        }
    }

    /// cliente anterior `hitReaction`: no contato o tronco da vítima recua.
    fn acertar_golpes(&mut self, agora: f64) {
        let (jogo, povo) = (&self.jogo, &mut self.povo);
        self.golpes.retain(|&(quando, alvo, de)| {
            if quando > agora {
                return true;
            }
            if let (Some(vitima), Some(atacante)) = (jogo.corpo(alvo), jogo.corpo(de))
                && !vitima.morto
            {
                povo.tarefa(Tarefa::Reagir(alvo, atacante.visto().as_vec3()));
            }
            false
        });
    }

    fn pedidos(&mut self) {
        let Some(c) = &mut self.conexao else {
            self.jogo.saidas().for_each(drop);
            return;
        };
        for p in self.jogo.saidas() {
            c.pedir(&p);
        }
    }

    /// Depois de um quadro na tela: a cortina pode sair e o `sceneReady` seguir.
    pub fn quadro_desenhado(&mut self) {
        if self.fluxo.quadro_desenhado() {
            self.jogo.reassentar();
            self.saida.push(DoMotor::Carregando { parte: 1.0 });
        }
    }

    pub fn cena_pronta(&mut self) {
        if let Some(c) = &mut self.conexao {
            c.pedir(&Pedido::SceneReady);
        }
    }

    /// Ordens do fluxo para quem carrega e desenha.
    pub fn ordens(&mut self) -> Vec<Ordem> {
        let ordens: Vec<Ordem> = self.fluxo.ordens().collect();
        let mapa_novo = ordens.iter().any(|o| {
            matches!(
                o,
                Ordem::Cortina { .. }
                    | Ordem::Carregar {
                        papel: Papel::Centro,
                        ..
                    }
            )
        });
        if mapa_novo {
            self.povo.esquecer_falhas();
            self.coisas.esquecer_falhas();
        }
        ordens
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod testes;
