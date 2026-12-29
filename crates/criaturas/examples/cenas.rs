//! Desenha sem navegador as cenas que `fotos/do_jogo.mjs` fotografou no cliente anterior e põe lado a lado
//! (cliente anterior à esquerda). `cargo run --release -p criaturas --example cenas [nome...]`.
//! `cargo run --release -p criaturas --example cenas -- --medir` mede 60 e 200 seres.
#[path = "comum/gltf.rs"]
mod gltf;
#[path = "comum/jogo.rs"]
mod jogo;

#[path = "comum/cena.rs"]
mod cena;
#[path = "comum/serie.rs"]
mod serie;

use cena::{carregar, final_dos_seres, posar, vec3};
use contratos::cena::Ser;
use criaturas::Criaturas;
use glam::Vec3;
use jogo::Jogo;
use placa::{Opcoes, Parte, Placa, Quadro};
use serde_json::Value;
use std::error::Error;
use std::path::PathBuf;
use std::time::Instant;

fn gravar(caminho: &std::path::Path, l: u32, a: u32, pontos: &[u8]) -> Result<(), Box<dyn Error>> {
    let arquivo = std::io::BufWriter::new(std::fs::File::create(caminho)?);
    let mut png = png::Encoder::new(arquivo, l, a);
    png.set_color(png::ColorType::Rgba);
    png.set_depth(png::BitDepth::Eight);
    png.write_header()?.write_image_data(pontos)?;
    Ok(())
}

fn abrir_png(caminho: &std::path::Path) -> Result<(u32, u32, Vec<u8>), Box<dyn Error>> {
    let mut d = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(caminho)?));
    d.set_transformations(
        png::Transformations::normalize_to_color8() | png::Transformations::ALPHA,
    );
    let mut leitor = d.read_info()?;
    let mut pontos = vec![0; leitor.output_buffer_size().ok_or("imagem grande")?];
    let info = leitor.next_frame(&mut pontos)?;
    Ok((info.width, info.height, pontos))
}

pub fn saida() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../saida/criaturas")
}

/// sRGB de 8 bits para o `fundo` linear do quadro.
fn linear(v: u8) -> f64 {
    let v = f64::from(v) / 255.0;
    if v <= 0.040_45 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

fn desenhar(placa: &Placa, nome: &str) -> Result<(), Box<dyn Error>> {
    let pasta = saida();
    let dados: Value = serde_json::from_slice(&std::fs::read(pasta.join(format!("{nome}.json")))?)?;
    let mut jogo = Jogo::novo();
    let mut c = Criaturas::novo(placa);
    let cena = carregar(&mut jogo, &mut c, &dados)?;
    let (l, a, do_jogo) = abrir_png(&pasta.join(format!("do_jogo-{nome}.png")))?;
    let mut quadro = Quadro::novo(placa);
    // O fundo liso do cliente anterior, tirado da própria foto.
    quadro.fundo = [linear(do_jogo[0]), linear(do_jogo[1]), linear(do_jogo[2])];
    posar(&mut c, &cena);
    let seres = final_dos_seres(&cena);
    if std::env::var("CLIPE").is_ok() {
        for s in &seres {
            eprintln!("{} {:?}", s.id, c.animacao(s.id));
        }
    }
    c.atualizar(&seres, &cena.camera, 0.0);
    // Dois quadros: o primeiro sobe malhas e texturas.
    let mut pontos = Vec::new();
    for _ in 0..2 {
        c.atualizar(&seres, &cena.camera, 0.0);
        pontos = quadro.fotografar(
            placa,
            cena.largura,
            cena.altura,
            &cena.camera,
            &mut [&mut c as &mut dyn Parte],
        )?;
    }
    if let Some(erro) = placa.erro() {
        return Err(erro.into());
    }
    gravar(
        &pasta.join(format!("rs-{nome}.png")),
        cena.largura,
        cena.altura,
        &pontos,
    )?;
    if (l, a) == (cena.largura, cena.altura) {
        let linha = (l * 4) as usize;
        let lado: Vec<u8> = do_jogo
            .chunks_exact(linha)
            .zip(pontos.chunks_exact(linha))
            .flat_map(|(x, y)| {
                x.iter()
                    .chain([255, 0, 0, 255].iter().cycle().take(8))
                    .chain(y)
            })
            .copied()
            .collect();
        gravar(&pasta.join(format!("lado-{nome}.png")), 2 * l + 2, a, &lado)?;
    }
    println!("{nome}: {:?}", c.contadores());
    if (l, a) == (cena.largura, cena.altura) {
        let (total, no_desenho, pior) = comparar(&do_jogo, &pontos);
        println!("{nome}: {total:.3}% da imagem, {no_desenho:.2}% do desenho, máxima {pior}");
    }
    Ok(())
}

/// Pontos com algum canal a mais de 8 de distância: `(% da imagem, % dos pontos que um dos
/// dois desenhou, maior diferença)`.
fn comparar(a: &[u8], b: &[u8]) -> (f32, f32, u8) {
    let fundo = [a[0], a[1], a[2]];
    let longe = |x: &[u8], y: &[u8]| (0..3).map(|i| x[i].abs_diff(y[i])).max().unwrap_or(0);
    let (mut dif, mut desenhados, mut pior) = (0u32, 0u32, 0u8);
    let total = a.len() / 4;
    for (x, y) in a.as_chunks::<4>().0.iter().zip(b.as_chunks::<4>().0) {
        let d = longe(x, y);
        pior = pior.max(d);
        dif += u32::from(d > 8);
        desenhados += u32::from(longe(x, &fundo) > 8 || longe(y, &fundo) > 8);
    }
    (
        dif as f32 * 100.0 / total as f32,
        dif as f32 * 100.0 / desenhados.max(1) as f32,
        pior,
    )
}

fn mediana(mut v: Vec<f32>) -> f32 {
    v.sort_by(f32::total_cmp);
    v.get(v.len() / 2).copied().unwrap_or(0.0)
}

/// 300 quadros de `quantos` seres andando e atacando, na câmera da cena de 60.
fn medir(placa: &Placa, quantos: usize, fontes: &[&str]) -> Result<(), Box<dyn Error>> {
    let ler = |n: &str| -> Result<Value, Box<dyn Error>> {
        Ok(serde_json::from_slice(&std::fs::read(
            saida().join(format!("{n}.json")),
        )?)?)
    };
    // A câmera é a da cena de 60; os seres, os das cenas pedidas, numa grade de dez colunas.
    let mut dados = ler("sessenta")?;
    let grade: Vec<Vec3> = dados["seres"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|s| vec3(&s["pes"]))
        .collect();
    if fontes != ["sessenta"] {
        let mut seres = Vec::new();
        for f in fontes {
            seres.extend(ler(f)?["seres"].as_array().cloned().unwrap_or_default());
        }
        for (i, s) in seres.iter_mut().enumerate() {
            let p = grade[i % grade.len()];
            s["pes"] = serde_json::json!([p.x, p.y, p.z]);
        }
        dados["seres"] = Value::Array(seres);
        dados["alvo"] = Value::Null;
    }
    let mut jogo = Jogo::novo();
    let mut c = Criaturas::novo(placa);
    let mut cena = carregar(&mut jogo, &mut c, &dados)?;
    let ajustes = jogo.json("assets/gamedata/nameplate.json")?;
    let base = dados["seres"].as_array().ok_or("cena sem seres")?.clone();
    for i in base.len()..quantos {
        let mut s = base[i % base.len()].clone();
        s["id"] = Value::from(3_000_000 + i);
        let p = vec3(&s["pes"]) + Vec3::new(0.3, 0.0, 0.35) * (i / base.len()) as f32;
        s["pes"] = serde_json::json!([p.x, p.y, p.z]);
        cena.seres
            .push(cena::registrar(&mut jogo, &mut c, &ajustes, &dados, &s)?);
    }
    // Quanto custa, na CPU, preparar tudo de uma vez e o maior quadro com o orçamento padrão.
    let preparo = {
        let mut outro = Criaturas::novo(placa);
        let cena2 = carregar(&mut jogo, &mut outro, &dados)?;
        // `carregar` tira o limite para as fotos; aqui vale o do jogo.
        outro.definir_orcamento_de_preparo(4_000);
        let seres: Vec<Ser> = cena2.seres.iter().map(|&(s, _)| s).collect();
        let (mut quadros, mut pior, mut total) = (0, 0.0_f32, 0.0_f32);
        while quadros == 0 || outro.esperando_preparo() > 0 {
            let t = Instant::now();
            outro.atualizar(&seres, &cena2.camera, 1.0 / 60.0);
            let ms = t.elapsed().as_secs_f32() * 1000.0;
            (quadros, pior, total) = (quadros + 1, pior.max(ms), total + ms);
        }
        format!(
            "preparo de {} aparências: {total:.1} ms em {quadros} quadros, pior {pior:.1} ms",
            seres.len()
        )
    };
    let (l, a) = (cena.largura, cena.altura);
    let textura = placa
        .device
        .create_texture(&placa::wgpu::TextureDescriptor {
            label: Some("medida"),
            size: placa::wgpu::Extent3d {
                width: l,
                height: a,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: placa::wgpu::TextureDimension::D2,
            format: placa.formato(),
            usage: placa::wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
    let vista = textura.create_view(&Default::default());
    let mut quadro = Quadro::novo(placa);
    let mut seres: Vec<Ser> = cena.seres.iter().map(|&(s, _)| s).collect();
    let (mut atualizar, mut desenho, mut gpu) = (Vec::new(), Vec::new(), Vec::new());
    let mut espera = Vec::new();
    for n in 0..360 {
        for s in &mut seres {
            s.tempo_gesto = (n as f32 / 60.0) % 1.5;
        }
        let t0 = Instant::now();
        c.atualizar(&seres, &cena.camera, 1.0 / 60.0);
        let t1 = Instant::now();
        quadro.desenhar(
            placa,
            &vista,
            (l, a),
            &cena.camera,
            &mut [&mut c as &mut dyn Parte],
        );
        let t2 = Instant::now();
        placa
            .device
            .poll(placa::wgpu::PollType::wait_indefinitely())?;
        let t3 = Instant::now();
        // Os primeiros quadros sobem malhas e texturas.
        if n >= 60 {
            atualizar.push((t1 - t0).as_secs_f32() * 1000.0);
            desenho.push((t2 - t1).as_secs_f32() * 1000.0);
            gpu.extend(quadro.ms_gpu().filter(|&ms| ms > 0.0));
            espera.push((t3 - t2).as_secs_f32() * 1000.0);
        }
    }
    if let Some(erro) = placa.erro() {
        return Err(erro.into());
    }
    let k = c.contadores();
    println!("{preparo}");
    println!("triângulos por quadro: {}", k.triangulos);
    println!(
        "{quantos} seres ({l}x{a}, 4 amostras): CPU atualizar {:.3} ms + preparar/gravar {:.3} ms, GPU {} (espera da placa {:.3} ms); \
         {} visíveis, {} desenhos, {} instâncias, {} poses e {} ossos no último quadro; texturas {:.1} MB",
        mediana(atualizar),
        mediana(desenho),
        if gpu.is_empty() {
            "sem medida".to_owned()
        } else {
            format!("{:.3} ms", mediana(gpu))
        },
        mediana(espera),
        k.visiveis,
        k.desenhos,
        k.instancias,
        k.poses,
        k.ossos,
        c.bytes_de_textura() as f64 / 1e6,
    );
    Ok(())
}

fn main() -> Result<(), Box<dyn Error>> {
    let placa =
        pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 }))?.escrevendo_srgb();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--medir") {
        let jogadores = ["corpos-alto-1", "corpos-alto-2", "corpos-alto-3"];
        for n in [60, 200] {
            println!("-- monstros");
            medir(&placa, n, &["sessenta"])?;
            println!("-- jogadores de grau alto");
            medir(&placa, n, &jogadores)?;
        }
        return Ok(());
    }
    let todas = [
        "parado",
        "correndo",
        "atacando",
        "sentado",
        "criaturas",
        "alvo",
        "sessenta",
    ];
    let extras = ["corpos-inicial", "corpos-alto", "variadas"]
        .iter()
        .flat_map(|g| (1..=3).map(move |n| format!("{g}-{n}")));
    if args.iter().any(|a| a == "--serie") {
        for nome in ["pc1", "pc2", "celular"] {
            let caminho = saida().join(format!("serie-{nome}.json"));
            if caminho.exists() {
                let dados = serde_json::from_slice(&std::fs::read(caminho)?)?;
                serie::repetir(&placa, nome, &dados)?;
            }
        }
        return Ok(());
    }
    let base: Vec<String> = todas
        .iter()
        .map(ToString::to_string)
        .chain(extras)
        .collect();
    // Qualquer outra cena fotografada pelo cliente anterior (estados e objetos) também vale.
    let mut nomes: Vec<String> = std::fs::read_dir(saida())?
        .filter_map(Result::ok)
        .filter_map(|f| {
            let n = f.file_name().into_string().ok()?;
            let n = n.strip_suffix(".json")?.to_owned();
            saida()
                .join(format!("do_jogo-{n}.png"))
                .exists()
                .then_some(n)
        })
        .filter(|n| !base.contains(n))
        .collect();
    nomes.sort_unstable();
    for nome in base
        .into_iter()
        .filter(|n| saida().join(format!("{n}.json")).exists())
        .chain(nomes)
    {
        if args.is_empty() || args.iter().any(|a| nome.starts_with(a.as_str())) {
            desenhar(&placa, &nome)?;
        }
    }
    Ok(())
}
