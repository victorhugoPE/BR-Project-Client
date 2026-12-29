//! Que mapas carregar, soltar e quando a cortina sai (cliente anterior `app/streaming.js`, `app/scene-load.js`,
//! `world-ready.js`). Puro: recebe posições e avisos da carga, devolve ordens. Tempo em segundos.
use crate::zona::{self, Rastreador};
use std::collections::{BTreeMap, BTreeSet, HashSet};

/// Passado isto, a cortina sai mesmo com algo quebrado (`WORLD_READY_CAP_MS`).
const CORTINA_MAXIMA_S: f64 = 30.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Motivo {
    Entrada,
    Teleporte,
    Fronteira,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Papel {
    Centro,
    /// Só o chão já misturado, visto de longe.
    Anel,
    /// Vizinho quente: os arquivos vêm para o aparelho e a geodata para as regras.
    Aquecer,
    /// Vizinho completo na tela, antes de o jogador chegar.
    Vizinho,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Ordem {
    Carregar {
        id: u32,
        tile: String,
        papel: Papel,
        jogador: [f32; 2],
        /// Chão de vizinho que a cortina está esperando.
        urgente: bool,
    },
    Cancelar(u32),
    RemoverCentro(String),
    RemoverAnel(String),
    /// O vizinho pronto vira o mapa em que se está: nada é apagado.
    Promover(String),
    /// Vizinho longe demais: fica só o chão (`chao`), ou nada.
    Desmontar {
        tile: String,
        chao: bool,
    },
    GeodataFora(String),
    /// `{op:'sceneReady'}`: o gateway segura o `Appearing` até aqui.
    CenaPronta,
    /// Cortina baixou (para estatísticas).
    Cortina {
        motivo: Motivo,
        tile: String,
    },
    Revelou {
        motivo: Motivo,
        tile: String,
    },
    Falhou(String),
    /// A lista de mapas não veio: pedir outra vez.
    PedirIndice,
}

/// Pede de novo o que falhou, esperando cada vez mais (1, 2, 4... até 30 s).
#[derive(Debug, Default, Clone, Copy)]
struct Repeticao {
    vezes: u32,
    /// Falhou e ainda não há hora marcada.
    marcar: bool,
    quando: Option<f64>,
}

impl Repeticao {
    fn falhou(&mut self) {
        self.vezes += 1;
        self.marcar = true;
    }

    /// Falhou há pouco: ainda não é hora de tentar.
    fn esperando(&self) -> bool {
        self.marcar || self.quando.is_some()
    }

    /// Verdadeiro uma vez, quando chega a hora.
    fn vencida(&mut self, agora: f64) -> bool {
        if std::mem::take(&mut self.marcar) {
            let espera = f64::from(1u32 << (self.vezes - 1).min(5)).min(30.0);
            self.quando = Some(agora + espera);
        }
        self.quando.take_if(|q| agora >= *q).is_some()
    }
}

#[derive(Debug)]
struct Trabalho {
    tile: String,
    papel: Papel,
    parte: f32,
}

#[derive(Debug)]
struct Cortina {
    motivo: Motivo,
    desde: f64,
    avisar_servidor: bool,
    /// Tudo chegou: falta um quadro desenhado com tudo na placa.
    completa: bool,
}

#[derive(Debug, Default)]
pub struct Fluxo {
    disponiveis: Option<HashSet<String>>,
    zona: Rastreador,
    centro: Option<String>,
    cortina: Option<Cortina>,
    /// Sabe-se depois do `scene.json`: masmorra não tem anel.
    interior: bool,
    trabalhos: BTreeMap<u32, Trabalho>,
    /// Vizinhos com chão na tela (simples ou completo).
    anel: BTreeSet<String>,
    /// Vizinhos completos na tela.
    montados: BTreeSet<String>,
    /// Masmorras vizinhas: não se veem de fora.
    interiores: BTreeSet<String>,
    repetir_vizinho: BTreeMap<String, Repeticao>,
    geodados: BTreeSet<String>,
    jogador: [f64; 2],
    proximo_id: u32,
    ordens: Vec<Ordem>,
    repetir_centro: Repeticao,
    repetir_indice: Repeticao,
    /// Lugar do personagem marcado na seleção, à espera da lista de mapas.
    adiantado: Option<[f64; 2]>,
    /// `sceneReady` sem carga (o destino já estava na tela): sai depois de um quadro.
    avisar_no_quadro: bool,
}

impl Fluxo {
    #[must_use]
    pub fn novo(celular: bool) -> Self {
        let mut f = Self::default();
        f.zona.celular = celular;
        f
    }

    pub fn definir_celular(&mut self, celular: bool) {
        self.zona.celular = celular;
    }

    pub fn centro(&self) -> Option<&str> {
        self.centro.as_deref()
    }

    /// Completo na tela, ou a caminho: o centro e os vizinhos montados.
    pub fn na_tela(&self, tile: &str) -> bool {
        self.centro() == Some(tile)
            || self.montados.contains(tile)
            || self
                .trabalho(Papel::Vizinho)
                .is_some_and(|(_, t)| t == tile)
    }

    pub fn carregando(&self) -> bool {
        self.cortina.is_some()
    }

    /// A cortina passou do limite: sai mesmo com algo sem subir.
    pub fn vencida(&self, agora: f64) -> bool {
        self.cortina
            .as_ref()
            .is_some_and(|c| agora - c.desde > CORTINA_MAXIMA_S)
    }

    pub fn ordens(&mut self) -> std::vec::Drain<'_, Ordem> {
        self.ordens.drain(..)
    }

    /// Lista de mapas do servidor de arquivos; o que esperava por ela começa.
    pub fn disponiveis(&mut self, mapas: impl IntoIterator<Item = String>) {
        self.disponiveis = Some(mapas.into_iter().collect());
        self.repetir_indice = Repeticao::default();
        if let Some(c) = self.centro.clone() {
            self.pedir_centro(&c);
        }
        if let Some(p) = self.adiantado.take() {
            self.adiantar(p);
        }
    }

    /// Na seleção de personagem: o mapa de `p` vem para o aparelho antes do clique em Iniciar.
    pub fn adiantar(&mut self, p: [f64; 2]) {
        if self.centro.is_some() || !p.iter().all(|v| v.is_finite()) {
            return;
        }
        if self.disponiveis.is_none() {
            self.adiantado = Some(p);
            return;
        }
        let tile = zona::do_ponto(p);
        self.cancelar(|t, papel| papel == Papel::Aquecer && t != tile);
        let vindo = self.trabalhos.values().any(|t| t.tile == tile);
        if !vindo && !self.geodados.contains(&tile) && self.tem(&tile) {
            self.jogador = p;
            self.pedir(&tile, Papel::Aquecer);
        }
    }

    fn tem(&self, tile: &str) -> bool {
        self.disponiveis.as_ref().is_some_and(|d| d.contains(tile))
    }

    fn pedir(&mut self, tile: &str, papel: Papel) {
        self.proximo_id += 1;
        let id = self.proximo_id;
        self.trabalhos.insert(
            id,
            Trabalho {
                tile: tile.to_owned(),
                papel,
                parte: 0.0,
            },
        );
        self.ordens.push(Ordem::Carregar {
            id,
            tile: tile.to_owned(),
            papel,
            jogador: [self.jogador[0] as f32, self.jogador[1] as f32],
            urgente: papel == Papel::Anel && self.cortina.is_some(),
        });
    }

    fn cancelar(&mut self, quais: impl Fn(&str, Papel) -> bool) {
        let fora: Vec<u32> = self
            .trabalhos
            .iter()
            .filter(|(_, t)| quais(&t.tile, t.papel))
            .map(|(id, _)| *id)
            .collect();
        for id in fora {
            self.trabalhos.remove(&id);
            self.ordens.push(Ordem::Cancelar(id));
        }
    }

    fn pedir_centro(&mut self, tile: &str) {
        if self.disponiveis.is_none() {
            return;
        }
        if self.tem(tile) {
            self.pedir(tile, Papel::Centro);
        } else {
            self.ordens.push(Ordem::Falhou(tile.to_owned()));
        }
    }

    fn trabalho(&self, papel: Papel) -> Option<(u32, &str)> {
        self.trabalhos
            .iter()
            .find(|(_, t)| t.papel == papel)
            .map(|(id, t)| (*id, t.tile.as_str()))
    }

    fn desmontar(&mut self, tile: &str) {
        let subindo = self
            .trabalho(Papel::Vizinho)
            .is_some_and(|(_, t)| t == tile);
        self.cancelar(|t, p| p == Papel::Vizinho && t == tile);
        if self.montados.remove(tile) || subindo {
            self.ordens.push(Ordem::Desmontar {
                tile: tile.to_owned(),
                chao: self.anel.contains(tile),
            });
        }
    }

    /// Deixa prontos os vizinhos mais próximos, um por vez, depois que o mapa central chegou.
    fn montar_vizinhos(&mut self, p: [f64; 2], agora: f64) {
        for r in self.repetir_vizinho.values_mut() {
            r.vencida(agora);
        }
        let lim = zona::limites(self.zona.celular);
        let quentes = self.zona.quentes(p);
        // `quentes` vem do mais perto ao mais longe.
        let ficam: Vec<&String> = quentes
            .iter()
            .filter(|t| self.montados.contains(*t))
            .enumerate()
            .filter(|(i, t)| {
                let d = zona::distancia(p, t);
                d <= lim.desmontar && (*i < lim.longe || d <= lim.perto_demais)
            })
            .map(|(_, t)| t)
            .collect();
        let sobra: Vec<String> = self
            .montados
            .iter()
            .filter(|t| !ficam.contains(t))
            .cloned()
            .collect();
        for t in sobra {
            self.desmontar(&t);
        }
        if self.trabalho(Papel::Centro).is_some() || self.repetir_centro.vezes > 0 {
            return;
        }
        let subindo = self.trabalho(Papel::Vizinho).map(|(_, t)| t.to_owned());
        let alvo = quentes.into_iter().find(|t| {
            zona::distancia(p, t) <= lim.montar
                && subindo.as_ref() != Some(t)
                && !self.montados.contains(t)
                && !self.interiores.contains(t)
                && !self
                    .repetir_vizinho
                    .get(t)
                    .is_some_and(Repeticao::esperando)
        });
        let Some(alvo) = alvo else { return };
        let vale = |t: &str| zona::distancia(p, t) > zona::distancia(p, &alvo) + zona::VANTAGEM;
        if let Some(t) = subindo {
            if !vale(&t) {
                return;
            }
            self.desmontar(&t);
        }
        let cabem = if zona::distancia(p, &alvo) <= lim.perto {
            lim.montados
        } else {
            lim.longe
        };
        if self.montados.len() >= cabem {
            let pior = self
                .montados
                .iter()
                .max_by(|a, b| zona::distancia(p, a).total_cmp(&zona::distancia(p, b)))
                .filter(|t| vale(t))
                .cloned();
            let Some(pior) = pior else { return };
            self.desmontar(&pior);
        }
        self.cancelar(|t, papel| papel == Papel::Aquecer && t == alvo);
        self.pedir(&alvo, Papel::Vizinho);
    }

    /// Cruzou a divisa a pé: o vizinho já está na tela e passa a ser o centro. O mapa de trás fica.
    fn atravessar(&mut self, tile: String) {
        for t in self.trabalhos.values_mut() {
            if t.papel == Papel::Centro {
                t.papel = Papel::Vizinho;
            }
        }
        if let Some(velho) = self.centro.take() {
            if !self.trabalhos.values().any(|t| t.tile == velho) {
                self.montados.insert(velho.clone());
            }
            self.anel.insert(velho);
        }
        self.anel.remove(&tile);
        self.cancelar(|t, p| t == tile && matches!(p, Papel::Aquecer | Papel::Anel));
        self.centro = Some(tile.clone());
        self.repetir_centro = Repeticao::default();
        let vindo = self
            .trabalhos
            .values_mut()
            .find(|t| t.papel == Papel::Vizinho && t.tile == tile);
        let subindo = vindo.is_some();
        if let Some(t) = vindo {
            t.papel = Papel::Centro;
        }
        let pronto = self.montados.remove(&tile);
        self.ordens.push(Ordem::Promover(tile.clone()));
        if !pronto && !subindo {
            // Não deu tempo (rede lenta): o chão simples fica até o completo chegar.
            self.pedir_centro(&tile);
        }
        self.acertar_anel(&tile);
    }

    /// Os oito vizinhos do centro têm chão. Quem deixou de ser vizinho sai já atrás da cortina, ou
    /// quando some na neblina.
    fn acertar_anel(&mut self, tile: &str) {
        let querido: BTreeSet<String> = if self.interior {
            BTreeSet::new()
        } else {
            zona::vizinhos(tile)
                .into_iter()
                .filter(|t| self.tem(t))
                .collect()
        };
        self.cancelar(|t, p| p == Papel::Anel && !querido.contains(t));
        if self.interior || self.cortina.is_some() {
            let sobra: Vec<String> = self.anel.difference(&querido).cloned().collect();
            for t in sobra {
                self.tirar_do_anel(&t);
            }
        }
        for t in querido {
            let pedido = self
                .trabalhos
                .values()
                .any(|x| x.papel == Papel::Anel && x.tile == t);
            if !pedido && !self.anel.contains(&t) {
                self.pedir(&t, Papel::Anel);
            }
        }
    }

    fn tirar_do_anel(&mut self, tile: &str) {
        self.desmontar(tile);
        if self.anel.remove(tile) {
            self.ordens.push(Ordem::RemoverAnel(tile.to_owned()));
        }
    }

    /// Troca o mapa central atrás da cortina.
    fn trocar(&mut self, tile: String, motivo: Motivo, agora: f64, avisar_servidor: bool) {
        // Na entrada o que a seleção adiantou segue: cancelar agora jogaria fora o que está a
        // caminho, antes de a carga do centro pedir o mesmo.
        let segue = motivo == Motivo::Entrada;
        self.cancelar(|t, p| p == Papel::Centro || (p == Papel::Aquecer && t == tile && !segue));
        if let Some(velho) = self.centro.take() {
            self.ordens.push(Ordem::RemoverCentro(velho));
        }
        let mut fora: Vec<String> = self.montados.iter().cloned().collect();
        fora.extend(self.trabalho(Papel::Vizinho).map(|(_, t)| t.to_owned()));
        for t in fora {
            self.desmontar(&t);
        }
        // O destino deixa de ser vizinho.
        self.cancelar(|t, p| p == Papel::Anel && t == tile);
        if self.anel.remove(&tile) {
            self.ordens.push(Ordem::RemoverAnel(tile.clone()));
        }
        self.centro = Some(tile.clone());
        self.interior = false;
        self.repetir_centro = Repeticao::default();
        self.cortina = Some(Cortina {
            motivo,
            desde: agora,
            avisar_servidor,
            completa: false,
        });
        self.avisar_no_quadro = false;
        self.ordens.push(Ordem::Cortina {
            motivo,
            tile: tile.clone(),
        });
        self.pedir_centro(&tile);
    }

    /// `enterWorld`.
    pub fn entrar(&mut self, p: [f64; 2], agora: f64) {
        self.jogador = p;
        self.adiantado = None;
        let tile = zona::do_ponto(p);
        self.soltar_vizinhanca(&tile);
        if self.centro.as_deref() == Some(&tile) && self.cortina.is_none() {
            return;
        }
        self.zona.recomecar(Some(tile.clone()));
        self.trocar(tile, Motivo::Entrada, agora, false);
    }

    fn soltar_vizinhanca(&mut self, destino: &str) {
        self.zona.recomecar(Some(destino.to_owned()));
        self.cancelar(|t, p| p == Papel::Aquecer && t != destino);
        let fora: Vec<String> = self
            .geodados
            .iter()
            .filter(|t| *t != destino)
            .cloned()
            .collect();
        for t in fora {
            self.geodados.remove(&t);
            self.ordens.push(Ordem::GeodataFora(t));
        }
    }

    /// Teleporte de mim. `antes` é onde o servidor dizia que eu estava.
    pub fn teleporte(&mut self, antes: Option<[f64; 2]>, p: [f64; 2], agora: f64) {
        self.jogador = p;
        let destino = zona::do_ponto(p);
        // O gateway segura o `Appearing` pela visão dele (posição anterior x destino).
        let gateway_espera = antes.is_none_or(|a| zona::do_ponto(a) != destino);
        if self.centro.as_deref() != Some(&destino) && self.tem(&destino) {
            self.soltar_vizinhanca(&destino);
            self.trocar(destino, Motivo::Teleporte, agora, gateway_espera);
        } else if gateway_espera {
            match &mut self.cortina {
                Some(c) => c.avisar_servidor = true,
                None => self.avisar_no_quadro = true,
            }
        }
    }

    /// Uma vez por quadro, com o meu personagem no mundo (`p`, `v` em L2).
    pub fn passo(&mut self, p: [f64; 2], v: [f64; 2], agora: f64) {
        self.jogador = p;
        self.repetir(agora);
        self.vencer(agora);
        let Some(disponiveis) = &self.disponiveis else {
            return;
        };
        if self.cortina.is_some() || self.interior || self.centro.is_none() {
            return;
        }
        let passo = self.zona.passo(p, v, agora, disponiveis);
        for tile in passo.soltar {
            self.cancelar(|t, papel| papel == Papel::Aquecer && t == tile);
            self.desmontar(&tile);
        }
        if let Some(tile) = passo.trocar_para.filter(|t| self.tem(t)) {
            if self.interiores.contains(&tile) {
                self.trocar(tile, Motivo::Fronteira, agora, false);
                return;
            }
            self.atravessar(tile);
        }
        self.montar_vizinhos(p, agora);
        for tile in passo.esquentar {
            let vindo = self.montados.contains(&tile)
                || self
                    .trabalhos
                    .values()
                    .any(|t| t.tile == tile && t.papel != Papel::Anel);
            // No computador ele já vem completo, na vez dele.
            if !vindo && self.zona.celular {
                self.pedir(&tile, Papel::Aquecer);
            }
        }
        self.soltar_chao_distante(p);
        let solta = zona::limites(self.zona.celular).soltar;
        let longe: Vec<String> = self
            .geodados
            .iter()
            .filter(|t| Some(t.as_str()) != self.centro() && zona::distancia(p, t) > solta)
            .cloned()
            .collect();
        for t in longe {
            self.geodados.remove(&t);
            self.ordens.push(Ordem::GeodataFora(t));
        }
    }

    fn soltar_chao_distante(&mut self, p: [f64; 2]) {
        let Some(centro) = self.centro.as_deref() else {
            return;
        };
        let alcance = zona::limites(self.zona.celular).chao;
        let vizinhos = zona::vizinhos(centro);
        let longe: Vec<String> = self
            .anel
            .iter()
            .filter(|t| !vizinhos.contains(t) && zona::distancia(p, t) > alcance)
            .cloned()
            .collect();
        for t in longe {
            self.tirar_do_anel(&t);
        }
    }

    fn repetir(&mut self, agora: f64) {
        if self.repetir_indice.vencida(agora) {
            self.ordens.push(Ordem::PedirIndice);
        }
        if self.repetir_centro.vencida(agora)
            && let Some(tile) = self.centro.clone()
        {
            self.pedir_centro(&tile);
        }
    }

    fn vencer(&mut self, agora: f64) {
        // Centro que falhou: a cortina fica até ele vir, senão o mundo aparece vazio.
        let falhou = self.repetir_centro.vezes > 0;
        if let Some(c) = &mut self.cortina
            && !falhou
            && !c.completa
            && agora - c.desde > CORTINA_MAXIMA_S
            && self.disponiveis.is_some()
        {
            c.completa = true;
        }
    }

    fn papel(&self, id: u32) -> Option<(&str, Papel)> {
        self.trabalhos.get(&id).map(|t| (t.tile.as_str(), t.papel))
    }

    /// O que chegou com este número ainda é querido? Cancelado responde `None`.
    pub fn destino(&self, id: u32) -> Option<(String, Papel)> {
        self.papel(id).map(|(t, p)| (t.to_owned(), p))
    }

    pub fn chegou_geodata(&mut self, tile: &str) {
        self.geodados.insert(tile.to_owned());
    }

    /// O `scene.json` do centro chegou: decide o anel. O de um vizinho diz se ele se vê de fora.
    pub fn info(&mut self, id: u32, interior: bool) {
        match self.destino(id) {
            Some((tile, Papel::Centro)) => {
                self.interior = interior;
                self.acertar_anel(&tile);
            }
            Some((tile, Papel::Vizinho)) if interior => {
                self.interiores.insert(tile.clone());
                self.desmontar(&tile);
            }
            _ => {}
        }
    }

    pub fn progresso(&mut self, id: u32, parte: f32) {
        if let Some(t) = self.trabalhos.get_mut(&id) {
            t.parte = parte;
        }
    }

    pub fn terminou(&mut self, id: u32, ok: bool) {
        // O número 0 é a lista de mapas.
        if id == 0 && !ok && self.disponiveis.is_none() {
            self.repetir_indice.falhou();
        }
        let Some(t) = self.trabalhos.remove(&id) else {
            return;
        };
        match t.papel {
            Papel::Anel if ok => {
                self.anel.insert(t.tile);
            }
            Papel::Centro if !ok => {
                self.repetir_centro.falhou();
                self.ordens.push(Ordem::Falhou(t.tile));
            }
            Papel::Centro => self.repetir_centro = Repeticao::default(),
            Papel::Vizinho if ok => {
                self.repetir_vizinho.remove(&t.tile);
                self.anel.insert(t.tile.clone());
                self.montados.insert(t.tile);
            }
            Papel::Vizinho => {
                self.repetir_vizinho
                    .entry(t.tile.clone())
                    .or_default()
                    .falhou();
                self.ordens.push(Ordem::Desmontar {
                    chao: self.anel.contains(&t.tile),
                    tile: t.tile,
                });
            }
            _ => {}
        }
        // Centro que falhou deixa a cortina até a nova tentativa dar certo.
        let resta = self
            .trabalhos
            .values()
            .any(|t| matches!(t.papel, Papel::Centro | Papel::Anel));
        let centro_falhou = self.repetir_centro.vezes > 0;
        if let Some(c) = &mut self.cortina
            && !resta
            && !centro_falhou
        {
            c.completa = true;
        }
    }

    /// Cargas em curso, para o diagnóstico: mapa, papel e fração.
    #[must_use]
    pub fn em_curso(&self) -> Vec<String> {
        self.trabalhos
            .values()
            .map(|t| format!("{} {:?} {:.2}", t.tile, t.papel, t.parte))
            .collect()
    }

    /// Fração para a janela de carregamento; `None` sem cortina. Só o quadro final dá 1.
    pub fn parte(&self) -> Option<f32> {
        self.cortina.as_ref()?;
        let centro = self
            .trabalhos
            .values()
            .find(|t| t.papel == Papel::Centro)
            .map(|t| t.parte);
        let faltam = self
            .trabalhos
            .values()
            .filter(|t| t.papel == Papel::Anel)
            .count();
        let centro = centro.unwrap_or(if self.disponiveis.is_some() { 1.0 } else { 0.0 });
        Some((0.85 * centro + 0.14 * (1.0 - faltam as f32 / 8.0) * centro).min(0.99))
    }

    /// Um quadro foi desenhado com o que já subiu. Verdadeiro: a cortina saiu agora.
    pub fn quadro_desenhado(&mut self) -> bool {
        if std::mem::take(&mut self.avisar_no_quadro) {
            self.ordens.push(Ordem::CenaPronta);
        }
        let Some(c) = self.cortina.take_if(|c| c.completa) else {
            return false;
        };
        if c.avisar_servidor {
            self.ordens.push(Ordem::CenaPronta);
        }
        self.ordens.push(Ordem::Revelou {
            motivo: c.motivo,
            tile: self.centro.clone().unwrap_or_default(),
        });
        true
    }

    /// Fim da sessão: nada fica.
    pub fn limpar(&mut self) {
        self.cancelar(|_, _| true);
        if let Some(t) = self.centro.take() {
            self.ordens.push(Ordem::RemoverCentro(t));
        }
        for t in std::mem::take(&mut self.montados) {
            self.ordens.push(Ordem::Desmontar {
                tile: t,
                chao: false,
            });
        }
        for t in std::mem::take(&mut self.anel) {
            self.ordens.push(Ordem::RemoverAnel(t));
        }
        self.repetir_vizinho.clear();
        for t in std::mem::take(&mut self.geodados) {
            self.ordens.push(Ordem::GeodataFora(t));
        }
        self.zona.recomecar(None);
        self.cortina = None;
        self.repetir_centro = Repeticao::default();
        self.avisar_no_quadro = false;
        self.interior = false;
    }

    /// A placa foi perdida: tudo o que estava nela precisa voltar.
    pub fn recarregar(&mut self, agora: f64) {
        let centro = self.centro.clone();
        self.limpar();
        if let Some(t) = centro {
            self.zona.recomecar(Some(t.clone()));
            self.trocar(t, Motivo::Entrada, agora, false);
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::panic)]
mod testes;
