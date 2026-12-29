//! As telas e o que cada uma mostra.
use crate::camera::{self, Enquadre};
use crate::desenho::{Cena, Chao, FiguraNaPlaca, Pintor, TelaNaPlaca};
use crate::ficha::Figura;
use crate::figura::{Pose, Preparada};
use crate::luz::Estudio;
use crate::memoria::Memoria;
use crate::recados::{Cenario, DoSaguao, Ficha, Medida, ParaSaguao, Situacao, Uso};
use crate::toque::{VistaDaVitrine, VistaDoPalco};
use criaturas::Imagem;
use glam::{Mat4, Vec2, Vec3};
use placa::{Camera, Fase, Parte, Placa, wgpu};
use std::collections::{HashMap, HashSet};

mod alvo;
use alvo::Alvo;

/// Figuras guardadas além das que estão à mostra (os 7 personagens da conta e algumas prévias).
const GUARDADAS: usize = 24;

/// Na criação, escolher outro rosto não troca o personagem: o boneco fica e a vista não volta.
fn so_o_rosto(antes: Option<Ficha>, depois: Option<Ficha>) -> bool {
    match (antes, depois) {
        (Some(a), Some(d)) => a.face != d.face && Ficha { face: d.face, ..a } == d,
        _ => false,
    }
}

/// Janela ainda sem tamanho (0 ou NaN) não pode virar câmera nem nome com NaN.
fn janela(m: Medida) -> (f32, f32) {
    let lado = |v: f32| if v.is_finite() { v.max(1.0) } else { 1.0 };
    (lado(m.largura), lado(m.altura))
}

/// Tamanho da imagem de uma tela, como o `setPixelRatio`/`setSize` de cada arquivo do cliente anterior.
#[must_use]
pub fn pixels(uso: Uso, m: Medida) -> (u32, u32) {
    let dpr = if m.dpr > 0.0 { m.dpr.min(2.0) } else { 1.0 };
    let (w, h) = match uso {
        Uso::Palco => (m.largura, m.altura),
        Uso::Vitrine => (
            if m.largura > 0.0 { m.largura } else { 280.0 }.max(200.0),
            if m.altura > 0.0 { m.altura } else { 390.0 }.max(300.0),
        ),
        // A foto é sempre de 240x320, desenhada com a densidade do aparelho.
        Uso::Retrato => (240.0, 320.0),
    };
    let lado = |v: f32| ((v * dpr).floor() as u32).clamp(1, 8192);
    (lado(w), lado(h))
}

enum Guardada {
    Pedida,
    Falhou,
    Pronta(Box<Pronta>),
}

struct Pronta {
    preparada: Preparada,
    imagens: HashMap<String, Imagem>,
    placa: Option<FiguraNaPlaca>,
    /// O relógio do `mixer` desta figura.
    tempo: f32,
    /// Quando foi mostrada pela última vez, para descartar a mais antiga.
    usada: u64,
}

struct Tela {
    uso: Uso,
    medida: Medida,
    /// Só no palco: a paisagem da página em que ele está de pé.
    cenario: Option<Cenario>,
    ficha: Option<Ficha>,
    /// O que está desenhado: o inventário mantém o boneco antigo enquanto o novo carrega.
    mostrada: Option<Ficha>,
    /// O que está na imagem: enquanto `mostrada` sobe para a placa, o anterior fica.
    desenhada: Option<Ficha>,
    subindo: bool,
    palco: VistaDoPalco,
    vitrine: VistaDaVitrine,
    ativa: bool,
    suja: bool,
    nome: Option<[f32; 2]>,
    pose: Pose,
    placa: Option<TelaNaPlaca>,
    alvo: Option<Alvo>,
}

pub struct Saguao {
    memoria: Memoria,
    pintor: Pintor,
    celular: bool,
    telas: HashMap<u32, Tela>,
    figuras: HashMap<Ficha, Guardada>,
    pedidos: Vec<Ficha>,
    eventos: Vec<DoSaguao>,
    na_passagem: Option<u32>,
    /// Conta os usos de figuras.
    usos: u64,
}

impl Saguao {
    /// `celular`: sem a luz do peito (`Character.noPawnLight`).
    #[must_use]
    pub fn novo(placa: &Placa, celular: bool) -> Self {
        let memoria = Memoria::default();
        Self {
            pintor: Pintor::novo(placa, memoria.clone(), celular),
            memoria,
            celular,
            telas: HashMap::new(),
            figuras: HashMap::new(),
            pedidos: Vec::new(),
            eventos: Vec::new(),
            na_passagem: None,
            usos: 0,
        }
    }

    /// Leva as telas abertas de um saguão cuja placa vai ser trocada. Figuras e alvos eram da
    /// placa antiga: cada tela pede o personagem de novo.
    pub fn herdar(&mut self, velho: Self) {
        for (id, mut t) in velho.telas {
            let ficha = t.ficha.take();
            t.mostrada = None;
            t.desenhada = None;
            t.subindo = false;
            t.placa = None;
            t.alvo = None;
            t.suja = true;
            self.telas.insert(id, t);
            self.mostrar(id, ficha);
        }
    }

    /// A placa caiu: até ela voltar, os palcos mostram "Carregando…" (a página esconde o canvas,
    /// que no Android fica branco por cima de tudo).
    pub fn avisar_queda(&mut self) {
        let palcos = self.telas.iter().filter(|(_, t)| t.uso == Uso::Palco);
        self.eventos
            .extend(palcos.map(|(&tela, _)| DoSaguao::Palco {
                tela,
                situacao: Situacao::Carregando,
            }));
    }

    pub fn receber(&mut self, recado: ParaSaguao) {
        match recado {
            ParaSaguao::TelaNova { tela, uso, medida } => {
                self.telas.insert(
                    tela,
                    Tela {
                        uso,
                        medida,
                        cenario: None,
                        ficha: None,
                        mostrada: None,
                        desenhada: None,
                        subindo: false,
                        palco: VistaDoPalco::default(),
                        vitrine: VistaDaVitrine::default(),
                        ativa: true,
                        suja: true,
                        nome: None,
                        pose: Pose::default(),
                        placa: None,
                        alvo: None,
                    },
                );
            }
            ParaSaguao::TelaTamanho { tela, medida } => {
                if let Some(t) = self.telas.get_mut(&tela) {
                    t.medida = medida;
                    t.suja = true;
                }
            }
            ParaSaguao::Cenario { tela, cenario } => {
                if let Some(t) = self.telas.get_mut(&tela)
                    && t.uso == Uso::Palco
                {
                    // Um cenário que não dá uma câmera não troca o que já está na tela.
                    if cenario.is_none_or(|c| camera::cenario(&c).is_some()) {
                        t.cenario = cenario;
                        t.suja = true;
                        self.nomear(tela);
                    }
                }
            }
            ParaSaguao::TelaFechada { tela } => {
                // O que só esta tela mostrava sai já, como o `remove()` de cada tela do cliente anterior.
                if self.telas.remove(&tela).is_some() {
                    self.soltar_sem_tela();
                }
            }
            ParaSaguao::Mostrar { tela, ficha } => self.mostrar(tela, ficha),
            ParaSaguao::Ativa { tela, ativa } => {
                if let Some(t) = self.telas.get_mut(&tela) {
                    t.ativa = ativa;
                    t.suja = true;
                }
            }
            ParaSaguao::Toque {
                tela,
                fase,
                dedo,
                x,
                y,
            } => {
                if let Some(t) = self.telas.get_mut(&tela)
                    && x.is_finite()
                    && y.is_finite()
                {
                    match t.uso {
                        Uso::Palco => {
                            t.palco.toque(fase, dedo, Vec2::new(x, y), t.medida.altura);
                        }
                        Uso::Vitrine => t.vitrine.toque(fase, dedo, Vec2::new(x, y)),
                        Uso::Retrato => {}
                    }
                    t.suja = true;
                }
            }
            ParaSaguao::Roda { tela, delta } => {
                if let Some(t) = self.telas.get_mut(&tela)
                    && delta.is_finite()
                {
                    match t.uso {
                        Uso::Palco => t.palco.roda(delta),
                        Uso::Vitrine => t.vitrine.roda(delta),
                        Uso::Retrato => {}
                    }
                    t.suja = true;
                }
            }
        }
    }

    fn mostrar(&mut self, tela: u32, mut ficha: Option<Ficha>) {
        let Some(t) = self.telas.get_mut(&tela) else {
            return;
        };
        // A vitrine e o retrato do cliente anterior só olham `rhand`; a seleção também olha `lrhand`.
        if let Some(f) = ficha.as_mut().filter(|_| t.uso != Uso::Palco) {
            f.paperdoll.lrhand = 0;
        }
        let rosto = so_o_rosto(t.ficha, ficha);
        t.ficha = ficha;
        t.suja = true;
        if !rosto {
            t.palco.repor();
            t.vitrine.repor();
        }
        if ficha.is_none() || (t.uso == Uso::Palco && !rosto) {
            t.mostrada = None;
            t.desenhada = None;
        }
        let Some(f) = ficha else {
            // Sem personagem, o nome sai da página.
            self.nomear(tela);
            return;
        };
        self.usos += 1;
        let situacao = match self.figuras.get_mut(&f) {
            Some(Guardada::Pronta(p)) => {
                p.usada = self.usos;
                t.mostrada = Some(f);
                Situacao::Pronto
            }
            Some(Guardada::Pedida) => Situacao::Carregando,
            // Erro anterior: tenta de novo, como o cliente anterior.
            Some(Guardada::Falhou) | None => {
                self.figuras.insert(f, Guardada::Pedida);
                self.pedidos.push(f);
                Situacao::Carregando
            }
        };
        self.eventos.push(DoSaguao::Palco { tela, situacao });
        self.nomear(tela);
    }

    /// Personagens a carregar (`pedido` + `Arquivos::carregar_personagem` + `figura`).
    pub fn pedidos(&mut self) -> Vec<Ficha> {
        std::mem::take(&mut self.pedidos)
    }

    /// Figura que ninguém pediu, ou cuja tela fechou enquanto carregava, é descartada.
    pub fn entregar(&mut self, ficha: Ficha, figura: Figura) {
        if !matches!(self.figuras.get(&ficha), Some(Guardada::Pedida)) {
            return;
        }
        let preparada = Preparada::de(&figura.aparencia);
        // O rosto novo entra no meio do clipe que já estava andando.
        let tempo = self
            .telas
            .values()
            .filter(|t| t.ficha == Some(ficha) && so_o_rosto(t.mostrada, t.ficha))
            .find_map(|t| self.pronta(t))
            .map_or(0.0, |p| p.tempo);
        self.figuras.insert(
            ficha,
            Guardada::Pronta(Box::new(Pronta {
                preparada,
                imagens: figura.texturas,
                placa: None,
                tempo,
                usada: self.usos,
            })),
        );
        self.avisar(ficha, Situacao::Pronto);
        self.aparar();
    }

    pub fn falhou(&mut self, ficha: Ficha) {
        if !matches!(self.figuras.get(&ficha), Some(Guardada::Pedida)) {
            return;
        }
        self.figuras.insert(ficha, Guardada::Falhou);
        self.avisar(ficha, Situacao::Erro);
    }

    fn avisar(&mut self, ficha: Ficha, situacao: Situacao) {
        let ids: Vec<u32> = self
            .telas
            .iter()
            .filter(|(_, t)| t.ficha == Some(ficha))
            .map(|(&id, _)| id)
            .collect();
        for id in ids {
            if let Some(t) = self.telas.get_mut(&id) {
                if situacao == Situacao::Pronto {
                    t.mostrada = Some(ficha);
                }
                t.suja = true;
            }
            self.eventos.push(DoSaguao::Palco { tela: id, situacao });
            self.nomear(id);
        }
    }

    fn alguma_mostra(telas: &HashMap<u32, Tela>, f: Ficha) -> bool {
        telas
            .values()
            .any(|t| [t.ficha, t.mostrada, t.desenhada].contains(&Some(f)))
    }

    /// Uma de cada vez: destruir a reserva inteira num passo travaria a tela.
    fn aparar(&mut self) {
        while self.figuras.len() > GUARDADAS {
            let telas = &self.telas;
            let mais_antiga = self
                .figuras
                .iter()
                .filter(|(f, _)| !Self::alguma_mostra(telas, **f))
                .filter_map(|(f, g)| match g {
                    Guardada::Pronta(p) => Some((p.usada, *f)),
                    Guardada::Falhou => Some((0, *f)),
                    Guardada::Pedida => None,
                })
                .min_by_key(|(usada, _)| *usada);
            let Some((_, f)) = mais_antiga else { break };
            self.figuras.remove(&f);
            self.varrer();
        }
    }

    fn soltar_sem_tela(&mut self) {
        let telas = &self.telas;
        self.figuras.retain(|f, _| Self::alguma_mostra(telas, *f));
        let figuras = &self.figuras;
        self.pedidos.retain(|f| figuras.contains_key(f));
        self.varrer();
    }

    /// Destrói as texturas que nenhuma figura na placa usa.
    fn varrer(&mut self) {
        let mut usadas = HashSet::new();
        for g in self.figuras.values() {
            if let Guardada::Pronta(p) = g {
                usadas.extend(p.placa.iter().flat_map(|p| p.texturas()).cloned());
                // Quem ainda está subindo também segura as suas.
                usadas.extend(p.imagens.keys().cloned());
            }
        }
        self.pintor.manter(&usadas);
    }

    /// (buffers e texturas que o saguão tem na placa, bytes).
    #[must_use]
    pub fn memoria(&self) -> (usize, usize) {
        self.memoria.vivos()
    }

    /// Anda os clipes, a aproximação e a posição do nome.
    pub fn avancar(&mut self, dt: f32) {
        let dt = dt.clamp(0.0, 0.1);
        let mut ids: Vec<u32> = self.telas.keys().copied().collect();
        ids.sort_unstable();
        let mut andadas: Vec<Ficha> = Vec::new();
        for id in ids {
            let Some(t) = self.telas.get_mut(&id) else {
                continue;
            };
            // O retrato é uma foto em repouso: não anda.
            if !t.ativa || t.uso == Uso::Retrato {
                continue;
            }
            t.palco.avancar(dt);
            let Some(f) = t.mostrada else { continue };
            if let Some(Guardada::Pronta(p)) = self.figuras.get_mut(&f) {
                if !andadas.contains(&f) {
                    p.tempo += dt;
                    andadas.push(f);
                }
                t.suja = true;
            }
            self.nomear(id);
        }
    }

    fn pronta(&self, t: &Tela) -> Option<&Pronta> {
        match self.figuras.get(&t.mostrada?)? {
            Guardada::Pronta(p) => Some(p),
            _ => None,
        }
    }

    fn enquadre(t: &Tela, p: &Preparada, cabeca: Vec3) -> Enquadre {
        let (w, h) = pixels(t.uso, t.medida);
        match t.uso {
            Uso::Palco => {
                let (w, h) = janela(t.medida);
                t.cenario
                    .as_ref()
                    .and_then(camera::cenario)
                    .unwrap_or_else(|| camera::palco(p.altura_m, t.palco.aproximacao, w, h))
            }
            Uso::Vitrine => camera::vitrine(p.altura_m, t.vitrine.distancia, w as f32 / h as f32),
            Uso::Retrato => camera::retrato(cabeca, p.altura_m, w as f32 / h as f32),
        }
    }

    fn nomear(&mut self, id: u32) {
        let Some(t) = self.telas.get(&id).filter(|t| t.uso == Uso::Palco) else {
            return;
        };
        let lugar = self.pronta(t).map(|p| {
            let e = Self::enquadre(t, &p.preparada, Vec3::ZERO);
            let (w, h) = janela(t.medida);
            e.na_tela(Vec3::Y * (p.preparada.altura_m * 1.07), w, h)
        });
        if lugar != t.nome {
            if let Some(t) = self.telas.get_mut(&id) {
                t.nome = lugar;
            }
            self.eventos.push(DoSaguao::Nome { tela: id, lugar });
        }
    }

    pub fn eventos(&mut self) -> Vec<DoSaguao> {
        std::mem::take(&mut self.eventos)
    }

    /// Telas que mudaram desde o último `pintar`.
    pub fn sujas(&self) -> impl Iterator<Item = u32> + '_ {
        self.telas.iter().filter(|(_, t)| t.suja).map(|(&id, _)| id)
    }

    /// Tamanho em pontos da imagem de `tela`.
    #[must_use]
    pub fn tamanho(&self, tela: u32) -> Option<(u32, u32)> {
        self.telas.get(&tela).map(|t| pixels(t.uso, t.medida))
    }

    /// Sobe o que falta e escreve a pose e a luz; devolve a câmera. `None`: tela vazia.
    fn preparar_tela(&mut self, placa: &Placa, id: u32) -> Option<Camera> {
        let t = self.telas.get_mut(&id)?;
        t.subindo = false;
        let Some(nova) = t.mostrada else {
            t.desenhada = None;
            return None;
        };
        if let Some(Guardada::Pronta(p)) = self.figuras.get_mut(&nova)
            && p.placa.is_none()
        {
            if self.pintor.subir_texturas(placa, &mut p.imagens) {
                p.placa = Some(self.pintor.subir(placa, &p.preparada));
                // Já estão na placa; a memória do wasm não encolhe se as guardarmos.
                p.imagens = HashMap::new();
            } else {
                t.subindo = true;
            }
        }
        if !t.subindo {
            t.desenhada = Some(nova);
        }
        let Guardada::Pronta(p) = self.figuras.get_mut(&t.desenhada?)? else {
            return None;
        };
        // Parada em repouso no retrato: o `mixer` da foto nunca é avançado no cliente anterior.
        let tempo = (t.uso != Uso::Retrato).then_some(p.tempo);
        p.preparada.posar(tempo, &mut t.pose);
        let cabeca = p.preparada.cabeca(&t.pose);
        let enquadre = Self::enquadre(t, &p.preparada, cabeca);
        let giro = Mat4::from_rotation_y(match t.uso {
            Uso::Palco => t.palco.giro(),
            Uso::Vitrine => t.vitrine.giro,
            Uso::Retrato => 0.0,
        });
        let estudio = match (t.uso, &t.cenario) {
            (Uso::Palco, Some(c)) => {
                Estudio::cenario_na_hora(Vec3::from_array(c.sol), c.tarde, c.noite)
            }
            (Uso::Palco, None) => Estudio::palco(),
            _ => Estudio::vitrine(),
        };
        let cena = Cena::nova(
            &estudio,
            giro * p.preparada.raiz,
            // Ao ar livre não há a luz do peito.
            (!self.celular && t.cenario.is_none()).then_some(giro),
            p.preparada.altura_m * 0.36,
            pixels(t.uso, t.medida),
        );
        let na_placa = t.placa.get_or_insert_with(|| self.pintor.tela(placa));
        self.pintor.escrever(placa, na_placa, &cena, &t.pose.ossos);
        Some(Camera {
            vista_projecao: enquadre.vista_projecao,
            olho: enquadre.olho,
            tempo: 0.0,
        })
    }

    fn desenhar_tela(&self, fase: Fase, passe: &mut wgpu::RenderPass<'_>, id: u32) {
        let Some(t) = self.telas.get(&id) else { return };
        let Some(Guardada::Pronta(p)) = t.desenhada.and_then(|f| self.figuras.get(&f)) else {
            return;
        };
        if let (Some(tela), Some(figura)) = (&t.placa, &p.placa) {
            let chao = match (t.uso, &t.cenario) {
                (Uso::Palco, Some(_)) => Chao::Sombra,
                (Uso::Palco, None) => Chao::Losango,
                _ => Chao::Nada,
            };
            self.pintor.desenhar(fase, passe, tela, figura, chao);
        }
    }

    /// Desenha `tela` em `destino` (formato `placa.formato()`, do tamanho de `tamanho`), com
    /// fundo transparente e alfa já multiplicado.
    pub fn pintar(&mut self, placa: &Placa, tela: u32, destino: &wgpu::TextureView) {
        let camera = self.preparar_tela(placa, tela);
        let Some(t) = self.telas.get_mut(&tela) else {
            return;
        };
        t.suja = t.subindo;
        let tamanho = pixels(t.uso, t.medida);
        let mut alvo = match t.alvo.take() {
            Some(a) if a.tamanho == tamanho => a,
            _ => Alvo::novo(placa, &self.memoria, tamanho),
        };
        alvo.passagem(placa, destino, camera.as_ref(), |passe| {
            for fase in Fase::ORDEM {
                self.desenhar_tela(fase, passe, tela);
            }
        });
        if let Some(t) = self.telas.get_mut(&tela) {
            t.alvo = Some(alvo);
        }
    }

    /// Para usar como `Parte` num `placa::Quadro`: qual tela vai na passagem.
    pub fn definir_na_passagem(&mut self, tela: Option<u32>) {
        self.na_passagem = tela;
    }

    /// A câmera a passar ao `Quadro` para a tela da passagem.
    pub fn camera(&mut self, placa: &Placa, tela: u32) -> Option<Camera> {
        self.preparar_tela(placa, tela)
    }

    /// (desenhos do personagem, bytes de textura na placa).
    #[must_use]
    pub fn contadores(&self, tela: u32) -> (usize, usize) {
        let desenhos = self
            .telas
            .get(&tela)
            .and_then(|t| self.pronta(t))
            .and_then(|p| p.placa.as_ref())
            .map_or(0, FiguraNaPlaca::desenhos);
        (desenhos, self.pintor.bytes_de_textura())
    }
}

impl Parte for Saguao {
    fn preparar(&mut self, placa: &Placa, _camera: &Camera) {
        if let Some(id) = self.na_passagem {
            self.preparar_tela(placa, id);
        }
    }

    fn desenhar(&self, fase: Fase, passe: &mut wgpu::RenderPass<'_>) {
        if let Some(id) = self.na_passagem {
            self.desenhar_tela(fase, passe, id);
        }
    }
}

#[cfg(test)]
#[path = "saguao_testes.rs"]
#[allow(clippy::unwrap_used)]
mod testes_de_placa;

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn trocar_so_o_rosto_mantem_o_boneco() {
        let a = Ficha {
            criacao: true,
            face: Some(0),
            ..Ficha::default()
        };
        let outro_rosto = Ficha { face: Some(2), ..a };
        let outra_raca = Ficha {
            race: 1,
            ..outro_rosto
        };
        assert!(so_o_rosto(Some(a), Some(outro_rosto)));
        assert!(!so_o_rosto(Some(a), Some(outra_raca)));
        assert!(!so_o_rosto(Some(a), Some(a)));
        assert!(!so_o_rosto(None, Some(a)));
    }

    #[test]
    fn imagem_de_cada_tela_como_no_referencia() {
        let m = |largura, altura, dpr| Medida {
            largura,
            altura,
            dpr,
        };
        assert_eq!(pixels(Uso::Palco, m(915.0, 412.0, 2.625)), (1830, 824));
        assert_eq!(pixels(Uso::Vitrine, m(180.0, 0.0, 1.0)), (200, 390));
        assert_eq!(pixels(Uso::Retrato, m(1.0, 1.0, 2.0)), (480, 640));
    }
}
