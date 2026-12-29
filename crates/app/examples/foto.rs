//! A cena da demonstração sem navegador: `cargo run -p app --example foto [saida.png] [amostras]`.
use app::demo::{self, Demo};
use placa::{Opcoes, Placa, Quadro};
use std::error::Error;

const LARGURA: u32 = 915;
const ALTURA: u32 = 515;

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = std::env::args().skip(1);
    let caminho = args.next().unwrap_or_else(|| "saida/foto.png".into());
    let amostras = args.next().map(|a| a.parse()).transpose()?.unwrap_or(4);

    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras }))?;
    let mut cena = Demo::nova(&placa)?;
    let mut quadro = Quadro::novo(&placa);
    quadro.fundo = demo::FUNDO;
    let camera = demo::camera(0.0, LARGURA as f32 / ALTURA as f32);
    let pixels = quadro.fotografar(&placa, LARGURA, ALTURA, &camera, &mut [&mut cena])?;
    if let Some(erro) = placa.erro() {
        return Err(erro.into());
    }

    if let Some(pasta) = std::path::Path::new(&caminho).parent() {
        std::fs::create_dir_all(pasta)?;
    }
    let arquivo = std::io::BufWriter::new(std::fs::File::create(&caminho)?);
    let mut png = png::Encoder::new(arquivo, LARGURA, ALTURA);
    png.set_color(png::ColorType::Rgba);
    png.set_depth(png::BitDepth::Eight);
    png.set_source_srgb(png::SrgbRenderingIntent::Perceptual);
    png.write_header()?.write_image_data(&pixels)?;
    let c = placa.capacidades();
    println!("{caminho}: {} {:?}", c.nome, c.comprimidas());
    Ok(())
}
