//! O carregador: recebe pedidos e entrega mapas e corpos por `arquivos`. Roda na segunda tarefa (ou,
//! para comparar, na do motor: `?pesado=0`).
use crate::coisas::{ChaveDeObjeto, ObjetoPronto};
use crate::povo::Chave;
use crate::ser::SerPronto;
use arquivos::mapa::OpcoesDeMapa;
use arquivos::mapa::tipos::{LuzGravada, ParteMapa};
use arquivos::{Arquivos, Bytes, Cancelamento, Erro, Prioridade, Textura, Transporte};
use mundo::chao::ChaoPreparado;
use serde::{Deserialize, Serialize};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::future::Future;
use std::rc::Rc;
use std::sync::Arc;

mod objetos;

/// Gerado por `ferramentas/gerar_classes_do_cubo.py`; sem ele, o golpe sai sem o clarão.
const CLASSES_DO_CUBO: &str = "/rs/dados/efeitos/cubo.json";
/// Primeira espera e teto entre as tentativas do que a rede derrubou.
const ESPERA_MS: u32 = 2_000;
const ESPERA_MAXIMA_MS: u32 = 60_000;

/// Quadros da cachoeira e da água, com o nome do arquivo.
pub const CACHOEIRA: &str = "cachoeira";
pub const AGUA: &str = "agua";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Pedido {
    /// Quais mapas o servidor tem.
    Indice,
    Mapa {
        id: u32,
        tile: String,
        /// Vizinho quente: prioridade baixa e só a geodata volta.
        aquecer: bool,
        /// Vizinho que vai aparecer completo: também de prioridade baixa.
        vizinho: bool,
        jogador: [f32; 2],
    },
    Anel {
        id: u32,
        tile: String,
        /// A cortina espera por ele.
        urgente: bool,
    },
    Cancelar {
        id: u32,
    },
    /// Tabelas de nomes, magias e portas.
    Tabelas,
    Ser {
        chave: Chave,
    },
    /// Textura de efeito solta (anel do alvo).
    Textura {
        nome: String,
    },
    /// Ruído das nuvens, lua e quadros (`Textura` "ceu/ruido", "ceu/lua", [`CACHOEIRA`] e [`AGUA`]).
    Ceu,
    /// O que os efeitos usam depois das malhas (auras de monstro, flecha).
    Extras,
    /// Ícones de cerco e guerra (`pledge.json` e o atlas).
    Icones,
    /// Item no chão, porta ou barco.
    Objeto {
        chave: ChaveDeObjeto,
    },
    /// Tabelas das magias, malhas, fonte dos números e bancos de som.
    Efeitos,
    /// KTX2 cru de uma textura de efeito (`Pacote/nome`).
    TexturaFx {
        nome: String,
    },
    /// `smoke.json` e `audio.json` do mapa.
    Ambiente {
        tile: String,
    },
    /// A placa foi perdida: modelos e texturas já mandados precisam ir de novo.
    /// Luz gravada dos prédios numa variante (hora / 3).
    LuzGravada {
        tile: String,
        folhas: Vec<u32>,
        variante: u8,
    },
    Reiniciar,
}

/// Arquivos pequenos lidos uma vez; vazio se não veio.
#[derive(Debug, Clone, Default)]
pub struct Dados {
    pub nomes: Bytes,
    pub placas: Bytes,
    pub magias: Bytes,
    pub peao: Bytes,
    pub portas: Bytes,
    /// `skillweapons.json`, `itemtypes.json` e `dropmesh.json`.
    pub armas: Bytes,
    pub itens: Bytes,
    pub quedas: Bytes,
    /// `timeenv.json`: cores de cada hora.
    pub ambiente: Bytes,
    /// Ritmo, guarda e gestos dos NPCs; vazio se a pasta de dados não o tem.
    pub monstros: Bytes,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Rede {
    pub pedidos: u64,
    pub bytes: u64,
    pub do_cache: u64,
    pub bytes_do_cache: u64,
    pub corrompidos: u64,
    /// Memória do wasm de quem carregou (só no navegador).
    pub memoria: u64,
}

/// O que são os bytes de uma `Entrega::Bytes`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Assunto {
    /// classes, magias, nativo, tiros, animações, malhas (json e bin), fonte.
    Efeitos,
    /// `bindings.json`, `stepnotify.json`.
    Sons,
    TexturaFx,
    Fumaca,
    /// Os demais emissores do mapa e as malhas deles.
    Emissores,
    MalhasDoMapa,
    MalhasAnimadasDoMapa,
    /// Auras de monstro, classes de NPC, malhas animadas e a flecha.
    Extras,
    AudioDoMapa,
    /// As classes do golpe do cúbico que o `effectclasses.json` não traz.
    ClassesDoCubo,
}

pub enum Entrega {
    Bytes {
        assunto: Assunto,
        nome: String,
        partes: Vec<Bytes>,
    },
    Mapas(Vec<String>),
    Objeto {
        chave: ChaveDeObjeto,
        objeto: Option<Box<ObjetoPronto>>,
    },
    Icones {
        ordem: Vec<String>,
        textura: Arc<Textura>,
    },
    Luz {
        tile: String,
        luzes: Vec<LuzGravada>,
    },
    Parte {
        id: u32,
        tile: String,
        parte: ParteMapa,
        progresso: f32,
    },
    /// Chão já preparado aqui (a parte pesada fica fora da tarefa do jogo). `progresso` `None`:
    /// vizinho visto de longe.
    Chao {
        id: u32,
        tile: String,
        chao: Box<ChaoPreparado>,
        progresso: Option<f32>,
    },
    Dados(Box<Dados>),
    Ser {
        chave: Chave,
        ser: Option<Box<SerPronto>>,
    },
    /// Guarda e gestos de um monstro que já apareceu.
    Clipes {
        chave: Chave,
        modelo: Arc<contratos::modelo::Modelo>,
    },
    Textura {
        nome: String,
        textura: Arc<Textura>,
    },
    Fim {
        id: u32,
        erro: Option<String>,
        /// Texturas e partes opcionais que faltaram.
        faltas: Vec<String>,
        rede: Rede,
    },
}

pub struct Carregador<T> {
    arquivos: Rc<Arquivos<T>>,
    cancelamentos: Rc<RefCell<HashMap<u32, Cancelamento>>>,
    entregar: Rc<dyn Fn(Entrega)>,
    /// As malhas dos emissores são as mesmas para todos os mapas.
    malhas_pedidas: Rc<Cell<bool>>,
}

impl<T> Clone for Carregador<T> {
    fn clone(&self) -> Self {
        Self {
            arquivos: Rc::clone(&self.arquivos),
            cancelamentos: Rc::clone(&self.cancelamentos),
            entregar: Rc::clone(&self.entregar),
            malhas_pedidas: Rc::clone(&self.malhas_pedidas),
        }
    }
}

impl<T: Transporte + 'static> Carregador<T> {
    pub fn novo(arquivos: Arquivos<T>, entregar: Rc<dyn Fn(Entrega)>) -> Self {
        Self {
            arquivos: Rc::new(arquivos),
            cancelamentos: Rc::default(),
            entregar,
            malhas_pedidas: Rc::default(),
        }
    }

    fn rede(&self) -> Rede {
        let m = self.arquivos.pacote.baixador.metricas();
        Rede {
            pedidos: m.pedidos_na_rede,
            bytes: m.bytes_da_rede,
            do_cache: m.acertos_de_cache,
            bytes_do_cache: m.bytes_do_cache,
            corrompidos: m.corrompidos,
            memoria: 0,
        }
    }

    /// Repete enquanto a falha for passageira, esperando cada vez mais. O que não existe (404) ou
    /// veio errado volta na primeira vez.
    async fn insistir<R, F>(&self, mut pedir: impl FnMut() -> F) -> Result<R, Erro>
    where
        F: Future<Output = Result<R, Erro>>,
    {
        let mut espera = ESPERA_MS;
        loop {
            match pedir().await {
                Err(e) if e.passageiro() => {
                    log::warn!("tentando de novo em {espera} ms: {e}");
                    self.arquivos.pacote.baixador.dormir(espera).await;
                    espera = (espera * 2).min(ESPERA_MAXIMA_MS);
                }
                r => return r,
            }
        }
    }

    /// `executar` solta o future no laço do ambiente.
    pub fn pedir<E>(&self, pedido: Pedido, executar: E)
    where
        E: FnOnce(std::pin::Pin<Box<dyn Future<Output = ()>>>),
    {
        let eu = self.clone();
        match pedido {
            Pedido::Cancelar { id } => {
                if let Some(c) = self.cancelamentos.borrow_mut().remove(&id) {
                    c.cancelar();
                }
            }
            Pedido::Reiniciar => self.malhas_pedidas.set(false),
            Pedido::Extras => executar(Box::pin(async move {
                match objetos::extras(&eu.arquivos).await {
                    Ok(partes) => (eu.entregar)(Entrega::Bytes {
                        assunto: Assunto::Extras,
                        nome: String::new(),
                        partes,
                    }),
                    Err(e) => log::warn!("extras dos efeitos: {e}"),
                }
            })),
            Pedido::Icones => executar(Box::pin(async move {
                match objetos::icones(&eu.arquivos).await {
                    Ok((ordem, textura)) => (eu.entregar)(Entrega::Icones { ordem, textura }),
                    Err(e) => log::warn!("ícones de relação: {e}"),
                }
            })),
            Pedido::Objeto { chave } => executar(Box::pin(async move {
                let objeto = eu
                    .insistir(|| objetos::carregar(&eu.arquivos, &chave))
                    .await
                    .map_err(|e| log::warn!("{chave:?}: {e}"))
                    .ok()
                    .map(Box::new);
                (eu.entregar)(Entrega::Objeto { chave, objeto });
            })),
            Pedido::LuzGravada {
                tile,
                folhas,
                variante,
            } => executar(Box::pin(async move {
                let c = Cancelamento::novo();
                let luz = || {
                    eu.arquivos
                        .luz_gravada(&tile, &folhas, variante, Prioridade::P2, &c)
                };
                match eu.insistir(luz).await {
                    Ok((luzes, _)) => (eu.entregar)(Entrega::Luz { tile, luzes }),
                    Err(e) => log::warn!("luz gravada {tile}: {e}"),
                }
            })),
            Pedido::Tabelas => executar(Box::pin(async move {
                eu.dados().await;
            })),
            Pedido::Ser { chave } => executar(Box::pin(async move {
                eu.ser(chave).await;
            })),
            Pedido::Textura { nome } => executar(Box::pin(async move {
                let c = Cancelamento::novo();
                let flecha = nome == efeitos::malhas::TEXTURA_DA_FLECHA;
                let textura = || async {
                    if flecha {
                        let onde = efeitos::malhas::CAMINHO_DA_TEXTURA_DA_FLECHA;
                        eu.arquivos.textura(onde, false, Prioridade::P2, &c).await
                    } else {
                        eu.arquivos
                            .textura_de_efeito(&nome, Prioridade::P1, &c)
                            .await
                    }
                };
                match eu.insistir(textura).await {
                    Ok(textura) => (eu.entregar)(Entrega::Textura { nome, textura }),
                    Err(e) => log::warn!("{nome}: {e}"),
                }
            })),
            Pedido::Ceu => executar(Box::pin(async move {
                eu.ceu().await;
            })),
            Pedido::Efeitos => executar(Box::pin(async move {
                eu.efeitos().await;
            })),
            Pedido::TexturaFx { nome } => executar(Box::pin(async move {
                let c = Cancelamento::novo();
                let ktx2 = || eu.arquivos.ktx2_de_efeito(&nome, Prioridade::P1, &c);
                match eu.insistir(ktx2).await {
                    Ok(d) => (eu.entregar)(Entrega::Bytes {
                        assunto: Assunto::TexturaFx,
                        nome,
                        partes: vec![d],
                    }),
                    Err(e) => log::warn!("{nome}: {e}"),
                }
            })),
            Pedido::Ambiente { tile } => executar(Box::pin(async move {
                eu.ambiente(tile).await;
            })),
            Pedido::Indice => executar(Box::pin(async move {
                let c = Cancelamento::novo();
                match eu.arquivos.pacote.mapas(&c).await {
                    Ok(m) => (eu.entregar)(Entrega::Mapas(m)),
                    Err(e) => eu.fim(0, Some(e.to_string()), Vec::new()),
                }
                // A primeira carga da tarefa: as tabelas vêm enquanto o jogador entra.
                eu.arquivos.adiantar_personagens(&c).await;
            })),
            Pedido::Mapa {
                id,
                tile,
                aquecer,
                vizinho,
                jogador,
            } => {
                let c = self.novo_cancelamento(id);
                executar(Box::pin(async move {
                    eu.mapa(id, tile, (aquecer, vizinho), jogador, c).await;
                }));
            }
            Pedido::Anel { id, tile, urgente } => {
                let pressa = if urgente {
                    Prioridade::P1
                } else {
                    Prioridade::P2
                };
                let c = self.novo_cancelamento(id);
                executar(Box::pin(async move {
                    let r = eu.arquivos.carregar_anel_com(&tile, pressa, &c).await;
                    let erro = match r {
                        Ok(anel) => {
                            if let Some(a) = crate::converte::anel(&anel) {
                                (eu.entregar)(Entrega::Chao {
                                    id,
                                    tile: anel.tile.clone(),
                                    chao: Box::new(mundo::chao::preparar_vizinho(&a)),
                                    progresso: None,
                                });
                            }
                            None
                        }
                        Err(Erro::Cancelado) => return,
                        Err(e) => Some(format!("anel {tile}: {e}")),
                    };
                    eu.fim(id, erro, Vec::new());
                }));
            }
        }
    }

    async fn dados(&self) {
        let c = Cancelamento::novo();
        self.arquivos.pacote.versoes(&c).await;
        let ler = |url: &'static str| {
            let c = c.clone();
            async move {
                self.insistir(|| self.arquivos.pacote.arquivo(url, Prioridade::P0, &c))
                    .await
                    .unwrap_or_else(|e| {
                        log::warn!("{url}: {e}");
                        Bytes::new()
                    })
            }
        };
        let dados = Dados {
            nomes: ler("/gamedata/npcname.json").await,
            placas: ler("/gamedata/nameplate.json").await,
            magias: ler("/gamedata/skillanim.json").await,
            peao: ler("/characters/pawnanim.json").await,
            portas: ler("/gamedata/doors.json").await,
            ambiente: ler("/scenes/env/timeenv.json").await,
            armas: ler("/gamedata/skillweapons.json").await,
            itens: ler("/gamedata/itemtypes.json").await,
            quedas: ler("/gamedata/dropmesh.json").await,
            monstros: ler(arquivos::seres::monstros::URL).await,
        };
        (self.entregar)(Entrega::Dados(Box::new(dados)));
    }

    async fn opcional(&self, url: &str, c: &Cancelamento) -> Bytes {
        self.insistir(|| self.arquivos.pacote.arquivo(url, Prioridade::P1, c))
            .await
            .unwrap_or_else(|e| {
                log::warn!("{url}: {e}");
                Bytes::new()
            })
    }

    async fn efeitos(&self) {
        let c = Cancelamento::novo();
        let dados = || self.arquivos.carregar_dados_de_efeitos(Prioridade::P1, &c);
        match self.insistir(dados).await {
            Ok(d) => {
                let fonte = self.opcional("/ui/font/Lineage2-latin.ttf", &c).await;
                (self.entregar)(Entrega::Bytes {
                    assunto: Assunto::Efeitos,
                    nome: String::new(),
                    partes: vec![
                        d.classes,
                        d.magias,
                        d.nativo,
                        d.tiros,
                        d.animacoes,
                        d.malhas_json,
                        d.malhas_bin,
                        fonte,
                    ],
                });
            }
            Err(e) => log::warn!("dados de efeitos: {e}"),
        }
        let cubo = self.opcional(CLASSES_DO_CUBO, &c).await;
        if !cubo.is_empty() {
            (self.entregar)(Entrega::Bytes {
                assunto: Assunto::ClassesDoCubo,
                nome: String::new(),
                partes: vec![cubo],
            });
        }
        let sons = vec![
            self.opcional("/audio/bindings.json", &c).await,
            self.opcional("/audio/stepnotify.json", &c).await,
        ];
        (self.entregar)(Entrega::Bytes {
            assunto: Assunto::Sons,
            nome: String::new(),
            partes: sons,
        });
    }

    /// Tudo opcional: nem todo mapa tem fumaça, som ou emissores.
    async fn ambiente(&self, tile: String) {
        let c = Cancelamento::novo();
        let fumaca = || self.arquivos.fumaca_do_mapa(&tile, &c);
        if let Ok(Some(d)) = self.insistir(fumaca).await {
            (self.entregar)(Entrega::Bytes {
                assunto: Assunto::Fumaca,
                nome: tile.clone(),
                partes: vec![d],
            });
        }
        let url = format!("/scenes/{tile}/audio.json");
        let audio = || self.arquivos.pacote.arquivo(&url, Prioridade::P2, &c);
        if let Ok(d) = self.insistir(audio).await {
            (self.entregar)(Entrega::Bytes {
                assunto: Assunto::AudioDoMapa,
                nome: tile.clone(),
                partes: vec![d],
            });
        }
        // Por último: nada disto pode atrasar o que o jogo já mostrava.
        self.emissores(tile, &c).await;
    }

    async fn emissores(&self, tile: String, c: &Cancelamento) {
        let emissores = || self.arquivos.emissores_do_mapa(&tile, c);
        let Ok(Some(d)) = self.insistir(emissores).await else {
            return;
        };
        (self.entregar)(Entrega::Bytes {
            assunto: Assunto::Emissores,
            nome: tile,
            partes: vec![d],
        });
        if self.malhas_pedidas.replace(true) {
            return;
        }
        for (assunto, nome) in [
            (Assunto::MalhasDoMapa, "emissores-malhas"),
            (Assunto::MalhasAnimadasDoMapa, "emissores-malhas-vert"),
        ] {
            let malhas = || self.arquivos.malhas_dos_emissores(nome, c);
            match self.insistir(malhas).await {
                Ok(Some((json, bin))) => (self.entregar)(Entrega::Bytes {
                    assunto,
                    nome: String::new(),
                    partes: vec![json, bin],
                }),
                Ok(None) => {}
                Err(e) => log::warn!("{nome}: {e}"),
            }
        }
    }

    async fn ceu(&self) {
        let c = Cancelamento::novo();
        for (nome, url, srgb) in [
            ("ceu/ruido", "/scenes/sky/dynamic/cloud_noise.png", false),
            ("ceu/lua", "/scenes/sky/dynamic/moon.png", true),
        ] {
            let lida = self
                .insistir(|| self.arquivos.pacote.arquivo(url, Prioridade::P1, &c))
                .await
                .and_then(|d| arquivos::textura::de_png(nome, &d, false, srgb));
            match lida {
                Ok(t) => (self.entregar)(Entrega::Textura {
                    nome: nome.to_owned(),
                    textura: Arc::new(t),
                }),
                Err(e) => log::warn!("{url}: {e}"),
            }
        }
        // Sem elas a água só fica parada.
        for (nome, so_brilho) in [(CACHOEIRA, false), (AGUA, true)] {
            match self.insistir(|| self.arquivos.quadros(nome, &c)).await {
                Ok(Some(d)) => match arquivos::textura::de_png(nome, &d, so_brilho, !so_brilho) {
                    Ok(t) => (self.entregar)(Entrega::Textura {
                        nome: nome.to_owned(),
                        textura: Arc::new(t),
                    }),
                    Err(e) => log::warn!("{nome}: {e}"),
                },
                Ok(None) => {}
                Err(e) => log::warn!("{nome}: {e}"),
            }
        }
    }

    async fn ser(&self, chave: Chave) {
        let c = Cancelamento::novo();
        let r = self.insistir(|| self.um_ser(chave, &c)).await;
        let ser = r
            .map_err(|e| log::warn!("corpo {chave:?}: {e}"))
            .ok()
            .map(Box::new);
        let modelo = ser.as_deref().map(|s| match &s.tipo {
            crate::ser::Tipo::Jogador { id_modelo, .. } => id_modelo.clone(),
            crate::ser::Tipo::Npc(_) => String::new(),
        });
        (self.entregar)(Entrega::Ser { chave, ser });
        let Some(modelo) = modelo else { return };
        let clipes = match chave {
            Chave::Npc(npc) => self.arquivos.clipes_do_npc(npc, &c).await,
            Chave::Jogador(_) => self.arquivos.clipes_do_jogador(&modelo, &c).await,
            Chave::Montaria { .. } | Chave::Saguao(_) => Ok(None),
        };
        match clipes {
            Ok(Some(modelo)) => (self.entregar)(Entrega::Clipes { chave, modelo }),
            Ok(None) => {}
            Err(e) => log::warn!("clipes de {chave:?}: {e}"),
        }
    }

    async fn um_ser(&self, chave: Chave, c: &Cancelamento) -> Result<SerPronto, Erro> {
        match chave {
            Chave::Npc(npc) => self
                .arquivos
                .carregar_criatura(npc, Prioridade::P1, c)
                .await
                .map(SerPronto::from),
            Chave::Jogador(v) => self
                .arquivos
                .carregar_personagem(&v.into(), Prioridade::P0, c)
                .await
                .map(SerPronto::from),
            Chave::Montaria { tipo, npc } => self
                .arquivos
                .carregar_montaria(tipo, npc, Prioridade::P1, c)
                .await
                .and_then(|m| {
                    let m = m.ok_or_else(|| Erro::NaoEncontrado(format!("montaria {tipo}")))?;
                    let mut s = SerPronto::from(m.criatura);
                    s.cavaleiro = Some(m.clipe_cavaleiro.to_owned());
                    Ok(s)
                }),
            Chave::Saguao(ficha) => self
                .arquivos
                .carregar_personagem(&saguao::pedido(&ficha), Prioridade::P0, c)
                .await
                .map(SerPronto::from),
        }
    }

    fn novo_cancelamento(&self, id: u32) -> Cancelamento {
        let c = Cancelamento::novo();
        self.cancelamentos.borrow_mut().insert(id, c.clone());
        c
    }

    fn fim(&self, id: u32, erro: Option<String>, faltas: Vec<String>) {
        self.cancelamentos.borrow_mut().remove(&id);
        let ultima = self.cancelamentos.borrow().is_empty();
        (self.entregar)(Entrega::Fim {
            id,
            erro,
            faltas,
            rede: self.rede(),
        });
        // Nada em voo: os chunks decifrados já viraram texturas.
        if ultima {
            self.arquivos.pacote.soltar_chunks();
        }
    }

    async fn mapa(
        &self,
        id: u32,
        tile: String,
        (aquecer, vizinho): (bool, bool),
        jogador: [f32; 2],
        c: Cancelamento,
    ) {
        let opcoes = OpcoesDeMapa {
            jogador: Some(jogador),
            prioridade: if aquecer || vizinho {
                Prioridade::P2
            } else {
                Prioridade::P0
            },
            ..OpcoesDeMapa::default()
        };
        // Com a tabela lida, o mapa vem sem as portas assadas: quem as desenha é o app.
        if let Err(e) = self.arquivos.carregar_portas(&c).await {
            log::warn!("portas: {e}");
        }
        let nome = tile.clone();
        let r = self
            .arquivos
            .carregar_mapa(&tile, &opcoes, &c, &mut |parte, progresso| {
                if !aquecer || matches!(parte, ParteMapa::Geodados(_)) {
                    (self.entregar)(match parte {
                        ParteMapa::Chao(c) => Entrega::Chao {
                            id,
                            tile: nome.clone(),
                            chao: Box::new(mundo::chao::preparar(crate::converte::chao(&c))),
                            progresso: Some(progresso),
                        },
                        parte => Entrega::Parte {
                            id,
                            tile: nome.clone(),
                            parte,
                            progresso,
                        },
                    });
                }
            })
            .await;
        match r {
            Ok(resumo) => {
                let mut faltas = resumo.faltando;
                faltas.extend(resumo.avisos);
                self.fim(id, None, faltas);
                self.arquivos.aparar_cache().await;
            }
            Err(Erro::Cancelado) => {}
            Err(e) => self.fim(id, Some(format!("{tile}: {e}")), Vec::new()),
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes;
