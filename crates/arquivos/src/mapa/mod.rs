//! Carga de um mapa em partes, na ordem em que o jogador precisa: chão, o que está perto, o resto.
pub mod tipos;

mod objetos;
mod partes;
mod tochas;

use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::leitores::cena::Cena;
use crate::leitores::{luzes, terreno};
use crate::pacote::Solta;
use crate::pacote::mapas::Grupo;
use crate::transporte::Transporte;
use futures_util::FutureExt;
use futures_util::future::join;
use futures_util::future::{LocalBoxFuture, join3};
use futures_util::stream::{FuturesOrdered, StreamExt};
use std::sync::Arc;
use tipos::{Anel, InfoMapa, ParteMapa};

/// Alcance do que precisa estar pronto para entrar (`DEFAULT_REVEAL_RADIUS`), em unidades L2.
pub const ALCANCE_DE_ENTRADA: f32 = 4096.0;

#[derive(Debug, Clone)]
pub struct OpcoesDeMapa {
    /// Onde o jogador está (x, y L2). Sem isto, todos os objetos vêm de uma vez.
    pub jogador: Option<[f32; 2]>,
    pub alcance: f32,
    /// P0 para o mapa em que o jogador está, P2 para vizinho.
    pub prioridade: Prioridade,
    /// Hora do jogo (0 a 24): escolhe a luz gravada atual e a próxima.
    pub hora: f32,
    pub grama: bool,
}

impl Default for OpcoesDeMapa {
    fn default() -> Self {
        Self {
            jogador: None,
            alcance: ALCANCE_DE_ENTRADA,
            prioridade: Prioridade::P0,
            hora: 12.0,
            grama: true,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Resumo {
    /// Texturas que não vieram.
    pub faltando: Vec<String>,
    /// Partes opcionais que falharam.
    pub avisos: Vec<String>,
}

/// O que um estágio entrega.
#[derive(Default)]
struct Estagio {
    partes: Vec<ParteMapa>,
    resumo: Resumo,
    peso: f32,
}

type Futuro<'a> = LocalBoxFuture<'a, Result<Estagio, Erro>>;

impl<T: Transporte + 'static> Arquivos<T> {
    async fn ler_cena(
        &self,
        tile: &str,
        prioridade: Prioridade,
        c: &Cancelamento,
    ) -> Result<Arc<Cena>, Erro> {
        self.pacote.versoes(c).await;
        self.pacote.abrir_cena(tile, prioridade, c).await?;
        let url = format!("/scenes/{tile}/scene.json");
        let dados = self.pacote.arquivo(&url, prioridade, c).await?;
        let mut cena = Cena::ler(&url, &dados)?;
        tochas::acender(&mut cena);
        Ok(Arc::new(cena))
    }

    /// Entrega o mapa em partes para `emitir(parte, progresso de 0 a 1)`; `Ok` é o mapa completo.
    /// Os downloads andam
    /// juntos; as partes saem sempre na mesma ordem. Cancelar quando o jogador for embora.
    pub async fn carregar_mapa(
        &self,
        tile: &str,
        opcoes: &OpcoesDeMapa,
        c: &Cancelamento,
        emitir: &mut dyn FnMut(ParteMapa, f32),
    ) -> Result<Resumo, Erro> {
        let p = opcoes.prioridade;
        let _pacotes = self.pacote.usar_mapa(tile, &[Grupo::Anel, Grupo::Mapa]);
        let cena = self.ler_cena(tile, p, c).await?;
        let luz = self
            .opcional(&format!("/scenes/{tile}/light.json"), p, c)
            .await?
            .and_then(|d| luzes::mapa("light.json", &d).ok());
        emitir(
            ParteMapa::Info(Box::new(InfoMapa {
                tile: tile.to_string(),
                cena: Arc::clone(&cena),
                luz,
            })),
            0.05,
        );
        let lotes = self.abrir_objetos(tile, &cena, opcoes, c);
        let pacote = lotes.escoar();
        let mut fila: FuturesOrdered<Futuro<'_>> = FuturesOrdered::new();
        fila.push_back(self.estagio_chao(tile, &cena, p, c).boxed_local());
        fila.push_back(self.estagio_geodados(tile, &cena, p, c).boxed_local());
        fila.push_back(self.estagio_predios(tile, opcoes, c).boxed_local());
        fila.push_back(lotes.clone().estagio(self, true).boxed_local());
        if opcoes.grama && !cena.interior {
            fila.push_back(self.estagio_grama(tile, p, c).boxed_local());
        }
        fila.push_back(self.estagio_agua_e_luzes(tile, &cena, p, c).boxed_local());
        if lotes.tem_longe() {
            fila.push_back(lotes.estagio(self, false).boxed_local());
        }

        let (mut feito, mut resumo) = (0.05f32, Resumo::default());
        let total: f32 = if opcoes.grama && !cena.interior {
            1.0
        } else {
            0.9
        };
        let estagios = async {
            let mut restam = fila.len();
            while let Some(estagio) = fila.next().await {
                restam -= 1;
                let e = estagio?;
                c.conferir()?;
                resumo.faltando.extend(e.resumo.faltando);
                resumo.avisos.extend(e.resumo.avisos);
                let antes = feito;
                // O último fecha em 1 exato (soma de f32 pararia um fio antes).
                feito = if restam == 0 {
                    1.0
                } else {
                    (feito + e.peso * 0.95 / total).min(1.0)
                };
                let n = e.partes.len() as f32;
                for (i, parte) in e.partes.into_iter().enumerate() {
                    emitir(parte, antes + (feito - antes) * (i as f32 + 1.0) / n);
                }
            }
            Ok::<(), Erro>(())
        };
        let (feitos, ()) = join(estagios, pacote).await;
        feitos?;
        resumo.faltando.sort();
        resumo.faltando.dedup();
        Ok(resumo)
    }

    /// Vizinho visto de longe (`ring.json` + chão já misturado), sem objetos.
    pub async fn carregar_anel(&self, tile: &str, c: &Cancelamento) -> Result<Anel, Erro> {
        self.carregar_anel_com(tile, Prioridade::P2, c).await
    }

    /// `carregar_anel` com outra pressa: atrás da cortina o chão dos vizinhos não é fundo.
    pub async fn carregar_anel_com(
        &self,
        tile: &str,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Anel, Erro> {
        self.pacote.versoes(c).await;
        let _pacotes = self.pacote.usar_mapa(tile, &[Grupo::Anel]);
        self.pacote.abrir_cena(tile, p, c).await?;
        let base = format!("/scenes/{tile}/");
        let url = format!("{base}ring.json");
        let dados = self.pacote.arquivo(&url, p, c).await?;
        let cena = Cena::ler(&url, &dados)?;
        let arquivo_do_chao = serde_json::from_slice::<serde_json::Value>(&dados)
            .ok()
            .and_then(|v| v["ground"]["file"].as_str().map(str::to_string));
        let (alturas, bordas, topologia) = join3(
            self.pedaco(&base, cena.heightmap.as_deref(), p, c),
            self.pedaco(&base, cena.terrain_edges.as_deref(), p, c),
            self.pedaco(&base, cena.topology.as_deref(), p, c),
        )
        .await;
        let alturas = alturas?.ok_or_else(|| Erro::formato(&url, "sem heightmap"))?;
        let terreno = terreno::abrir(
            &url,
            &cena,
            alturas,
            bordas?.as_deref(),
            topologia?.as_deref(),
        )?;
        let chao = match arquivo_do_chao {
            Some(f) => {
                let nome = format!("{base}{f}");
                Some(
                    self.pacote
                        .textura_solta(
                            &nome,
                            Solta {
                                ktx2: Some(&nome),
                                png: None,
                                irmao: true,
                                srgb: true,
                            },
                            p,
                            c,
                        )
                        .await?,
                )
            }
            None => None,
        };
        Ok(Anel {
            tile: tile.to_string(),
            terreno,
            chao,
        })
    }
}
