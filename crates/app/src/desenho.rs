//! O mundo desenhado: recebe as partes de `arquivos`, responde às regras (altura, raio, o que
//! está tapado) e diz quando tudo já está na placa.
use crate::converte;
use arquivos::leitores::cena::Cena;
use arquivos::leitores::luzes::LuzDoMapa;
use arquivos::mapa::tipos::ParteMapa;
use contratos::medidas::L2_PARA_M;
use contratos::modelo::Modelo;
use glam::Vec3;
use mundo::chao::ChaoPreparado;
use mundo::{Mundo, Nivel};
use placa::Placa;
use regras::geodata::Geodata;
use regras::{Cenario, Toque};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub struct Desenho {
    pub mundo: Mundo,
    revisao: u64,
    pendia: bool,
    interior: bool,
    /// Mapa e cena da masmorra em que o jogador está, para os braseiros.
    masmorra: Option<(String, Arc<Cena>)>,
    /// Folhas de luz gravada de cada mapa com prédios.
    folhas: HashMap<String, Vec<u32>>,
    /// Luz ambiente de cada mapa na tela: vale a do mapa em que o jogador está.
    luz_de: HashMap<String, mundo::entrada::LuzDoMapa>,
    /// Mapas com o chão completo: o simples, se chegar depois, não entra por cima.
    chao_completo: HashSet<String>,
    /// (mapa, variante) já pedidos.
    luzes_pedidas: HashSet<(String, u8)>,
}

impl Desenho {
    #[must_use]
    pub fn novo(placa: &Placa, celular: bool) -> Self {
        Self {
            mundo: Mundo::novo(
                placa,
                if celular {
                    Nivel::Celular
                } else {
                    Nivel::Computador
                },
            ),
            revisao: 0,
            pendia: false,
            interior: false,
            masmorra: None,
            folhas: HashMap::new(),
            luz_de: HashMap::new(),
            chao_completo: HashSet::new(),
            luzes_pedidas: HashSet::new(),
        }
    }

    /// Braseiros da masmorra, acima do piso em que se anda (`heightAtWorld` do cliente anterior): a geodata
    /// quando concorda (2,5 m) com o piso dos objetos, senão ele.
    pub fn braseiros(&mut self, geo: Option<&Geodata>) {
        let Some((tile, cena)) = &self.masmorra else {
            return;
        };
        let piso = crate::piso_de_masmorra(cena).unwrap_or(0.0) as f32 * L2_PARA_M;
        let embaixo = |p: Vec3| {
            let l2 = |v: f32| f64::from(v) / f64::from(L2_PARA_M);
            geo.and_then(|g| g.mais_proxima(l2(p.x), l2(-p.z), l2(p.y)))
                .map(|h| h as f32 * L2_PARA_M)
                .filter(|h| (h - p.y).abs() < 2.5)
                .unwrap_or(piso)
        };
        let objetos = cena.props.iter();
        let objetos = objetos.filter_map(|o| Some((o.mesh.as_deref()?, o.position?)));
        let fogos = mundo::ambiente::lampadas::fogos(objetos, embaixo);
        self.mundo.adicionar_fogos(tile, &fogos);
    }

    /// Uma parte de um mapa, na ordem de `arquivos`: o central, ou um vizinho que fica completo.
    pub fn mapa(&mut self, placa: &Placa, tile: &str, central: bool, parte: ParteMapa) {
        let m = &mut self.mundo;
        match parte {
            ParteMapa::Info(i) => {
                let luz = luz_do_mapa(i.luz.as_ref());
                self.luz_de.insert(tile.to_owned(), luz);
                if !central {
                    self.chamas(tile, &i.cena);
                    self.revisao += 1;
                    return;
                }
                // Interior: sem céu nem sol, tocha no jogador e braseiros.
                self.interior = i.cena.interior;
                m.masmorra(i.cena.interior);
                m.luz_do_mapa(luz);
                self.masmorra = i.cena.interior.then(|| (tile.to_owned(), i.cena.clone()));
                self.braseiros(None);
                if !i.cena.interior {
                    self.chamas(tile, &i.cena);
                }
            }
            ParteMapa::Geodados(_) => return,
            // Chão, grama e água de interior não se mostram (o cliente anterior também não).
            ParteMapa::Grama(_) | ParteMapa::Agua(_) if self.interior => {
                return;
            }
            // O chão chega já preparado, por [`Self::chao`].
            ParteMapa::Chao(_) => return,
            ParteMapa::Predios(p) => {
                self.folhas.insert(tile.to_owned(), folhas_de(&p.modelo));
                m.adicionar_predios(tile, converte::predios(&p));
            }
            ParteMapa::Objetos { objetos, .. } => {
                m.adicionar_objetos(placa, tile, &converte::objetos(&objetos));
            }
            ParteMapa::Grama(g) => m.adicionar_grama(tile, converte::grama(&g)),
            ParteMapa::Agua(a) => {
                let (laminas, texturas) = converte::agua(&a);
                m.adicionar_agua(placa, tile, &laminas, &texturas);
            }
            ParteMapa::Lampadas(l) => m.adicionar_lampadas(tile, &converte::lampadas(&l)),
        }
        self.revisao += 1;
    }

    /// Chão já preparado na tarefa da carga (do mapa central ou de um vizinho).
    pub fn chao(&mut self, tile: &str, chao: ChaoPreparado, completo: bool) {
        if completo {
            self.chao_completo.insert(tile.to_owned());
        } else if self.chao_completo.contains(tile) {
            return;
        }
        if !self.interior {
            self.mundo.adicionar_chao_preparado(tile, chao);
            self.revisao += 1;
        }
    }

    /// Variantes de luz que a hora atual passou a usar: (mapa, folhas, variante), uma vez cada.
    pub fn luzes_faltando(&mut self) -> Vec<(String, Vec<u32>, u8)> {
        let faltam = self.mundo.luz_faltando();
        faltam
            .into_iter()
            .filter(|f| self.luzes_pedidas.insert(f.clone()))
            .filter_map(|(mapa, v)| Some((mapa.clone(), self.folhas.get(&mapa)?.clone(), v)))
            .collect()
    }

    pub fn luz(&mut self, placa: &Placa, tile: &str, luzes: &[arquivos::mapa::tipos::LuzGravada]) {
        for l in luzes {
            self.mundo
                .luz_gravada(placa, tile, &converte::luz_gravada(l));
        }
    }

    fn chamas(&mut self, tile: &str, cena: &Cena) {
        let objetos = cena
            .props
            .iter()
            .filter_map(|o| Some((o.mesh.as_deref()?, o.position?)));
        let chamas = mundo::ambiente::lampadas::chamas(objetos);
        self.mundo.adicionar_chamas(tile, chamas);
    }

    /// O jogador passou para um vizinho que já está na tela.
    pub fn promover(&mut self, tile: &str) {
        if let Some(l) = self.luz_de.get(tile) {
            self.mundo.luz_do_mapa(*l);
        }
    }

    /// Vizinho longe demais para ficar completo.
    pub fn so_o_chao(&mut self, tile: &str) {
        self.mundo.so_o_chao(tile);
        self.esquecer(tile);
    }

    pub fn remover(&mut self, tile: &str) {
        self.mundo.remover(tile);
        self.chao_completo.remove(tile);
        self.esquecer(tile);
    }

    fn esquecer(&mut self, tile: &str) {
        self.folhas.remove(tile);
        self.luz_de.remove(tile);
        self.luzes_pedidas.retain(|(m, _)| m != tile);
        self.revisao += 1;
    }

    /// Uma vez por quadro. Verdadeiro: tudo o que chegou já está na placa.
    pub fn completo(&mut self) -> bool {
        let pende = self.mundo.pendente();
        if self.pendia && !pende {
            self.revisao += 1;
        }
        self.pendia = pende;
        !pende
    }
}

fn folhas_de(modelo: &Modelo) -> Vec<u32> {
    let mut v: Vec<u32> = modelo
        .materiais
        .iter()
        .filter_map(|m| u32::try_from(m.extras["lightmapSheet"].as_u64()?).ok())
        .collect();
    v.sort_unstable();
    v.dedup();
    v
}

/// `fog.color` do `light.json`, em sRGB.
fn luz_do_mapa(luz: Option<&LuzDoMapa>) -> mundo::entrada::LuzDoMapa {
    let neblina = luz.and_then(|l| l.fog.as_ref());
    let cor = || {
        let c = neblina?.color.as_ref()?.as_array()?;
        let i = |i: usize| Some(c.get(i)?.as_f64()?.clamp(0.0, 255.0) as u8);
        Some([i(0)?, i(1)?, i(2)?])
    };
    mundo::entrada::LuzDoMapa {
        ambiente: luz.and_then(|l| l.ambient.as_ref()?.vector),
        neblina_cor: cor(),
        neblina_ligada: neblina.and_then(|f| f.enabled).unwrap_or(false),
        neblina_inicio: neblina.and_then(|f| f.start),
        neblina_fim: neblina.and_then(|f| f.end),
    }
}

impl Cenario for Desenho {
    /// Só o terreno: os pisos de prédios e objetos vêm do `bspfloor.bin`, nas regras.
    fn altura_desenhada(&self, x: f64, _y: f64, z: f64) -> Option<f64> {
        self.mundo.altura_em(x as f32, z as f32).map(f64::from)
    }

    fn tracar(&self, origem: Vec3, direcao: Vec3, alcance: f32) -> Option<Toque> {
        let direcao = direcao.normalize_or_zero();
        self.mundo.trace(origem, direcao, alcance).map(|t| Toque {
            distancia: t.distancia,
            ponto: origem + direcao * t.distancia,
            // A regra de piso clicável quer a normal virada para quem olha.
            normal: Some(if t.normal.dot(direcao) > 0.0 {
                -t.normal
            } else {
                t.normal
            }),
        })
    }

    fn interior(&self) -> bool {
        self.interior
    }

    fn revisao(&self) -> u64 {
        self.revisao
    }

    fn encoberto(&self, olho: Vec3, pontos: &[Vec3; 3]) -> bool {
        pontos.iter().all(|&p| {
            let d = p - olho;
            self.tracar(olho, d, d.length()).is_some()
        })
    }
}
