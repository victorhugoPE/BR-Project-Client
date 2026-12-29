//! O que o servidor muda no mundo além dos corpos: títulos, brasões, nomes, céu, zona, cercas
//! e desenhos; e as mensagens que só param ou começam algo (cliente anterior `app/*-extra.js`, `world-fx.js`).
use super::{Aparencia, Jogo, TipoLoja};
use crate::corpo::{Acao, M};
use contratos::cena::Gesto;
use glam::Vec3;
use rede::Pedido;
use rede::mensagem::{
    Cerca, Desenho, Detalhes, DoMundo, Paperdoll, Servidor, TipoBrasao, detalhes,
};
use std::collections::{HashMap, HashSet};

/// Autoral: o gesto da pesca não informa a duração.
const GESTO_DE_PESCA_S: f64 = 1.0;
/// `SocialAction` de vitória e de tristeza (`socialActions` do manifesto).
const VITORIA: i32 = 3;
const TRISTEZA: i32 = 13;
const DESENHOS_MAX: usize = 32;
const BRASOES_MAX: usize = 512;
const CERCAS_MAX: usize = 256;
const EVENTOS_MAX: usize = 64;
/// `PREVIEW_MS` do provador.
const PROVA_S: f64 = 5.0;
/// Camada de um objeto de cerca, altura mínima, passo e limite dos postes (L2).
const CAMADA: f64 = 24.0;
const ALTURA_MINIMA: f64 = 48.0;
const PASSO_DOS_POSTES: f64 = 100.0;
const POSTES_MAX: f64 = 40.0;
/// Bits do `TutorialEnableClientEvent`.
pub(super) const TUTORIAL_GIRO: i32 = 2;
pub(super) const TUTORIAL_ZOOM: i32 = 4;

/// O céu que o servidor pede; quem desenha decide se segue (no cliente anterior, só no modo "Servidor").
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Ceu {
    /// `clientSetTime`: minutos do dia, razão e quando chegou.
    pub hora: Option<(i32, i32, f64)>,
    /// Céu dos Sete Selos (`SSQInfo`).
    pub sete_selos: Option<i32>,
    /// Sol vermelho até este instante.
    pub vermelho_ate: f64,
}

#[derive(Debug, Default)]
pub(super) struct Mundo {
    titulos: HashMap<i32, String>,
    nomes: HashMap<i32, String>,
    /// (clã, aliança).
    brasoes: HashMap<i32, (i32, i32)>,
    imagens: HashMap<(TipoBrasao, i32), String>,
    herois: HashSet<i32>,
    cubicos: HashMap<i32, Vec<i32>>,
    cercas: Vec<Cerca>,
    desenhos: Vec<Desenho>,
    paz: bool,
    ceu: Ceu,
    /// Ids de `EventTrigger` acesos.
    eventos: Vec<i32>,
    tutorial: i32,
    /// Peças do provador e até quando.
    prova: Option<(Paperdoll, f64)>,
    roupa_mudou: bool,
}

impl Mundo {
    /// Fim da sessão; o céu e o que o tutorial espera podem ter chegado antes da entrada.
    pub fn limpar(&mut self) {
        *self = Self {
            ceu: self.ceu,
            tutorial: self.tutorial,
            ..Self::default()
        };
    }

    pub fn esquecer(&mut self, id: i32) {
        self.titulos.remove(&id);
        self.nomes.remove(&id);
        self.brasoes.remove(&id);
        self.herois.remove(&id);
        self.cubicos.remove(&id);
        self.cercas.retain(|c| c.id != id);
    }

    /// Um `addPlayer` novo vale mais que o título guardado.
    pub fn renovar_titulo(&mut self, id: i32) {
        self.titulos.remove(&id);
    }

    pub fn nome(&self, id: i32) -> Option<&String> {
        self.nomes.get(&id)
    }
}

impl Jogo {
    /// Campos que `receber` não vê, lidos do texto da mesma mensagem. Chame depois dele.
    pub fn receber_texto(&mut self, texto: &str, agora: f64) {
        let Some(d) = detalhes(texto) else { return };
        self.agora = agora;
        if d.op == "fishingEnd" {
            if let Some(venceu) = d.win {
                self.fim_da_pesca(d.id, venceu);
            }
            return;
        }
        if d.op == "petInfo" {
            if !d.name.is_empty() {
                if let Some(Aparencia::Npc(n)) = self.seres.aparencia_mut(d.id) {
                    n.name.clone_from(&d.name);
                }
                self.mundo.nomes.insert(d.id, d.name);
            }
            return;
        }
        let meu = matches!(d.op.as_str(), "charSheet" | "enterWorld");
        if d.op == "charSheet" {
            self.minha_aparencia(&d);
        }
        let Some(id) = (if meu { self.eu.id } else { Some(d.id) }) else {
            return;
        };
        let m = &mut self.mundo;
        if meu && let Some(t) = d.title {
            m.titulos.insert(id, t);
        }
        if d.crest_id.is_some() || d.ally_crest_id.is_some() {
            let b = (d.crest_id.unwrap_or(0), d.ally_crest_id.unwrap_or(0));
            m.brasoes.insert(id, b);
        }
        match d.hero {
            Some(true) => {
                m.herois.insert(id);
            }
            Some(false) => {
                m.herois.remove(&id);
            }
            None => {}
        }
        if let Some(c) = d.cubics {
            m.cubicos.insert(id, c);
        }
        if meu && let Some(tipo) = d.mount_type {
            self.montar(id, tipo, d.mount_npc_id);
        }
    }

    fn minha_aparencia(&mut self, d: &Detalhes) {
        let Some(id) = self.eu.id else { return };
        let Some(Aparencia::Eu(p)) = self.seres.aparencia_mut(id) else {
            return;
        };
        p.class_id = d.class_id.unwrap_or(p.class_id);
        p.sex = d.sex.unwrap_or(p.sex);
        p.hair_style = d.hair_style.unwrap_or(p.hair_style);
        p.hair_color = d.hair_color.unwrap_or(p.hair_color);
        p.face = d.face.unwrap_or(p.face);
        if d.paperdoll.is_some() && p.paperdoll != d.paperdoll {
            p.paperdoll.clone_from(&d.paperdoll);
            self.mundo.roupa_mudou = true;
        }
    }

    pub(super) fn passo_da_prova(&mut self, agora: f64) {
        if self.mundo.prova.as_ref().is_some_and(|p| agora >= p.1) {
            self.mundo.prova = None;
            self.mundo.roupa_mudou = true;
        }
    }

    /// O que vestir no meu corpo, quando mudou (ficha ou provador da loja).
    pub fn roupa_nova(&mut self) -> Option<Paperdoll> {
        if !std::mem::take(&mut self.mundo.roupa_mudou) {
            return None;
        }
        let Some(Aparencia::Eu(p)) = self.eu.id.and_then(|id| self.seres.aparencia(id)) else {
            return None;
        };
        let mut roupa = p.paperdoll.clone().unwrap_or_default();
        if let Some((prova, _)) = &self.mundo.prova {
            let vestidas = prova
                .iter()
                .filter(|(k, v)| *k != "under" && v.as_i64().is_some_and(|n| n > 0));
            roupa.extend(vestidas.map(|(k, v)| (k.clone(), v.clone())));
        }
        Some(roupa)
    }

    pub(super) fn receber_mundo(&mut self, m: &DoMundo, agora: f64) {
        use DoMundo as D;
        match m {
            D::Titulo { id, title } => {
                if let Some(Aparencia::Jogador(j)) = self.seres.aparencia_mut(*id) {
                    j.title.clone_from(title);
                }
                self.mundo.titulos.insert(*id, title.clone());
            }
            D::Brasao { tipo, id, data } => {
                let chave = (*tipo, *id);
                match data {
                    Some(d)
                        if self.mundo.imagens.len() < BRASOES_MAX
                            || self.mundo.imagens.contains_key(&chave) =>
                    {
                        self.mundo.imagens.insert(chave, d.clone());
                    }
                    _ => {
                        self.mundo.imagens.remove(&chave);
                    }
                }
            }
            D::ObjetoServidor { id, atacavel } => {
                if let Some(Aparencia::Npc(n)) = self.seres.aparencia_mut(*id) {
                    n.is_attackable = Some(*atacavel);
                }
                if let Some(c) = self.seres.mudar(*id) {
                    c.atacavel = Some(*atacavel);
                }
            }
            D::Zona { paz } => self.mundo.paz = *paz,
            D::Evento { id, ligado } => {
                let l = &mut self.mundo.eventos;
                if !*ligado {
                    l.retain(|x| x != id);
                } else if !l.contains(id) && l.len() < EVENTOS_MAX {
                    l.push(*id);
                }
            }
            D::Cerca(c) => {
                self.mundo.cercas.retain(|x| x.id != c.id);
                if self.mundo.cercas.len() < CERCAS_MAX {
                    self.mundo.cercas.push(*c);
                }
            }
            D::Desenho(d) => {
                let l = &mut self.mundo.desenhos;
                l.retain(|x| x.name != d.name);
                if !d.points.is_empty() || !d.lines.is_empty() {
                    if l.len() >= DESENHOS_MAX {
                        l.remove(0);
                    }
                    l.push(d.clone());
                }
            }
            D::ModoCamera { mode } => {
                self.cameras.primeira_pessoa = *mode == 1;
                self.camera.invalidar();
                self.forcar_camera();
            }
            D::Cinema(c) => self.filmar_tomada(c),
            D::CameraNormal => {
                self.interromper_cena();
            }
            D::ObservarComeca => self.observar(true),
            D::ObservarFim => self.observar(false),
            D::ModoOlimpiada { mode } => self.observar(*mode == 3),
            D::Hora { minutes, ratio } => self.mundo.ceu.hora = Some((*minutes, *ratio, agora)),
            D::CeuSeteSelos { value } => self.mundo.ceu.sete_selos = Some(*value),
            D::CeuVermelho { duration } => {
                self.mundo.ceu.vermelho_ate = agora + f64::from((*duration).max(2));
            }
            D::PescaPuxada { id, anim } => match anim {
                1 => self.gesto_de_pesca(*id, Gesto::Atacando),
                2 => self.gesto_de_pesca(*id, Gesto::Conjurando),
                _ => {}
            },
            D::TituloDaOficina { id, title } => {
                self.colocar_placa(*id, TipoLoja::Manufatura, title);
            }
            D::Prova { items } => {
                self.mundo.prova = Some((items.clone(), agora + PROVA_S));
                self.mundo.roupa_mudou = true;
            }
            D::EventoTutorial { event_id } => self.mundo.tutorial = *event_id,
        }
    }

    /// O que uma mensagem de movimento ou morte encerra, antes de valer.
    pub(super) fn interrompe(&mut self, m: &Servidor) {
        let meu = self.eu.id;
        match m {
            Servidor::Andar(a) => self.pescar(a.id, None),
            Servidor::Teleporte(p) => {
                self.pescar(p.id, None);
                if Some(p.id) == meu {
                    self.mirando = None;
                    self.interromper_cena();
                }
            }
            Servidor::Morreu(d) => {
                self.pescar(d.id, None);
                if Some(d.id) == meu {
                    self.interromper_cena();
                    if self.observando() {
                        self.observar(false);
                    }
                }
            }
            _ => {}
        }
    }

    pub(super) fn gesto_de_pesca(&mut self, id: i32, gesto: Gesto) {
        let agora = self.agora;
        if let Some(c) = self.seres.mudar(id).filter(|c| !c.morto) {
            c.acao = Some(Acao {
                gesto,
                ate: agora + GESTO_DE_PESCA_S,
                ritmo: 1.0,
            });
            c.golpe = None;
            c.gesto = gesto;
            c.gesto_desde = agora;
            c.ritmo = 1.0;
        }
    }

    fn fim_da_pesca(&mut self, id: i32, venceu: bool) {
        if let Some(c) = self.seres.mudar(id).filter(|c| !c.morto) {
            c.acao = None;
            self.emote(id, if venceu { VITORIA } else { TRISTEZA });
        }
    }

    /// Giro ou zoom do jogador, se o tutorial espera: avisa uma vez.
    pub(super) fn tutorial(&mut self, bit: i32) {
        if self.mundo.tutorial & bit != 0 {
            self.mundo.tutorial ^= bit;
            self.saidas.push(Pedido::TutorialEvent { event_id: bit });
        }
    }

    /// Título sobre a cabeça (o de NPC sem `titleUpdate` vem das tabelas do cliente).
    #[must_use]
    pub fn titulo(&self, id: i32) -> Option<&str> {
        let de_jogador = || match self.seres.aparencia(id) {
            Some(Aparencia::Jogador(j)) => Some(j.title.as_str()),
            _ => None,
        };
        self.mundo
            .titulos
            .get(&id)
            .map(String::as_str)
            .or_else(de_jogador)
            .filter(|t| !t.is_empty())
    }

    /// Números dos brasões (clã, aliança); 0 é nenhum.
    #[must_use]
    pub fn brasoes(&self, id: i32) -> (i32, i32) {
        self.mundo.brasoes.get(&id).copied().unwrap_or_default()
    }

    /// DDS em base64, depois que a página o pediu e o servidor mandou.
    #[must_use]
    pub fn imagem_do_brasao(&self, tipo: TipoBrasao, brasao: i32) -> Option<&str> {
        self.mundo.imagens.get(&(tipo, brasao)).map(String::as_str)
    }

    /// Com a aura de herói.
    #[must_use]
    pub fn heroi(&self, id: i32) -> bool {
        self.mundo.herois.contains(&id)
    }

    #[must_use]
    pub fn cubicos(&self, id: i32) -> &[i32] {
        self.mundo.cubicos.get(&id).map_or(&[], Vec::as_slice)
    }

    /// Zona de paz (cidade): névoa de cidade e botão de serviços.
    #[must_use]
    pub fn em_paz(&self) -> bool {
        self.mundo.paz
    }

    /// Efeitos de mapa que o servidor acendeu (armadilhas dos castelos).
    #[must_use]
    pub fn eventos(&self) -> &[i32] {
        &self.mundo.eventos
    }

    #[must_use]
    pub fn ceu(&self) -> Ceu {
        self.mundo.ceu
    }

    /// Desenhos de depuração do GM.
    pub fn desenhos(&self) -> impl Iterator<Item = &Desenho> {
        self.mundo.desenhos.iter()
    }

    /// Segmentos das cercas, na cena. Aloca: peça quando mudar, não a cada quadro.
    #[must_use]
    pub fn linhas_das_cercas(&self) -> Vec<[Vec3; 2]> {
        let mut saida = Vec::new();
        let lugar = |c: &Cerca| (c.x, c.y, c.z, c.size_x, c.size_y);
        let cercas = &self.mundo.cercas;
        for (i, c) in cercas.iter().enumerate() {
            if !matches!(c.tipo, 1 | 2) || cercas[..i].iter().any(|a| lugar(a) == lugar(c)) {
                continue;
            }
            let camadas = cercas.iter().filter(|a| lugar(a) == lugar(c)).count();
            linhas_de_uma(c, camadas, &mut saida);
        }
        saida
    }
}

fn linhas_de_uma(c: &Cerca, camadas: usize, saida: &mut Vec<[Vec3; 2]>) {
    let (x, y, z) = (f64::from(c.x), f64::from(c.y), f64::from(c.z));
    let (mx, my) = (f64::from(c.size_x) / 2.0, f64::from(c.size_y) / 2.0);
    let topo = z + ALTURA_MINIMA.max(CAMADA * camadas as f64);
    let cantos = [
        (x - mx, y - my),
        (x + mx, y - my),
        (x + mx, y + my),
        (x - mx, y + my),
    ];
    let cena = |px: f64, py: f64, h: f64| (glam::DVec3::new(px, h, -py) * M).as_vec3();
    for (i, &(ax, ay)) in cantos.iter().enumerate() {
        let (bx, by) = cantos[(i + 1) % 4];
        let postes = if c.tipo == 2 {
            ((bx - ax).hypot(by - ay) / PASSO_DOS_POSTES)
                .round()
                .clamp(1.0, POSTES_MAX)
        } else {
            1.0
        };
        for p in 0..postes as u32 {
            let t = f64::from(p) / postes;
            let (px, py) = (ax + (bx - ax) * t, ay + (by - ay) * t);
            saida.push([cena(px, py, z), cena(px, py, topo)]);
        }
        if c.tipo == 2 {
            for h in [topo, (z + topo) / 2.0] {
                saida.push([cena(ax, ay, h), cena(bx, by, h)]);
            }
        }
    }
}
