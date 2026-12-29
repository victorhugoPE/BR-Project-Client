//! Objetos do mapa: saem do pacote EPK1, agrupados como no cliente anterior, primeiro os de perto.
use super::partes::nomes_de_textura;
use super::tipos::{Lote, Objetos, ParteMapa};
use super::{Estagio, OpcoesDeMapa};
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::leitores::cena::{Cena, Instancia};
use crate::leitores::{epk1, gltf};
use crate::pacote::juntar;
use crate::transporte::Transporte;
use bytes::Bytes;
use contratos::medidas::L2_PARA_M;
use contratos::modelo::{Alfa, Modelo};
use futures_util::FutureExt;
use futures_util::future::{LocalBoxFuture, Shared, join_all};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::future::poll_fn;
use std::rc::Rc;
use std::sync::Arc;
use std::task::Poll;

/// Lado do grupo de objetos, em metros (`PROP_CLUSTER_SIZE`).
const GRUPO_M: f32 = 96.0;

type Fim = Result<(), Erro>;

/// O pacote de objetos enquanto desce.
#[derive(Clone)]
struct Entrega<'a> {
    leitor: Rc<RefCell<epk1::Leitor>>,
    baixando: Shared<LocalBoxFuture<'a, Fim>>,
}

impl Entrega<'_> {
    /// Espera só os bytes de `nome`; `None` se o pacote não o tem.
    async fn entrada(&self, nome: &str) -> Result<Option<Bytes>, Erro> {
        let mut baixando = self.baixando.clone();
        poll_fn(|cx| {
            let ver = |fim: Option<&Fim>| {
                let l = self.leitor.borrow();
                if let Some(d) = l.entrada(nome) {
                    return Poll::Ready(Ok(Some(d)));
                }
                if let Some(e) = l.erro() {
                    return Poll::Ready(Err(e));
                }
                match fim {
                    Some(Err(e)) => Poll::Ready(Err(e.clone())),
                    Some(Ok(())) => Poll::Ready(Ok(None)),
                    None if l.nao_tem(nome) => Poll::Ready(Ok(None)),
                    None => Poll::Pending,
                }
            };
            if let ja @ Poll::Ready(_) = ver(None) {
                return ja;
            }
            match baixando.poll_unpin(cx) {
                Poll::Ready(fim) => ver(Some(&fim)),
                Poll::Pending => ver(None),
            }
        })
        .await
    }
}

/// Colocações já separadas em perto e longe.
#[derive(Debug, Default, PartialEq)]
pub(super) struct Plano {
    pub perto: BTreeMap<String, Vec<Instancia>>,
    /// Do grupo mais próximo para o mais distante.
    pub longe: Vec<(f32, String, Vec<Instancia>)>,
}

pub(super) fn planejar(cena: &Cena, jogador: Option<[f32; 2]>, alcance: f32) -> Plano {
    let mut grupos: BTreeMap<(&str, i32, i32), Vec<Instancia>> = BTreeMap::new();
    for o in &cena.props {
        let (Some(caminho), Some(i)) = (o.gltf.as_deref(), Instancia::de(o)) else {
            continue;
        };
        let celula = |v: f32| (v * L2_PARA_M / GRUPO_M).floor() as i32;
        grupos
            .entry((caminho, celula(i.l2[0]), celula(-i.l2[1])))
            .or_default()
            .push(i);
    }
    let mut plano = Plano::default();
    for ((caminho, ..), lista) in grupos {
        let d2 = jogador.filter(|_| !cena.interior).map(|[x, y]| {
            let n = lista.len() as f32;
            let (cx, cy) = lista
                .iter()
                .fold((0.0, 0.0), |(a, b), i| (a + i.l2[0] / n, b + i.l2[1] / n));
            (cx - x).powi(2) + (cy - y).powi(2)
        });
        match d2 {
            Some(d2) if d2 > alcance * alcance => {
                plano.longe.push((d2, caminho.to_string(), lista));
            }
            _ => plano
                .perto
                .entry(caminho.to_string())
                .or_default()
                .extend(lista),
        }
    }
    plano.longe.sort_by(|a, b| a.0.total_cmp(&b.0));
    plano
}

#[derive(Clone)]
pub(super) struct Lotes<'a> {
    base: String,
    plano: Rc<Plano>,
    entradas: Entrega<'a>,
    modelos: Rc<RefCell<HashMap<String, Arc<Modelo>>>>,
    prioridade: Prioridade,
    cancelar: Cancelamento,
}

/// Chama das fogueiras soma luz em vez de tapar (`FLAME_MAT_RE`).
fn e_chama(nome: &str) -> bool {
    let n = nome.to_ascii_lowercase();
    [
        "flame",
        "fire_glow",
        "fireglow",
        "fire_shader",
        "fireshader",
        "fx_e_under",
    ]
    .iter()
    .any(|p| n.contains(p))
}

impl<T: Transporte + 'static> Arquivos<T> {
    pub(super) fn abrir_objetos<'a>(
        &'a self,
        tile: &str,
        cena: &Cena,
        opcoes: &OpcoesDeMapa,
        c: &Cancelamento,
    ) -> Lotes<'a> {
        let base = format!("/scenes/{tile}/");
        let p = opcoes.prioridade;
        let pacote = self.pacote.listados(&base).into_iter().find(|n| {
            n.strip_prefix(&base)
                .and_then(|n| n.strip_prefix("props."))
                .is_some_and(|n| n.ends_with(".pack"))
        });
        let sem_portas = self.portas.borrow().as_ref().map(|d| d.sem_portas(cena));
        let cena = sem_portas.as_ref().unwrap_or(cena);
        let cancelar = c.clone();
        let leitor = Rc::new(RefCell::new(epk1::Leitor::novo(
            pacote.as_deref().unwrap_or(""),
        )));
        let para = Rc::clone(&leitor);
        let baixando = async move {
            let Some(url) = pacote else {
                return Ok(());
            };
            let parte = Rc::clone(&para);
            let dados = self
                .pacote
                .arquivo_continuo(
                    &url,
                    p,
                    &cancelar,
                    Rc::new(move |d| parte.borrow_mut().receber(d)),
                )
                .await?;
            para.borrow_mut().inteiro(&dados);
            Ok(())
        }
        .boxed_local()
        .shared();
        let entradas = Entrega { leitor, baixando };
        Lotes {
            base,
            plano: Rc::new(planejar(cena, opcoes.jogador, opcoes.alcance)),
            entradas,
            modelos: Rc::default(),
            prioridade: p,
            cancelar: c.clone(),
        }
    }
}

impl<'a> Lotes<'a> {
    /// Lê o pacote até o fim. Os estágios só o leem enquanto lhes falta um objeto; parado no
    /// meio, ele segurava a vaga e os bytes dela, e no celular nada mais começava (Dion).
    pub(super) fn escoar(&self) -> impl Future<Output = ()> + 'a {
        let baixando = self.entradas.baixando.clone();
        async move {
            // O erro é de quem precisava do objeto.
            let _ = baixando.await;
        }
    }

    pub(super) fn tem_longe(&self) -> bool {
        !self.plano.longe.is_empty()
    }

    /// Modelo de um objeto: do pacote; se não está lá, arquivo a arquivo.
    async fn modelo<T: Transporte + 'static>(
        &self,
        arquivos: &Arquivos<T>,
        caminho: &str,
    ) -> Result<Arc<Modelo>, Erro> {
        if let Some(m) = self.modelos.borrow().get(caminho) {
            return Ok(Arc::clone(m));
        }
        let url = format!("{}{caminho}", self.base);
        let pasta = url.rsplit_once('/').map_or("/", |(p, _)| p);
        let mut modelo = match self.entradas.entrada(caminho).await? {
            Some(texto) => {
                let mut buffers = Vec::new();
                for b in gltf::buffers_de(&url, &texto)? {
                    let nome = juntar(pasta, &b);
                    let dados = match nome.strip_prefix(&self.base) {
                        Some(n) => self.entradas.entrada(n).await?,
                        None => None,
                    };
                    buffers.push(
                        dados.ok_or_else(|| Erro::NaoEncontrado(format!("{nome} no pacote")))?,
                    );
                }
                gltf::ler(&url, &texto, &buffers, pasta)?
            }
            None => Arc::unwrap_or_clone(
                arquivos
                    .modelo(&url, self.prioridade, &self.cancelar)
                    .await?,
            ),
        };
        for m in &mut modelo.materiais {
            if m.textura.is_some() && e_chama(&m.nome) {
                m.alfa = Alfa::Soma;
                m.dois_lados = true;
            }
        }
        let modelo = Arc::new(modelo);
        self.modelos
            .borrow_mut()
            .insert(caminho.to_string(), Arc::clone(&modelo));
        Ok(modelo)
    }

    pub(super) async fn estagio<T: Transporte + 'static>(
        self,
        arquivos: &'a Arquivos<T>,
        perto: bool,
    ) -> Result<Estagio, Erro> {
        let mut saida = Estagio {
            peso: if perto { 0.25 } else { 0.15 },
            ..Estagio::default()
        };
        let pedidos: Vec<(&String, &Vec<Instancia>)> = if perto {
            self.plano.perto.iter().collect()
        } else {
            self.plano.longe.iter().map(|(_, n, l)| (n, l)).collect()
        };
        if pedidos.is_empty() {
            return Ok(saida);
        }
        let mut lotes: Vec<Lote> = Vec::new();
        let mut posicao: HashMap<&str, usize> = HashMap::new();
        let prontos = join_all(pedidos.iter().map(|(nome, _)| self.modelo(arquivos, nome))).await;
        for ((nome, instancias), modelo) in pedidos.into_iter().zip(prontos) {
            match modelo {
                Ok(modelo) => match posicao.get(nome.as_str()) {
                    Some(&i) => lotes[i].instancias.extend_from_slice(instancias),
                    None => {
                        posicao.insert(nome, lotes.len());
                        lotes.push(Lote {
                            nome: nome.clone(),
                            modelo,
                            instancias: instancias.clone(),
                        });
                    }
                },
                Err(Erro::Cancelado) => return Err(Erro::Cancelado),
                Err(e) => match self.entradas.baixando.peek() {
                    // O pacote não veio: o mapa falha, não sai sem objetos.
                    Some(Err(do_pacote)) => return Err(do_pacote.clone()),
                    _ => saida.resumo.avisos.push(format!("{nome}: {e}")),
                },
            }
        }
        let nomes = nomes_de_textura(lotes.iter().map(|l| &*l.modelo));
        let (texturas, faltando) = arquivos
            .pacote
            .texturas(nomes, self.prioridade, &self.cancelar)
            .await?;
        saida.resumo.faltando = faltando;
        saida.partes.push(ParteMapa::Objetos {
            perto,
            objetos: Objetos { lotes, texturas },
        });
        Ok(saida)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn perto_primeiro_e_longe_em_ordem_de_distancia() {
        let cena = Cena::ler(
            "c",
            br#"{"tile":"1_1","props":[
              {"gltf":"a","position":[0,0,0]},
              {"gltf":"b","position":[60000,0,0]},
              {"gltf":"a","position":[30000,0,0]},
              {"gltf":null,"position":[1,1,1]}]}"#,
        )
        .unwrap();
        let p = planejar(&cena, Some([0.0, 0.0]), 4096.0);
        assert_eq!(p.perto.keys().collect::<Vec<_>>(), ["a"]);
        let longe: Vec<_> = p
            .longe
            .iter()
            .map(|(_, n, l)| (n.as_str(), l.len()))
            .collect();
        assert_eq!(longe, [("a", 1), ("b", 1)]);
        assert!(planejar(&cena, None, 4096.0).longe.is_empty());
    }
}
