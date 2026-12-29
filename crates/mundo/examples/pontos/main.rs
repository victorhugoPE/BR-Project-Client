//! Fotos das vistas de referência sem navegador, com os arquivos lidos da pasta do cliente anterior.
//!
//!   cargo run --release -p mundo --example pontos -- [--pontos arquivo.json | --fotos pasta]
//!       [--so nome] [--computador] [--nivel lite|medio|avancado] [--amostras] [--clarear atual|leve|medio] [--saida saida/mundo] [--tempos nome=céu:vento,...]
//!
//! `--tique`, `--andar [quadros]`, `--custo [--sem-passagem]`: `sombras.rs`; `--sombra-teste passagem|passos` como `?sombra=`.
//! `--relogio s` para vento, correnteza e nuvens no mesmo instante da foto do cliente anterior.
//! `--fotos` lê os `.json` que a foto do cliente anterior grava ao lado de cada `.png` (mapa, câmera e hora).
mod carga;
mod seres;
mod sombras;

use carga::DadosDoJogo;
use glam::Vec3;
use mundo::predios::Clareamento;
use mundo::{Mundo, Nivel};
use placa::{Camera, Opcoes, Parte, Placa, Pos, Quadro, Qualidade, Tique};
use serde_json::Value;
use std::error::Error;
use std::time::Instant;

fn gravar(caminho: &str, l: u32, a: u32, pixels: &[u8]) -> Result<(), Box<dyn Error>> {
    let arquivo = std::io::BufWriter::new(std::fs::File::create(caminho)?);
    let mut png = png::Encoder::new(arquivo, l, a);
    png.set_color(png::ColorType::Rgba);
    png.set_depth(png::BitDepth::Eight);
    png.write_header()?.write_image_data(pixels)?;
    Ok(())
}

/// Média de leituras de textura por ponto de chão visível (imagem do modo de medição).
fn media_de_amostras(pixels: &[u8]) -> (f64, f64) {
    let (mut soma, mut n) = (0.0, 0u32);
    for p in pixels
        .as_chunks::<4>()
        .0
        .iter()
        .filter(|p| p[1] == 255 && p[2] == 0)
    {
        soma += f64::from(p[0]) / 255.0 * 32.0;
        n += 1;
    }
    (
        soma / f64::from(n.max(1)),
        f64::from(n) / (pixels.len() / 4) as f64,
    )
}

/// (ms no processador, ms por quadro com a placa junto), em 300 quadros seguidos.
fn medir_tempo(
    placa: &Placa,
    quadro: &mut Quadro,
    camera: &Camera,
    partes: &mut [&mut dyn Parte],
    largura: u32,
    altura: u32,
) -> Result<(f64, f64), Box<dyn Error>> {
    let alvo = placa
        .device
        .create_texture(&placa::wgpu::TextureDescriptor {
            label: Some("medida"),
            size: placa::wgpu::Extent3d {
                width: largura,
                height: altura,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: placa::wgpu::TextureDimension::D2,
            format: placa.formato(),
            usage: placa::wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[placa.formato().remove_srgb_suffix()],
            texture_binding_view_dimension: None,
        });
    let vista = alvo.create_view(&Default::default());
    const QUADROS: u32 = 300;
    let inicio = Instant::now();
    let mut cpu = 0.0;
    for _ in 0..QUADROS {
        let t = Instant::now();
        quadro.desenhar(placa, &vista, (largura, altura), camera, partes);
        cpu += t.elapsed().as_secs_f64();
    }
    placa
        .device
        .poll(placa::wgpu::PollType::wait_indefinitely())?;
    let total = inicio.elapsed().as_secs_f64();
    let q = f64::from(QUADROS) / 1000.0;
    Ok((cpu / q, total / q))
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let valor = |nome: &str| {
        args.iter()
            .position(|a| a == nome)
            .and_then(|i| args.get(i + 1))
    };
    let computador = args.iter().any(|a| a == "--computador");
    let medir = args.iter().any(|a| a == "--amostras");
    let saida = valor("--saida").map_or("saida/mundo", String::as_str);
    std::fs::create_dir_all(saida)?;
    let raiz = std::env::var("DADOS_DO_JOGO")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into());
    let pontos = ler_pontos(valor("--pontos"), valor("--fotos"))?;

    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 }))?;
    // Como o jogo: o celular (o cliente anterior sem passada final) grava e mistura em sRGB.
    let placa = if computador {
        placa
    } else {
        placa.escrevendo_srgb()
    };
    let tique = match valor("--sombra-teste").map(String::as_str) {
        None => Tique::Padrao,
        Some("passagem") => Tique::Passagem,
        Some("passos") => Tique::Passos,
        Some(outro) => return Err(format!("--sombra-teste {outro}").into()),
    };
    let so_troca = args.iter().any(|a| a == "--sem-passagem");
    let placa = if (computador && !so_troca) || tique == Tique::Passagem {
        placa.com_passagem_da_sombra()
    } else {
        placa
    };
    let nivel = if computador {
        Nivel::Computador
    } else {
        Nivel::Celular
    };
    // Como o cliente anterior: o celular usa ASTC e o computador BC7.
    // `--bc7`: as texturas que o Chrome do Mac usa na foto do cliente anterior.
    let astc = !computador && placa.capacidades().astc && !args.iter().any(|a| a == "--bc7");
    let do_jogo = DadosDoJogo::abrir(raiz.clone(), astc)?;
    let quantos: usize = valor("--seres").map_or(Ok(0), |v| v.parse())?;

    let qualidade = match valor("--sombras").map(String::as_str) {
        None | Some("desligada") => Qualidade::Desligada,
        Some("simples") => Qualidade::Simples,
        Some("leve") => Qualidade::Leve,
        Some("alta") => Qualidade::Alta,
        Some(outra) => return Err(format!("--sombras {outra}").into()),
    };
    let tempos = valor("--tempos").cloned().unwrap_or_default();
    let mut quadro = Quadro::novo(&placa);
    quadro.pos = computador.then(Pos::default);
    quadro.tique = tique;
    for (nome, p) in &pontos {
        if valor("--so").is_some_and(|s| !s.split(',').any(|s| nome.contains(s))) {
            continue;
        }
        let c = &p["camera"];
        let v = |k: &str| {
            let n = |i: usize| c[k][i].as_f64().unwrap_or(0.0) as f32;
            Vec3::new(n(0), n(1), n(2))
        };
        let (largura, altura) = (
            p["largura"].as_u64().unwrap_or(915) as u32,
            p["altura"].as_u64().unwrap_or(412) as u32,
        );
        let tile = c["mapa"].as_str().unwrap_or("21_19");
        let hora = p["hora"].as_f64().or(c["hora"].as_f64()).unwrap_or(12.0) as f32;
        let mut pes = v("pes");
        let inicio = Instant::now();
        let mut mundo = Mundo::novo(&placa, nivel);
        if let Some(nivel) = valor("--nivel") {
            mundo.detalhe = match nivel.as_str() {
                "lite" => mundo::Detalhe::Lite,
                "medio" => mundo::Detalhe::Medio,
                "avancado" => mundo::Detalhe::Avancado,
                outro => return Err(format!("--nivel {outro}").into()),
            };
            // Como `Opcoes::passada`.
            let completa = mundo.detalhe != mundo::Detalhe::Lite;
            quadro.pos = computador.then(|| Pos {
                brilho: completa,
                fxaa: completa,
                ..Pos::default()
            });
        }
        mundo.piso(match valor("--piso").map(String::as_str) {
            Some("leve") => mundo::chao::Piso::Leve,
            Some("completo") => mundo::chao::Piso::Completo,
            _ => mundo::chao::Piso::Atual,
        });
        mundo.clarear_predios(match valor("--clarear").map(String::as_str) {
            Some("leve") => Clareamento::Leve,
            Some("medio") => Clareamento::Medio,
            Some("atual") => Clareamento::Atual,
            _ => Clareamento::Forte,
        });
        do_jogo.ambiente(&placa, &mut mundo)?;
        mundo.foco(pes);
        mundo.hora(hora);
        // Cena (metros, Y para cima) -> L2 (x, y).
        let jogador = [pes.x * 100.0, -pes.z * 100.0];
        let masmorra = match do_jogo.mapa(&placa, &mut mundo, tile, jogador, hora) {
            Ok(m) => m,
            Err(e) => {
                eprintln!("{nome}: {e}");
                continue;
            }
        };
        if computador && !masmorra {
            do_jogo.vizinhos(&mut mundo, tile);
        }
        mundo.enviar_tudo(&placa);
        let carga = inicio.elapsed().as_secs_f32();

        // `nome=céu:cenário`, os relógios que o cliente anterior tinha na hora da foto.
        let (ceu, cenario) = tempos
            .split(',')
            .filter_map(|t| t.split_once('='))
            .find(|(n, _)| n == nome)
            .map_or((None, None), |(_, t)| match t.split_once(':') {
                Some((a, b)) => (a.parse().ok(), b.parse().ok()),
                None => (t.parse().ok(), None),
            });
        // `noChao`: a altura do ponto é a do terreno (lugares escolhidos só por x e y).
        let subida = if p["noChao"].as_bool() == Some(true) {
            mundo.altura_em(pes.x, pes.z).map_or(0.0, |y| y - pes.y)
        } else {
            0.0
        };
        pes.y += subida;
        mundo.foco(pes);
        let relogio: Option<f32> = valor("--relogio").and_then(|v| v.parse().ok());
        let tempo = ceu.or(relogio).unwrap_or(30.0);
        mundo.relogio_do_cenario(cenario.or(relogio));
        // O instante da foto do cliente anterior (para a lua).
        if let Some(agora) = c["agora"].as_f64() {
            mundo.dia_de_jogo(agora / 14_400_000.0);
        }
        let camera = Camera::olhando(
            v("posicao") + Vec3::Y * subida,
            v("alvo") + Vec3::Y * subida,
            (c["fovVerticalGraus"].as_f64().unwrap_or(65.0) as f32).to_radians(),
            largura as f32 / altura as f32,
            c["perto"].as_f64().unwrap_or(0.1) as f32,
            tempo,
        );
        // `--clima neblina=densa,chuva=forte,nuvens=limpo,raios=nao`: as opções da janela.
        for (chave, v) in valor("--clima")
            .into_iter()
            .flat_map(|c| c.split(','))
            .filter_map(|p| p.split_once('='))
        {
            match chave {
                "neblina" => mundo.modo_de_neblina(v),
                "chuva" => mundo.chuva(Some(v)),
                "nuvens" => mundo.nuvens(v),
                "raios" => mundo.raios_de_sol(v == "sim"),
                _ => return Err(format!("clima: {chave}").into()),
            }
        }
        mundo.mostrar_amostras(medir);
        quadro.sombra = mundo.sombra(qualidade);
        let mut seres = if quantos > 0 {
            let frente = v("alvo") - v("posicao");
            Some(seres::Seres::novo(
                &placa, &mundo, &raiz, pes, frente, quantos,
            )?)
        } else {
            None
        };
        if let Some(s) = &mut seres {
            // Dois quadros: o primeiro monta o corpo e sobe malhas; o outro traz a luz da hora.
            quadro.fotografar(&placa, 64, 64, &camera, &mut [&mut mundo])?;
            s.luz(&mundo);
            quadro.sombra = mundo.sombra(qualidade);
            for _ in 0..3 {
                s.deitar_manchas(&mundo, 0.1);
                s.atualizar(&camera, 0.1);
                quadro.fotografar(&placa, 64, 64, &camera, &mut [&mut mundo, &mut s.criaturas])?;
            }
            s.atualizar(&camera, 0.0);
            eprintln!("seres: {:?}", s.criaturas.contadores());
        }
        // O mapa de sombra parado sai em fatias: sem isto a foto usava o da vista anterior.
        for _ in 0..if qualidade == Qualidade::Desligada {
            0
        } else {
            12
        } {
            quadro.fotografar(&placa, 64, 64, &camera, &mut [&mut mundo])?;
            quadro.sombra = mundo.sombra(qualidade);
        }
        let pixels = match &mut seres {
            Some(s) => quadro.fotografar(
                &placa,
                largura,
                altura,
                &camera,
                &mut [&mut mundo, &mut s.criaturas],
            )?,
            None => quadro.fotografar(&placa, largura, altura, &camera, &mut [&mut mundo])?,
        };
        if let Some(erro) = placa.erro() {
            return Err(erro.into());
        }
        if medir {
            let (media, parte) = media_de_amostras(&pixels);
            println!(
                "{nome}: {media:.2} leituras por ponto de chão ({:.0}% da tela)",
                parte * 100.0
            );
            continue;
        }
        gravar(&format!("{saida}/{nome}.png"), largura, altura, &pixels)?;
        if let Some(s) = &seres {
            println!("recortes {nome} {:?}", s.na_tela(&camera, largura, altura));
        }
        if let (Some(s), true) = (&mut seres, args.iter().any(|a| a == "--medir")) {
            println!("{nome}:");
            medir_sombras(
                &placa,
                &mut quadro,
                &mut mundo,
                s,
                &camera,
                (largura, altura),
            )?;
        }
        if let (Some(s), true) = (&mut seres, args.iter().any(|a| a == "--tira")) {
            tira(
                &placa,
                &mut quadro,
                &mut mundo,
                s,
                (
                    v("posicao") + Vec3::Y * subida,
                    v("alvo") + Vec3::Y * subida,
                    &camera,
                ),
                (largura, altura),
                &format!("{saida}/{nome}"),
                qualidade,
            )?;
        }
        if args.iter().any(|a| a == "--tique") {
            sombras::tique(
                &placa,
                &mut quadro,
                &mut mundo,
                (&camera, hora),
                (largura, altura),
                qualidade,
                &format!("{saida}/{nome}"),
            )?;
        }
        if let (Some(s), true) = (&mut seres, args.iter().any(|a| a == "--custo")) {
            sombras::custo(
                &placa,
                &mut quadro,
                &mut mundo,
                s,
                (&camera, hora),
                (largura, altura),
                qualidade,
            )?;
        }
        if let (Some(s), true) = (&mut seres, args.iter().any(|a| a == "--andar")) {
            let quantos = valor("--andar").and_then(|v| v.parse().ok()).unwrap_or(160);
            let sobe = Vec3::Y * subida;
            sombras::andar(
                &placa,
                &mut quadro,
                &mut mundo,
                s,
                (v("posicao") + sobe, v("alvo") + sobe, &camera),
                (largura, altura),
                (qualidade, quantos, &format!("{saida}/{nome}")),
            )?;
        }
        if args.iter().any(|a| a == "--ferver") {
            ferver(
                &placa,
                &mut quadro,
                &mut mundo,
                (
                    v("posicao") + Vec3::Y * subida,
                    v("alvo") + Vec3::Y * subida,
                    (c["fovVerticalGraus"].as_f64().unwrap_or(65.0) as f32).to_radians(),
                    tempo,
                ),
                (pes, hora),
                (largura, altura),
                qualidade,
                &format!("{saida}/{nome}"),
            )?;
        }
        if args.iter().any(|a| a == "--sem-tempo") {
            println!("{nome}");
            continue;
        }
        let n = mundo.contadores();
        let (cpu, total) = match &mut seres {
            Some(s) => medir_tempo(
                &placa,
                &mut quadro,
                &camera,
                &mut [&mut mundo, &mut s.criaturas],
                largura,
                altura,
            )?,
            None => medir_tempo(
                &placa,
                &mut quadro,
                &camera,
                &mut [&mut mundo],
                largura,
                altura,
            )?,
        };
        println!(
            "{nome}\t{tile}\tsombras {:?} {:.1} MB\tplaca {:?} ms\t{} desenhos\t{} triângulos\t{:.1} MB textura\t{:.1} MB geometria\t{} tufos\tcpu {cpu:.2} ms\tquadro {total:.2} ms\tcarga {carga:.1} s\tchão {:?} (cliente anterior {:.2})",
            qualidade,
            quadro.bytes_das_sombras() as f64 / 1e6,
            quadro.ms_gpu(),
            n.desenhos,
            n.triangulos,
            n.bytes_textura as f64 / 1e6,
            n.bytes_geometria as f64 / 1e6,
            n.tufos_de_grama,
            mundo.altura_em(pes.x, pes.z),
            pes.y,
        );
    }
    Ok(())
}

/// Mediana de (ms no processador, ms do quadro esperando a placa) por nível, em blocos
/// alternados para a carga da máquina pesar igual em todos. O personagem corre.
fn medir_sombras(
    placa: &Placa,
    quadro: &mut Quadro,
    mundo: &mut Mundo,
    s: &mut seres::Seres,
    camera: &Camera,
    (largura, altura): (u32, u32),
) -> Result<(), Box<dyn Error>> {
    let alvo = placa
        .device
        .create_texture(&placa::wgpu::TextureDescriptor {
            label: Some("medida"),
            size: placa::wgpu::Extent3d {
                width: largura,
                height: altura,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: placa::wgpu::TextureDimension::D2,
            format: placa.formato(),
            usage: placa::wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[placa.formato().remove_srgb_suffix()],
            texture_binding_view_dimension: None,
        });
    let vista = alvo.create_view(&Default::default());
    let niveis = [Qualidade::Desligada, Qualidade::Simples, Qualidade::Alta];
    let mut cpu = [const { Vec::new() }; 3];
    let mut total = [const { Vec::new() }; 3];
    let mut desenhos = [(0u32, 0u32); 3];
    let pes = s.pes();
    for _volta in 0..4 {
        for (n, &q) in niveis.iter().enumerate() {
            s.voltar(pes);
            for i in 0..90 {
                let p = s.correr(mundo, 1.0 / 60.0);
                mundo.foco(p);
                let inicio = Instant::now();
                s.atualizar(camera, 1.0 / 60.0);
                quadro.sombra = mundo.sombra(q);
                quadro.desenhar(
                    placa,
                    &vista,
                    (largura, altura),
                    camera,
                    &mut [&mut *mundo, &mut s.criaturas],
                );
                let no_processador = inicio.elapsed().as_secs_f64() * 1000.0;
                placa
                    .device
                    .poll(placa::wgpu::PollType::wait_indefinitely())?;
                if let Some(erro) = placa.erro() {
                    return Err(erro.into());
                }
                // Os primeiros criam os mapas.
                if i >= 8 {
                    cpu[n].push(no_processador);
                    total[n].push(inicio.elapsed().as_secs_f64() * 1000.0);
                    let d = quadro.desenhos_das_sombras();
                    desenhos[n] = (desenhos[n].0.max(d.0), desenhos[n].1.max(d.1));
                }
            }
        }
    }
    let mediana = |v: &mut Vec<f64>| {
        v.sort_by(f64::total_cmp);
        v[v.len() / 2]
    };
    for (n, q) in niveis.iter().enumerate() {
        println!(
            "medida {q:?}: cpu {:.2} ms, quadro {:.2} ms, desenhos da sombra por quadro: parado até {}, seres {}",
            mediana(&mut cpu[n]),
            mediana(&mut total[n]),
            desenhos[n].0,
            desenhos[n].1,
        );
    }
    s.voltar(pes);
    mundo.foco(pes);
    Ok(())
}

/// O jogador anda a 5 m/s com a câmera atrás, como no jogo, e se mede o que pisca no chão: a
/// segunda diferença entre três quadros seguidos (o que só desliza quase não conta). Vai com e
/// sem sombra; a diferença é o que a sombra faz "ferver".
#[allow(clippy::too_many_arguments)]
fn ferver(
    placa: &Placa,
    quadro: &mut Quadro,
    mundo: &mut Mundo,
    base: (Vec3, Vec3, f32, f32),
    (pes, hora): (Vec3, f32),
    (largura, altura): (u32, u32),
    qualidade: Qualidade,
    saida: &str,
) -> Result<(), Box<dyn Error>> {
    const QUADROS: usize = 90;
    let (posicao, alvo, abertura, tempo) = base;
    let mut pisca = [0.0_f64; 2];
    for (k, q) in [Qualidade::Desligada, qualidade].into_iter().enumerate() {
        let mut ultimos: Vec<Vec<u8>> = Vec::new();
        for i in 0..QUADROS + 14 {
            // Os primeiros só assentam os mapas.
            let n = i.saturating_sub(14) as f32;
            let andou = Vec3::new(0.15, 0.0, -0.99) * n * 5.0 / 60.0;
            let camera = Camera::olhando(
                posicao + andou,
                alvo + andou,
                abertura,
                largura as f32 / altura as f32,
                0.1,
                tempo,
            );
            mundo.foco(pes + andou);
            mundo.hora(hora + n * 6.0 / 3600.0 / 60.0);
            quadro.sombra = mundo.sombra(q);
            let pixels = quadro.fotografar(placa, largura, altura, &camera, &mut [&mut *mundo])?;
            if i >= 14 {
                ultimos.push(pixels);
            }
            if let [a, b, c] = ultimos.as_slice() {
                // Só o chão: abaixo do primeiro terço; canal verde.
                let de = (altura as usize / 3) * largura as usize * 4;
                let soma: f64 = (de + 1..b.len())
                    .step_by(4)
                    .map(|p| (f64::from(a[p]) - 2.0 * f64::from(b[p]) + f64::from(c[p])).powi(2))
                    .sum();
                pisca[k] += soma / ((b.len() - de) / 4) as f64;
                if k == 1 && (i == 60 || i == 61) {
                    gravar(&format!("{saida}-ferve{i}.png"), largura, altura, c)?;
                }
                ultimos.remove(0);
            }
        }
    }
    let n = (QUADROS - 2) as f64;
    println!(
        "ferver: chão {:.1}, com sombra {:.1}, a sombra soma {:.1}",
        pisca[0] / n,
        pisca[1] / n,
        (pisca[1] - pisca[0]) / n
    );
    Ok(())
}

/// Oito quadros com o personagem correndo e a câmera atrás dele, girando um pouco.
#[allow(clippy::too_many_arguments)]
fn tira(
    placa: &Placa,
    quadro: &mut Quadro,
    mundo: &mut Mundo,
    s: &mut seres::Seres,
    (posicao, alvo, base): (Vec3, Vec3, &Camera),
    (largura, altura): (u32, u32),
    saida: &str,
    qualidade: Qualidade,
) -> Result<(), Box<dyn Error>> {
    let inicio = s.pes();
    let abertura = 2.0 * (1.0 / base.vista_projecao.y_axis.length()).atan();
    for i in 0..8 {
        let mut pixels = Vec::new();
        // Quadros de 1/60 s como no jogo; grava um a cada seis.
        for _ in 0..6 {
            let pes = s.correr(mundo, 1.0 / 60.0);
            mundo.foco(pes);
            let andou = pes - inicio;
            let giro = glam::Quat::from_rotation_y(i as f32 * 0.035);
            let centro = alvo + andou;
            let camera = Camera::olhando(
                centro + giro * (posicao - alvo),
                centro,
                abertura,
                largura as f32 / altura as f32,
                0.1,
                base.tempo,
            );
            quadro.sombra = mundo.sombra(qualidade);
            s.atualizar(&camera, 1.0 / 60.0);
            pixels = quadro.fotografar(
                placa,
                largura,
                altura,
                &camera,
                &mut [&mut *mundo, &mut s.criaturas],
            )?;
        }
        gravar(&format!("{saida}-tira{i}.png"), largura, altura, &pixels)?;
    }
    Ok(())
}

/// (nome, ficha com `camera`).
fn ler_pontos(
    arquivo: Option<&String>,
    pasta: Option<&String>,
) -> Result<Vec<(String, Value)>, Box<dyn Error>> {
    if let Some(pasta) = pasta {
        let mut lista = Vec::new();
        for e in std::fs::read_dir(pasta)? {
            let caminho = e?.path();
            if caminho.extension().is_some_and(|x| x == "json") {
                let nome = caminho.file_stem().unwrap_or_default().to_string_lossy();
                let ficha = serde_json::from_slice(&std::fs::read(&caminho)?)?;
                lista.push((nome.into_owned(), ficha));
            }
        }
        lista.sort_by(|a, b| a.0.cmp(&b.0));
        return Ok(lista);
    }
    let arquivo = arquivo.map_or("verificacao/pontos-elven.json", String::as_str);
    let v: Value = serde_json::from_slice(&std::fs::read(arquivo)?)?;
    Ok(v["pontos"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| (p["nome"].as_str().unwrap_or("ponto").to_string(), p.clone()))
        .collect())
}
