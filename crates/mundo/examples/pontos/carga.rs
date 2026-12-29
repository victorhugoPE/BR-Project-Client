//! Carrega um mapa como o jogo faz (`arquivos::carregar_mapa`) e copia os campos para o mundo.
//! Os arquivos vêm do servidor do cliente anterior, só leitura, numa porta que o exemplo abre e fecha.
use arquivos::cache::CacheMemoria;
use arquivos::mapa::OpcoesDeMapa;
use arquivos::mapa::tipos::{self, ParteMapa};
use arquivos::transporte::Http;
use arquivos::{Arquivos, Cancelamento, Perfil, PerfilRede, Textura};
use bytes::Bytes;
use futures_executor::block_on;
use glam::Vec3;
use mundo::Mundo;
use mundo::ambiente::lampadas::{chamas, fogos};
use mundo::entrada::*;
use placa::Placa;
use regras::geodata::{Geodata, Meta};
use std::error::Error;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::rc::Rc;
use std::sync::Arc;

type Res<T> = Result<T, Box<dyn Error>>;

const PORTA: u16 = 8535;

pub struct DadosDoJogo {
    servidor: Child,
    pub arquivos: Arquivos<Http>,
    raiz: String,
}

impl Drop for DadosDoJogo {
    fn drop(&mut self) {
        let _ = self.servidor.kill();
        let _ = self.servidor.wait();
    }
}

impl DadosDoJogo {
    pub fn abrir(raiz: String, astc: bool) -> Res<Self> {
        let web = std::env::temp_dir().join("mundo-web-vazia");
        std::fs::create_dir_all(&web)?;
        let mut servidor = Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../arquivos/tests/servidor.mjs"
            ))
            .arg(&raiz)
            .arg(PORTA.to_string())
            .arg(web)
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let saida = servidor.stdout.take().ok_or("sem saída do servidor")?;
        let pronto = BufReader::new(saida)
            .lines()
            .any(|l| l.is_ok_and(|l| l == "pronto"));
        let perfil = if astc { Perfil::Astc } else { Perfil::Bc7 };
        let rede = PerfilRede {
            celular: astc,
            multiplexado: true,
            restrita: false,
        };
        let arquivos = Arquivos::novo(
            Http::novo(format!("127.0.0.1:{PORTA}")),
            Rc::new(CacheMemoria::default()),
            perfil,
            rede,
        );
        let do_jogo = Self {
            servidor,
            arquivos,
            raiz,
        };
        if pronto {
            Ok(do_jogo)
        } else {
            Err(format!("o servidor não subiu (porta {PORTA} ocupada?)").into())
        }
    }

    fn solto(&self, relativo: &str) -> Res<Vec<u8>> {
        let caminho = format!("{}/assets/world/{relativo}", self.raiz);
        std::fs::read(&caminho).map_err(|e| format!("{caminho}: {e}").into())
    }

    /// Rampas e céu, que não são de um mapa.
    pub fn ambiente(&self, placa: &Placa, mundo: &mut Mundo) -> Res<()> {
        mundo.ambiente(&self.solto("env/timeenv.json")?)?;
        let png = |nome: &str, srgb| -> Res<Arc<Imagem>> {
            let t = arquivos::textura::de_png(nome, &self.solto(nome)?, false, srgb)?;
            Ok(imagem(&t))
        };
        // BRPC_EMISSORES, como no `web/ver.mjs`.
        if let Ok(pasta) = std::env::var("BRPC_EMISSORES") {
            let arquivo = format!("{pasta}/emissores-recursos/cachoeira.png");
            if let Ok(d) = std::fs::read(&arquivo) {
                let t = arquivos::textura::de_png("cachoeira", &d, false, true)?;
                mundo.cachoeira(placa, &imagem(&t));
            }
            let arquivo = format!("{pasta}/emissores-recursos/agua.png");
            if let Ok(d) = std::fs::read(&arquivo) {
                let t = arquivos::textura::de_png("agua", &d, true, false)?;
                mundo.agua_animada(placa, &imagem(&t));
            }
        }
        mundo.ceu(
            placa,
            &Ceu {
                ruido: png("sky/dynamic/cloud_noise.png", false)?,
                lua: png("sky/dynamic/moon.png", true)?,
            },
        );
        Ok(())
    }

    /// O mapa em que o jogador está. Devolve se é masmorra.
    pub fn mapa(
        &self,
        placa: &Placa,
        mundo: &mut Mundo,
        tile: &str,
        jogador_l2: [f32; 2],
        hora: f32,
    ) -> Res<bool> {
        let opcoes = OpcoesDeMapa {
            jogador: Some(jogador_l2),
            hora,
            ..OpcoesDeMapa::default()
        };
        eprintln!("mapa {tile}");
        let mut partes = Vec::new();
        let resumo = block_on(self.arquivos.carregar_mapa(
            tile,
            &opcoes,
            &Cancelamento::novo(),
            &mut |p, _| partes.push(p),
        ))?;
        if !resumo.faltando.is_empty() || !resumo.avisos.is_empty() {
            eprintln!(
                "{tile}: faltam {} ({:?}); avisos {:?}",
                resumo.faltando.len(),
                resumo.faltando.iter().take(3).collect::<Vec<_>>(),
                resumo.avisos
            );
        }
        eprintln!("mapa ok");
        let geodados = partes.iter().find_map(|p| match p {
            ParteMapa::Geodados(g) => Some(g.clone()),
            _ => None,
        });
        // O chão pronto do próprio mapa, usado longe (`ring-ground`).
        let assado = block_on(self.arquivos.carregar_anel(tile, &Cancelamento::novo()))
            .ok()
            .and_then(|a| a.chao)
            .map(|t| imagem(&t));
        let mut masmorra = false;
        for parte in partes {
            match parte {
                ParteMapa::Info(i) => {
                    masmorra = i.cena.interior;
                    mundo.masmorra(masmorra);
                    mundo.luz_do_mapa(luz_do_mapa(i.luz.as_ref()));
                    if !masmorra {
                        let objetos = i.cena.props.iter().filter_map(|o| {
                            o.gltf.as_ref()?;
                            Some((o.mesh.as_deref()?, o.position?))
                        });
                        mundo.adicionar_chamas(tile, chamas(objetos));
                    }
                    if masmorra {
                        let objetos = i.cena.props.iter().filter_map(|o| {
                            o.gltf.as_ref()?;
                            Some((o.mesh.as_deref()?, o.position?))
                        });
                        let piso = piso_da_masmorra(&i.cena, geodados.as_deref());
                        mundo.adicionar_fogos(tile, &fogos(objetos, piso));
                    }
                }
                ParteMapa::Chao(c) if !masmorra => {
                    mundo.adicionar_chao(tile, chao(&c, assado.clone()));
                }
                ParteMapa::Chao(_) | ParteMapa::Geodados(_) => {}
                ParteMapa::Predios(p) => mundo.adicionar_predios(
                    tile,
                    Predios {
                        luzes: p
                            .luzes
                            .iter()
                            .map(|l| LuzGravada {
                                folha: l.folha,
                                variante: l.variante,
                                imagem: imagem(&l.textura),
                            })
                            .collect(),
                        modelo: p.modelo,
                        texturas: texturas(&p.texturas),
                    },
                ),
                ParteMapa::Objetos { objetos, .. } => mundo.adicionar_objetos(
                    placa,
                    tile,
                    &Objetos {
                        texturas: texturas(&objetos.texturas),
                        lotes: objetos
                            .lotes
                            .into_iter()
                            .map(|l| Lote {
                                modelo: l.modelo,
                                instancias: l
                                    .instancias
                                    .iter()
                                    .map(|i| Instancia {
                                        posicao: i.posicao,
                                        giro: i.giro,
                                        escala: i.escala,
                                    })
                                    .collect(),
                            })
                            .collect(),
                    },
                ),
                ParteMapa::Grama(g) => mundo.adicionar_grama(tile, grama(*g)),
                ParteMapa::Agua(a) => {
                    let laminas: Vec<Agua> = a
                        .laminas
                        .iter()
                        .map(|l| Agua {
                            altura: l.altura,
                            min: l.min,
                            max: l.max,
                            repeticoes: l.repeticoes,
                            textura: l.textura.clone(),
                        })
                        .collect();
                    mundo.adicionar_agua(placa, tile, &laminas, &texturas(&a.texturas));
                }
                ParteMapa::Lampadas(l) => {
                    let lampadas: Vec<Lampada> = l
                        .iter()
                        .map(|l| Lampada {
                            posicao: l.pos,
                            matiz: l.hue,
                            saturacao: l.sat,
                            brilho: l.brightness,
                            raio: l.radius,
                            acende: l.on,
                            apaga: l.off,
                        })
                        .collect();
                    mundo.adicionar_lampadas(tile, &lampadas);
                }
            }
        }
        Ok(masmorra)
    }

    /// Só o chão de um mapa (para medir o envio).
    #[allow(dead_code)]
    pub fn so_o_chao(&self, tile: &str) -> Res<Chao> {
        let mut achado = None;
        let opcoes = OpcoesDeMapa {
            grama: false,
            ..OpcoesDeMapa::default()
        };
        block_on(self.arquivos.carregar_mapa(
            tile,
            &opcoes,
            &Cancelamento::novo(),
            &mut |p, _| {
                if let ParteMapa::Chao(c) = p {
                    achado = Some(c);
                }
            },
        ))?;
        let c = achado.ok_or("sem chão")?;
        let assado = block_on(self.arquivos.carregar_anel(tile, &Cancelamento::novo()))?
            .chao
            .map(|t| imagem(&t));
        Ok(chao(&c, assado))
    }

    /// Os 8 vizinhos vistos de longe (computador).
    pub fn vizinhos(&self, mundo: &mut Mundo, tile: &str) {
        let Some((x, y)) = tile
            .split_once('_')
            .and_then(|(x, y)| Some((x.parse::<i32>().ok()?, y.parse::<i32>().ok()?)))
        else {
            return;
        };
        for (dx, dy) in [-1, 0, 1]
            .into_iter()
            .flat_map(|a| [(a, -1), (a, 0), (a, 1)])
        {
            if (dx, dy) == (0, 0) {
                continue;
            }
            let nome = format!("{}_{}", x + dx, y + dy);
            if let Ok(a) = block_on(self.arquivos.carregar_anel(&nome, &Cancelamento::novo()))
                && let Some(t) = &a.chao
            {
                mundo.adicionar_vizinho(
                    &nome,
                    Anel {
                        terreno: terreno(&a.terreno),
                        assado: imagem(t),
                    },
                );
            }
        }
    }
}

fn luz_do_mapa(l: Option<&arquivos::leitores::luzes::LuzDoMapa>) -> LuzDoMapa {
    let neblina = l.and_then(|l| l.fog.as_ref());
    let cor = neblina.and_then(|f| f.color.as_ref());
    LuzDoMapa {
        ambiente: l.and_then(|l| l.ambient.as_ref()?.vector),
        neblina_cor: cor.and_then(|c| {
            let v = |k: usize| u8::try_from(c[k].as_u64()?).ok();
            Some([v(0)?, v(1)?, v(2)?])
        }),
        neblina_ligada: neblina.and_then(|f| f.enabled).unwrap_or(false),
        neblina_inicio: neblina.and_then(|f| f.start),
        neblina_fim: neblina.and_then(|f| f.end),
    }
}

/// O `heightAtWorld` de masmorra do cliente anterior: a geodata quando concorda (2,5 m) com o piso dos
/// objetos, senão o piso.
fn piso_da_masmorra(
    cena: &arquivos::leitores::cena::Cena,
    g: Option<&arquivos::leitores::geodados::Geodados>,
) -> impl Fn(Vec3) -> f32 {
    let piso = piso_dos_objetos(cena);
    let meta = g.map(|g| Meta {
        origin: g.origem,
        cell_size: f64::from(g.lado_celula),
        cells: g.celulas as i32,
        ..Meta::default()
    });
    let geo = meta
        .zip(g)
        .and_then(|(m, g)| Geodata::nova(m, g.dados.to_vec()).ok());
    move |p: Vec3| {
        let h = geo.as_ref().and_then(|g| {
            g.mais_proxima(
                f64::from(p.x) * 100.0,
                f64::from(-p.z) * 100.0,
                f64::from(p.y) * 100.0,
            )
        });
        match h.map(|h| h as f32 / 100.0) {
            Some(h) if (h - p.y).abs() < 2.5 => h,
            _ => piso,
        }
    }
}

/// Como `app::piso_de_masmorra`, em metros.
fn piso_dos_objetos(cena: &arquivos::leitores::cena::Cena) -> f32 {
    let mut faixas = std::collections::HashMap::new();
    for z in cena.props.iter().filter_map(|p| p.position.map(|p| p[2])) {
        let v = faixas.entry((z / 64.0).floor() as i32).or_insert((0u32, z));
        v.0 += 1;
    }
    faixas
        .into_values()
        .max_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)))
        .map_or(0.0, |(_, z)| z / 100.0)
}

fn imagem(t: &Textura) -> Arc<Imagem> {
    Arc::new(Imagem {
        formato: match t.formato {
            arquivos::Formato::Astc4x4 => Formato::Astc4x4,
            arquivos::Formato::Bc7 => Formato::Bc7,
            arquivos::Formato::Rgba8 => Formato::Rgba8,
            arquivos::Formato::R8 => Formato::R8,
        },
        srgb: t.srgb,
        largura: t.largura,
        altura: t.altura,
        niveis: t.niveis.iter().map(Bytes::clone).collect(),
    })
}

fn texturas(t: &tipos::Texturas) -> Texturas {
    t.iter().map(|(n, t)| (n.clone(), imagem(t))).collect()
}

fn terreno(t: &arquivos::leitores::terreno::Terreno) -> Terreno {
    Terreno {
        lado: t.lado,
        origem: t.origem,
        espacamento: t.espacamento,
        escala_altura: t.escala_altura,
        alturas: t.alturas.clone(),
        bordas: Bordas {
            leste: t.bordas.leste.clone(),
            sul: t.bordas.sul.clone(),
            sudeste: t.bordas.sudeste,
        },
        visivel: t.visivel.clone(),
        diagonal_bc: t.diagonal_bc.clone(),
        transformacao: t.transformacao.map(|t| Transformacao {
            origem_z: t.origem_z,
            escala_z: t.escala_z,
        }),
    }
}

fn chao(c: &tipos::Chao, assado: Option<Arc<Imagem>>) -> Chao {
    Chao {
        terreno: terreno(&c.terreno),
        camadas: c
            .camadas
            .iter()
            .map(|c| Camada {
                difusa: c.difusa.clone(),
                mistura: c.mistura.clone(),
                uescala: c.uescala,
                vescala: c.vescala,
            })
            .collect(),
        texturas: texturas(&c.texturas),
        assado,
    }
}

fn grama(g: tipos::Grama) -> Grama {
    Grama {
        lado: g.grade,
        densidade: g.densidade,
        posicao: g.terreno.location,
        escala: g.terreno.scale,
        texturas: texturas(&g.texturas),
        camadas: g
            .camadas
            .into_iter()
            .enumerate()
            .map(|(indice, c)| CamadaGrama {
                indice,
                modelo: c.modelo,
                deslocamento: c.ficha.density_offset,
                multiplicador: c.ficha.density_multiplier,
                max_por_quadrado: c.ficha.max_per_quad,
                escala: c.ficha.scale_multiplier,
                some: c.ficha.fadeout_radius,
                semente: c.ficha.seed,
                giro_sorteado: c.ficha.random_yaw,
                em_chao_invisivel: c.ficha.show_on_invisible_terrain,
            })
            .collect(),
    }
}
