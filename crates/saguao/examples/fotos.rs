//! Desenha sem navegador as cenas de `fotos/cenas.json` e compara com as fotos do cliente anterior.
//! `node crates/saguao/fotos/do_jogo.mjs` (uma vez) e `cargo run --release -p saguao --example fotos [nome...]`.
//! Saída em `saida/saguao/`: `<nome>.png` (cliente anterior | nosso | diferença x4). `--medir` mede o retrato.
use arquivos::cache::CacheMemoria;
use arquivos::transporte::Http;
use arquivos::{Arquivos, Cancelamento, Perfil, PerfilRede, Prioridade};
use contratos::pagina::FasePonteiro;
use placa::{Opcoes, Placa, wgpu};
use saguao::{Ficha, Medida, ParaSaguao, Saguao, Uso, figura, pedido};
use serde_json::Value;
use std::error::Error;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::rc::Rc;
use std::time::Instant;

type Falha = Box<dyn Error>;

struct Servidor(Child);

impl Servidor {
    fn subir() -> Result<Self, Falha> {
        let mut filho = Command::new("node")
            .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/fotos/do_jogo.mjs"))
            .arg("--servir")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let saida = filho.stdout.take().ok_or("sem saída")?;
        let mut linhas = BufReader::new(saida).lines();
        if !linhas.any(|l| l.is_ok_and(|l| l == "pronto")) {
            return Err("o servidor não subiu (porta ocupada?)".into());
        }
        Ok(Self(filho))
    }
}

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

struct Imagem {
    largura: u32,
    altura: u32,
    rgba: Vec<u8>,
}

fn ler_png(caminho: &Path) -> Result<Imagem, Falha> {
    let mut d = png::Decoder::new(BufReader::new(std::fs::File::open(caminho)?));
    d.set_transformations(
        png::Transformations::normalize_to_color8() | png::Transformations::ALPHA,
    );
    let mut l = d.read_info()?;
    let mut rgba = vec![0; l.output_buffer_size().ok_or("imagem grande")?];
    let info = l.next_frame(&mut rgba)?;
    rgba.truncate(info.buffer_size());
    Ok(Imagem {
        largura: info.width,
        altura: info.height,
        rgba,
    })
}

fn gravar_png(caminho: &Path, i: &Imagem) -> Result<(), Falha> {
    let mut e = png::Encoder::new(std::fs::File::create(caminho)?, i.largura, i.altura);
    e.set_color(png::ColorType::Rgba);
    e.set_depth(png::BitDepth::Eight);
    e.write_header()?.write_image_data(&i.rgba)?;
    Ok(())
}

/// `frente` com alfa multiplicado (em sRGB) sobre um fundo opaco.
fn sobre(fundo: &Imagem, frente: &Imagem) -> Imagem {
    let rgba = fundo
        .rgba
        .as_chunks::<4>()
        .0
        .iter()
        .zip(frente.rgba.as_chunks::<4>().0)
        .flat_map(|(f, c)| {
            let resto = 255 - u32::from(c[3]);
            let canal =
                |k: usize| (u32::from(c[k]) + (u32::from(f[k]) * resto + 127) / 255).min(255) as u8;
            [canal(0), canal(1), canal(2), 255]
        })
        .collect();
    Imagem {
        largura: fundo.largura,
        altura: fundo.altura,
        rgba,
    }
}

/// Alfa solto (PNG do navegador) para alfa multiplicado.
fn multiplicar(mut i: Imagem) -> Imagem {
    for p in i.rgba.as_chunks_mut::<4>().0 {
        let a = u32::from(p[3]);
        for c in &mut p[..3] {
            *c = ((u32::from(*c) * a + 127) / 255) as u8;
        }
    }
    i
}

fn lisa(largura: u32, altura: u32) -> Imagem {
    Imagem {
        largura,
        altura,
        rgba: [0x10, 0x12, 0x14, 0xff].repeat((largura * altura) as usize),
    }
}

struct Comparacao {
    /// Pontos que diferem mais que 8 em algum canal, sobre os que um dos dois desenhou.
    diferentes: f64,
    /// Idem, aceitando a cor de um vizinho a 1 ponto: sobra o que não é serrilhado de borda.
    fora_da_borda: f64,
    media: f64,
    quadro: Imagem,
}

fn comparar(do_jogo: &Imagem, nosso: &Imagem, fundo: &Imagem) -> Comparacao {
    let (mut desenhados, mut diferentes, mut soma) = (0u64, 0u64, 0u64);
    let mut diff = Vec::with_capacity(do_jogo.rgba.len());
    for ((a, b), f) in do_jogo
        .rgba
        .as_chunks::<4>()
        .0
        .iter()
        .zip(nosso.rgba.as_chunks::<4>().0)
        .zip(fundo.rgba.as_chunks::<4>().0)
    {
        let d = (0..3).map(|k| a[k].abs_diff(b[k])).max().unwrap_or(0);
        if (0..3).any(|k| a[k].abs_diff(f[k]) > 8 || b[k].abs_diff(f[k]) > 8) {
            desenhados += 1;
            diferentes += u64::from(d > 8);
            soma += u64::from(d);
        }
        let v = d.saturating_mul(4);
        diff.extend([v, v, v, 255]);
    }
    let (w, h) = (do_jogo.largura as usize, do_jogo.altura as usize);
    let longe = |a: &[u8], b: &[u8]| (0..3).any(|k| a[k].abs_diff(b[k]) > 8);
    let perto = |de: &Imagem, em: &Imagem, x: usize, y: usize| {
        let cor = &de.rgba[(y * w + x) * 4..][..3];
        (y.saturating_sub(1)..(y + 2).min(h)).any(|j| {
            (x.saturating_sub(1)..(x + 2).min(w))
                .any(|i| !longe(cor, &em.rgba[(j * w + i) * 4..][..3]))
        })
    };
    let sobram = (0..h)
        .flat_map(|y| (0..w).map(move |x| (x, y)))
        .filter(|&(x, y)| !perto(do_jogo, nosso, x, y) || !perto(nosso, do_jogo, x, y))
        .count();
    let mut quadro = Vec::new();
    for y in 0..h {
        for (n, i) in [&do_jogo.rgba, &nosso.rgba, &diff].into_iter().enumerate() {
            quadro.extend_from_slice(&i[y * w * 4..(y + 1) * w * 4]);
            if n < 2 {
                quadro.extend([255, 0, 255, 255].repeat(4));
            }
        }
    }
    Comparacao {
        diferentes: diferentes as f64 / desenhados.max(1) as f64,
        fora_da_borda: sobram as f64 / desenhados.max(1) as f64,
        media: soma as f64 / desenhados.max(1) as f64,
        quadro: Imagem {
            largura: do_jogo.largura * 3 + 8,
            altura: do_jogo.altura,
            rgba: quadro,
        },
    }
}

struct Foto {
    textura: wgpu::Texture,
    vista: wgpu::TextureView,
    leitura: wgpu::Buffer,
    linha: u32,
}

impl Foto {
    fn nova(placa: &Placa, (w, h): (u32, u32)) -> Self {
        let textura = placa.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("foto"),
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: placa.formato(),
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let linha = (w * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        Self {
            vista: textura.create_view(&Default::default()),
            textura,
            leitura: placa.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("foto"),
                size: u64::from(linha) * u64::from(h),
                usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }),
            linha,
        }
    }

    fn ler(&self, placa: &Placa) -> Result<Imagem, Falha> {
        let (w, h) = (self.textura.width(), self.textura.height());
        let mut e = placa.device.create_command_encoder(&Default::default());
        e.copy_texture_to_buffer(
            self.textura.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &self.leitura,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(self.linha),
                    rows_per_image: None,
                },
            },
            self.textura.size(),
        );
        placa.queue.submit([e.finish()]);
        let (envia, recebe) = std::sync::mpsc::channel();
        self.leitura
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |r| {
                let _ = envia.send(r);
            });
        placa.device.poll(wgpu::PollType::wait_indefinitely())?;
        recebe.recv()??;
        let rgba = self
            .leitura
            .slice(..)
            .get_mapped_range()?
            .chunks_exact(self.linha as usize)
            .flat_map(|l| &l[..(w * 4) as usize])
            .copied()
            .collect();
        self.leitura.unmap();
        Ok(Imagem {
            largura: w,
            altura: h,
            rgba,
        })
    }
}

fn medida(uso: Uso, celular: bool) -> Medida {
    let m = |largura, altura, dpr| Medida {
        largura,
        altura,
        dpr,
    };
    match uso {
        Uso::Palco if celular => m(915.0, 412.0, 2.0),
        Uso::Palco => m(1280.0, 720.0, 1.0),
        Uso::Vitrine => m(300.0, 420.0, 1.0),
        Uso::Retrato => m(120.0, 160.0, 1.0),
    }
}

fn porta() -> u16 {
    std::env::var("PORTA_SAGUAO")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8646)
}

fn arquivos() -> Arquivos<Http> {
    Arquivos::novo(
        Http::novo(format!("127.0.0.1:{}", porta())),
        Rc::new(CacheMemoria::default()),
        Perfil::Astc,
        PerfilRede {
            celular: false,
            multiplexado: true,
            restrita: false,
        },
    )
}

/// Carrega o que o saguão pediu; devolve o tempo gasto.
fn atender(a: &Arquivos<Http>, s: &mut Saguao) -> Result<f64, Falha> {
    let inicio = Instant::now();
    for ficha in s.pedidos() {
        let p = futures_executor::block_on(a.carregar_personagem(
            &pedido(&ficha),
            Prioridade::P0,
            &Cancelamento::novo(),
        ))?;
        if !p.faltando.is_empty() {
            println!("  faltando: {:?}", p.faltando);
        }
        s.entregar(ficha, figura(&p));
    }
    Ok(inicio.elapsed().as_secs_f64() * 1000.0)
}

struct Cena<'a> {
    nome: &'a str,
    uso: Uso,
    celular: bool,
    ficha: Ficha,
    arrasto: f32,
    /// Largura, altura e densidade, quando a cena não usa a janela padrão.
    janela: Option<Medida>,
}

fn abrir(s: &mut Saguao, c: &Cena<'_>) {
    s.receber(ParaSaguao::TelaNova {
        tela: 1,
        uso: c.uso,
        medida: c.janela.unwrap_or_else(|| medida(c.uso, c.celular)),
    });
    s.receber(ParaSaguao::Mostrar {
        tela: 1,
        ficha: Some(c.ficha),
    });
    if c.arrasto != 0.0 {
        use FasePonteiro::{Baixou, Moveu, Soltou};
        for (fase, x) in [(Baixou, 50.0), (Moveu, 50.0 + c.arrasto), (Soltou, 0.0)] {
            s.receber(ParaSaguao::Toque {
                tela: 1,
                fase,
                dedo: 1,
                x,
                y: 100.0,
            });
        }
    }
}

fn fotografar(
    placa: &Placa,
    a: &Arquivos<Http>,
    c: &Cena<'_>,
    raiz: &Path,
    tempo: f32,
) -> Result<(), Falha> {
    let mut s = Saguao::novo(placa, c.celular);
    abrir(&mut s, c);
    atender(a, &mut s)?;
    for _ in 0..(tempo * 10.0).round() as u32 {
        s.avancar(0.1);
    }
    let foto = Foto::nova(placa, s.tamanho(1).ok_or("sem tela")?);
    pintar_tudo(&mut s, placa, &foto.vista);
    let nossa = foto.ler(placa)?;
    if let Some(e) = placa.erro() {
        return Err(e.into());
    }
    gravar_png(&raiz.join(format!("nosso/{}.png", c.nome)), &nossa)?;
    let do_jogo = |sufixo: &str| raiz.join(format!("do_jogo/{}{sufixo}.png", c.nome));
    let (fundo, referencia) = match c.uso {
        Uso::Palco => (ler_png(&do_jogo("-fundo"))?, ler_png(&do_jogo(""))?),
        _ => {
            let fundo = lisa(nossa.largura, nossa.altura);
            let r = sobre(&fundo, &multiplicar(ler_png(&do_jogo(""))?));
            (fundo, r)
        }
    };
    if (fundo.largura, fundo.altura) != (nossa.largura, nossa.altura) {
        return Err(format!(
            "{}: cliente anterior {}x{} e nosso {}x{}",
            c.nome, fundo.largura, fundo.altura, nossa.largura, nossa.altura
        )
        .into());
    }
    let r = comparar(&referencia, &sobre(&fundo, &nossa), &fundo);
    gravar_png(&raiz.join(format!("{}.png", c.nome)), &r.quadro)?;
    let nomes: Vec<_> = s
        .eventos()
        .into_iter()
        .filter_map(|e| match e {
            saguao::DoSaguao::Nome { lugar, .. } => lugar,
            _ => None,
        })
        .collect();
    println!(
        "{:<34} diferentes {:5.1}%  fora da borda {:5.2}%  média {:5.2}  desenhos {}  nome {:?}",
        c.nome,
        r.diferentes * 100.0,
        r.fora_da_borda * 100.0,
        r.media,
        s.contadores(1).0,
        nomes.last()
    );
    Ok(())
}

fn pintar_tudo(s: &mut Saguao, placa: &Placa, destino: &wgpu::TextureView) {
    for _ in 0..500 {
        s.pintar(placa, 1, destino);
        if s.sujas().next().is_none() {
            break;
        }
    }
}

/// O maior passo na linha principal ao trocar de raça e de rosto na criação (janela do celular).
fn trocas(placa: &Placa) -> Result<(), Falha> {
    let a = arquivos();
    let espera = || placa.device.poll(wgpu::PollType::wait_indefinitely());
    let ms = |i: Instant| i.elapsed().as_secs_f64() * 1000.0;
    let inicio = Instant::now();
    let mut s = Saguao::novo(placa, true);
    println!("Saguao::novo (uma vez, pipelines): {:.2} ms", ms(inicio));
    s.receber(ParaSaguao::TelaNova {
        tela: 1,
        uso: Uso::Palco,
        medida: medida(Uso::Palco, true),
    });
    let foto = Foto::nova(placa, s.tamanho(1).ok_or("sem tela")?);
    // figura, entregar, maior pintar, pinturas até ficar pronto
    let mut piores = [0.0_f64; 3];
    let classes = [(0, 0), (0, 10), (1, 18), (2, 31), (3, 44), (3, 49), (4, 53)];
    for (race, class_id) in classes {
        for sex in 0..2 {
            for face in 0..3 {
                let ficha = Ficha {
                    race,
                    class_id,
                    sex,
                    face: Some(face),
                    criacao: true,
                    ..Ficha::default()
                };
                s.receber(ParaSaguao::Mostrar {
                    tela: 1,
                    ficha: Some(ficha),
                });
                let (mut t_figura, mut t_entregar) = (0.0, 0.0);
                for f in s.pedidos() {
                    let p = futures_executor::block_on(a.carregar_personagem(
                        &pedido(&f),
                        Prioridade::P0,
                        &Cancelamento::novo(),
                    ))?;
                    let i = Instant::now();
                    let pronta = figura(&p);
                    t_figura = ms(i);
                    let i = Instant::now();
                    s.entregar(f, pronta);
                    t_entregar = ms(i);
                }
                let (mut maior, mut pinturas) = (0.0_f64, 0);
                while s.sujas().next().is_some() && pinturas < 500 {
                    let i = Instant::now();
                    s.pintar(placa, 1, &foto.vista);
                    maior = maior.max(ms(i));
                    pinturas += 1;
                    espera()?;
                }
                for (p, v) in piores.iter_mut().zip([t_figura, t_entregar, maior]) {
                    *p = p.max(v);
                }
                println!(
                    "raca {race} classe {class_id:>2} sexo {sex} rosto {face}: figura {t_figura:5.2}  entregar {t_entregar:5.2}  maior pintar {maior:5.2} ms em {pinturas}"
                );
            }
        }
    }
    println!(
        "PIORES: figura {:.2} ms, entregar {:.2} ms, pintar {:.2} ms; memória na placa {:?}",
        piores[0],
        piores[1],
        piores[2],
        s.memoria()
    );
    Ok(())
}

/// Custo de um retrato: carregar, subir e desenhar (esperando a placa).
fn medir(placa: &Placa, c: &Cena<'_>) -> Result<(), Falha> {
    let a = arquivos();
    let espera = || placa.device.poll(wgpu::PollType::wait_indefinitely());
    let mut s = Saguao::novo(placa, true);
    abrir(&mut s, c);
    let carregar = atender(&a, &mut s)?;
    let foto = Foto::nova(placa, s.tamanho(1).ok_or("sem tela")?);
    let inicio = Instant::now();
    s.pintar(placa, 1, &foto.vista);
    espera()?;
    let primeiro = inicio.elapsed().as_secs_f64() * 1000.0;
    let inicio = Instant::now();
    for _ in 0..200 {
        s.pintar(placa, 1, &foto.vista);
    }
    let processador = inicio.elapsed().as_secs_f64() * 5.0;
    espera()?;
    let total = inicio.elapsed().as_secs_f64() * 5.0;
    let (desenhos, bytes) = s.contadores(1);
    println!(
        "retrato {:?}: carregar {carregar:.0} ms (disco); 1º desenho {primeiro:.1} ms; \
         depois {processador:.2} ms de processador e {total:.2} ms com a placa; {desenhos} desenhos; \
         texturas {:.1} MB",
        s.tamanho(1),
        bytes as f64 / 1e6
    );
    Ok(())
}

fn main() -> Result<(), Falha> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dados: Value = serde_json::from_str(include_str!("../fotos/cenas.json"))?;
    let raiz = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../saida/saguao"));
    std::fs::create_dir_all(raiz.join("nosso"))?;
    let _servidor = Servidor::subir()?;
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes::default()))?;
    let a = arquivos();
    if args.iter().any(|a| a == "--trocas") {
        return trocas(&placa);
    }
    let tempo = dados["tempo"].as_f64().unwrap_or(1.0) as f32;
    let so: Vec<&String> = args.iter().filter(|a| !a.starts_with("--")).collect();
    for c in dados["cenas"].as_array().ok_or("sem cenas")? {
        let cena = Cena {
            nome: c["nome"].as_str().ok_or("sem nome")?,
            uso: serde_json::from_value(c["uso"].clone())?,
            celular: c["celular"].as_bool().unwrap_or(false),
            ficha: serde_json::from_value(c["ficha"].clone())?,
            arrasto: c["arrasto"].as_f64().unwrap_or(0.0) as f32,
            janela: c["janela"].as_array().map(|j| {
                let n = |i: usize| j.get(i).and_then(Value::as_f64).unwrap_or(1.0) as f32;
                Medida {
                    largura: n(0),
                    altura: n(1),
                    dpr: n(2),
                }
            }),
        };
        if !so.is_empty() && !so.iter().any(|s| cena.nome.contains(s.as_str())) {
            continue;
        }
        if args.iter().any(|a| a == "--medir") {
            if cena.uso == Uso::Retrato {
                medir(&placa, &cena)?;
            }
            continue;
        }
        fotografar(&placa, &a, &cena, &raiz, tempo)?;
    }
    Ok(())
}
