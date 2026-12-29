//! Arquivos do cliente anterior lidos do disco: modelos, texturas (os mesmos KTX2 ASTC do celular) e fonte.
use super::gltf;
use contratos::modelo::Modelo;
use criaturas::texto::{Glifo, Rasterizador};
use criaturas::{Criaturas, FormatoDeImagem, Imagem};
use std::collections::{HashMap, HashSet};
use std::error::Error;
use std::path::PathBuf;
use std::sync::Arc;

pub struct Jogo {
    pub do_jogo: PathBuf,
    modelos: HashMap<String, Arc<Modelo>>,
    texturas: HashSet<String>,
}

fn png_rgba(caminho: &std::path::Path) -> Result<Imagem, Box<dyn Error>> {
    let mut d = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(caminho)?));
    d.set_transformations(
        png::Transformations::normalize_to_color8() | png::Transformations::ALPHA,
    );
    let mut leitor = d.read_info()?;
    let mut pontos = vec![0; leitor.output_buffer_size().ok_or("imagem grande")?];
    let info = leitor.next_frame(&mut pontos)?;
    pontos.truncate(info.buffer_size());
    let rgba = match info.color_type {
        png::ColorType::Rgba => pontos,
        png::ColorType::GrayscaleAlpha => pontos
            .as_chunks::<2>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[0], p[0], p[1]])
            .collect(),
        outro => return Err(format!("PNG {outro:?}").into()),
    };
    Ok(Imagem {
        formato: FormatoDeImagem::Rgba8,
        srgb: true,
        largura: info.width,
        altura: info.height,
        niveis: vec![rgba],
    })
}

fn ktx2(dados: &[u8]) -> Result<Imagem, Box<dyn Error>> {
    let k = placa::ktx2::ler(dados)?;
    Ok(Imagem {
        formato: match k.formato.familia {
            placa::ktx2::Familia::Astc4x4 => FormatoDeImagem::Astc4x4,
            placa::ktx2::Familia::Bc7 => FormatoDeImagem::Bc7,
        },
        srgb: k.formato.srgb,
        largura: k.largura,
        altura: k.altura,
        niveis: k.niveis.iter().map(|n| n.to_vec()).collect(),
    })
}

impl Jogo {
    pub fn novo() -> Self {
        let do_jogo = std::env::var("DADOS_DO_JOGO")
            .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo").into());
        Self {
            do_jogo: do_jogo.into(),
            modelos: HashMap::new(),
            texturas: HashSet::new(),
        }
    }

    pub fn json(&self, caminho: &str) -> Result<serde_json::Value, Box<dyn Error>> {
        Ok(serde_json::from_slice(&std::fs::read(
            self.do_jogo.join(caminho),
        )?)?)
    }

    /// `caminho` a partir de `characters`; `textura` troca a de todos os materiais.
    pub fn modelo(
        &mut self,
        caminho: &str,
        textura: Option<&str>,
    ) -> Result<Arc<Modelo>, Box<dyn Error>> {
        let chave = format!("{caminho}|{textura:?}");
        if let Some(m) = self.modelos.get(&chave) {
            return Ok(m.clone());
        }
        let mut m = gltf::ler(&self.do_jogo.join("editor/characters"), caminho)?;
        if let Some(t) = textura {
            // Como o `MeshStandardMaterial` novo do cliente anterior: a cor do glTF não vale.
            for material in &mut m.materiais {
                material.textura = Some(t.to_owned());
                material.cor = [1.0; 4];
            }
        }
        let m = Arc::new(m);
        self.modelos.insert(chave, m.clone());
        Ok(m)
    }

    /// O corpo com a textura do rosto trocada (`arquivos` faz o mesmo).
    pub fn corpo(
        &mut self,
        caminho: &str,
        rosto: Option<(&str, &str)>,
    ) -> Result<Arc<Modelo>, Box<dyn Error>> {
        let Some((no, textura)) = rosto else {
            return self.modelo(caminho, None);
        };
        let chave = format!("{caminho}|{textura}");
        if let Some(m) = self.modelos.get(&chave) {
            return Ok(m.clone());
        }
        let mut m = (*self.modelo(caminho, None)?).clone();
        let materiais: Vec<usize> = m
            .nos
            .iter()
            .filter(|n| n.nome == no)
            .flat_map(|n| &n.primitivas)
            .filter_map(|&p| m.primitivas.get(p)?.material)
            .collect();
        for i in materiais {
            m.materiais[i].textura = Some(format!("faces/{textura}"));
        }
        let m = Arc::new(m);
        self.modelos.insert(chave, m.clone());
        Ok(m)
    }

    pub fn textura(&mut self, c: &mut Criaturas, nome: &str) -> Result<(), Box<dyn Error>> {
        if !self.texturas.insert(nome.to_owned()) {
            return Ok(());
        }
        let personagens = self.do_jogo.join("editor/characters");
        if let Some(rosto) = nome.strip_prefix("faces/") {
            let caminho = self
                .do_jogo
                .join(format!("assets/library-ktx2/{rosto}.astc.ktx2"));
            let dados = std::fs::read(&caminho).or_else(|_| {
                std::fs::read(
                    self.do_jogo
                        .join(format!("assets/library/{rosto}.astc.ktx2")),
                )
            })?;
            c.registrar_textura(nome, ktx2(&dados)?);
            return Ok(());
        }
        let base = nome.strip_suffix(".png").unwrap_or(nome);
        let nativo = personagens.join(format!("ktx2/{base}.astc.ktx2"));
        let imagem = match std::fs::read(&nativo) {
            Ok(d) => ktx2(&d)?,
            Err(_) => png_rgba(&personagens.join(nome))?,
        };
        c.registrar_textura(nome, imagem);
        Ok(())
    }

    pub fn texturas_de(&mut self, c: &mut Criaturas, m: &Modelo) -> Result<(), Box<dyn Error>> {
        for nome in m.materiais.iter().filter_map(|m| m.textura.as_deref()) {
            self.textura(c, nome)?;
        }
        Ok(())
    }
}

/// Letras da fonte Inter (ou Arial) para o teste nativo.
pub struct Fonte(fontdue::Font);

impl Fonte {
    pub fn abrir() -> Result<Self, Box<dyn Error>> {
        let caminhos = [
            std::env::var("FONTE").unwrap_or_default(),
            "/System/Library/Fonts/Supplemental/Arial.ttf".into(),
        ];
        let dados = caminhos
            .iter()
            .find_map(|c| std::fs::read(c).ok())
            .ok_or("sem fonte; defina FONTE=arquivo.ttf")?;
        Ok(Self(fontdue::Font::from_bytes(
            dados,
            fontdue::FontSettings::default(),
        )?))
    }
}

impl Rasterizador for Fonte {
    fn glifo(&mut self, letra: char, tamanho_px: u32) -> Glifo {
        let (m, cobertura) = self.0.rasterize(letra, tamanho_px as f32);
        Glifo {
            largura: m.width as u32,
            altura: m.height as u32,
            esquerda: m.xmin,
            topo: m.height as i32 + m.ymin,
            avanco: m.advance_width,
            cobertura,
        }
    }

    fn linha(&mut self, tamanho_px: u32) -> (f32, f32) {
        self.0
            .horizontal_line_metrics(tamanho_px as f32)
            .map_or((tamanho_px as f32 * 0.97, tamanho_px as f32 * 0.24), |l| {
                (l.ascent, -l.descent)
            })
    }
}
