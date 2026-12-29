//! Seres do cliente anterior em volta do ponto, para conferir as sombras: o próprio (com espada), NPCs e
//! monstros numa grade, parados ou correndo.
#[path = "../../../criaturas/examples/comum/gltf.rs"]
mod gltf;

use contratos::cena::{Gesto, Ser, Tipo};
use contratos::modelo::Modelo;
use criaturas::{Aparencia, Criaturas, Especie, FormatoDeImagem, Imagem, Movimentos, Preso};
use glam::{Quat, Vec3};
use mundo::Mundo;
use placa::Placa;
use std::collections::HashSet;
use std::error::Error;
use std::path::{Path, PathBuf};
use std::sync::Arc;

type Res<T> = Result<T, Box<dyn Error>>;

const MODELOS: [&str; 5] = [
    "monsters/models/a_guard_MElf_m00.gltf",
    "monsters/models/orc_m00.gltf",
    "monsters/models/gremlin_m00.gltf",
    "monsters/models/wolf_m00.gltf",
    "monsters/models/a_trader_FElf_m00.gltf",
];
const EU: &str = "models/elf_m.gltf";
const ESPADA: &str = "weapons/models/bastard_sword_m00_wp.gltf";

pub struct Seres {
    pub criaturas: Criaturas,
    lista: Vec<Ser>,
}

fn imagem(caminho: &Path) -> Res<Imagem> {
    let mut d = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(caminho)?));
    d.set_transformations(
        png::Transformations::normalize_to_color8() | png::Transformations::ALPHA,
    );
    let mut leitor = d.read_info()?;
    let mut pontos = vec![0; leitor.output_buffer_size().ok_or("imagem grande")?];
    let info = leitor.next_frame(&mut pontos)?;
    pontos.truncate(info.buffer_size());
    Ok(Imagem {
        formato: FormatoDeImagem::Rgba8,
        srgb: true,
        largura: info.width,
        altura: info.height,
        niveis: vec![pontos],
    })
}

fn ktx2(dados: &[u8]) -> Res<Imagem> {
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

fn modelo(
    c: &mut Criaturas,
    pasta: &Path,
    caminho: &str,
    vistas: &mut HashSet<String>,
) -> Res<Arc<Modelo>> {
    let m = gltf::ler(pasta, caminho)?;
    for nome in m.materiais.iter().filter_map(|m| m.textura.as_deref()) {
        if !vistas.insert(nome.to_owned()) {
            continue;
        }
        let base = nome.strip_suffix(".png").unwrap_or(nome);
        let nativo = pasta.join(format!("ktx2/{base}.astc.ktx2"));
        let textura = match std::fs::read(nativo) {
            Ok(d) => ktx2(&d)?,
            Err(_) => imagem(&pasta.join(nome))?,
        };
        c.registrar_textura(nome, textura);
    }
    Ok(Arc::new(m))
}

fn chao(mundo: &Mundo, x: f32, z: f32, perto_de: f32) -> f32 {
    let de = Vec3::new(x, perto_de + 1.5, z);
    mundo
        .trace(de, Vec3::NEG_Y, 30.0)
        .map(|t| de.y - t.distancia)
        .or_else(|| mundo.altura_em(x, z))
        .unwrap_or(perto_de)
}

impl Seres {
    /// `quantos` seres: o primeiro nos `pes`, os outros numa grade à frente dele.
    pub fn novo(
        placa: &Placa,
        mundo: &Mundo,
        do_jogo: &str,
        pes: Vec3,
        frente: Vec3,
        quantos: usize,
    ) -> Res<Self> {
        let pasta = PathBuf::from(do_jogo).join("editor/characters");
        let mut c = Criaturas::novo(placa);
        c.definir_orcamento_de_envio(64 << 20);
        let mut vistas = HashSet::new();
        let corpos: Vec<Arc<Modelo>> = MODELOS
            .iter()
            .map(|m| modelo(&mut c, &pasta, m, &mut vistas))
            .collect::<Res<_>>()?;
        let eu = modelo(&mut c, &pasta, EU, &mut vistas)?;
        let espada = modelo(&mut c, &pasta, ESPADA, &mut vistas)?;
        let movimentos = || Movimentos {
            parado: Some("idle".into()),
            andar: Some("walk".into()),
            correr: Some("run".into()),
            atacar: Some("attack".into()),
            morrer: Some("die".into()),
            guarda: None,
            gestos: [const { None }; 3],
            magias: Default::default(),
        };
        let frente = Vec3::new(frente.x, 0.0, frente.z).normalize_or(Vec3::NEG_Z);
        let lado = frente.cross(Vec3::Y);
        let colunas = (quantos as f32).sqrt().ceil().max(1.0) as usize;
        let mut lista = Vec::new();
        for i in 0..quantos {
            let id = i as i32 + 1;
            let (corpo, presos) = if i == 0 {
                let preso = Preso {
                    osso: "Weapon_R_Bone".into(),
                    posicao: Vec3::ZERO,
                    giro: Quat::IDENTITY,
                    modelo: espada.clone(),
                };
                (eu.clone(), vec![preso])
            } else {
                (corpos[(i - 1) % corpos.len()].clone(), Vec::new())
            };
            c.definir_aparencia(
                id,
                Aparencia {
                    especie: Especie::Npc(movimentos()),
                    corpo,
                    escala: Vec3::ONE,
                    esconder: Vec::new(),
                    pecas: Vec::new(),
                    presos,
                    clipes: None,
                },
            );
            let (linha, coluna) = (
                (i.saturating_sub(1)) / colunas,
                (i.saturating_sub(1)) % colunas,
            );
            let p = if i == 0 {
                pes
            } else {
                pes + frente * (0.9 + linha as f32 * 0.9)
                    + lado * ((coluna as f32 - (colunas as f32 - 1.0) * 0.5) * 0.9)
            };
            lista.push(Ser {
                id,
                tipo: if i == 0 { Tipo::Eu } else { Tipo::Npc },
                pes: Vec3::new(p.x, chao(mundo, p.x, p.z, pes.y), p.z),
                giro: if i == 0 {
                    frente.x.atan2(frente.z)
                } else {
                    i as f32 * 1.7
                },
                gesto: Gesto::Parado,
                tempo_gesto: 0.4 * i as f32,
                ritmo: 1.0,
                escondido: false,
            });
        }
        Ok(Self {
            criaturas: c,
            lista,
        })
    }

    pub fn luz(&mut self, m: &Mundo) {
        let l = m.luz();
        self.criaturas.definir_luz(criaturas::Luz {
            ambiente: l.ambiente,
            ceu: l.ceu,
            solo: l.solo,
            sol: l.sol,
            direcao_do_sol: l.direcao_do_sol,
            cor_da_nevoa: l.cor_da_nevoa,
            nevoa: l.nevoa,
            atmosfera: l.atmosfera.map(|a| criaturas::NevoaAtmosferica {
                densidade: a.densidade,
                queda: a.queda,
                base: a.base,
                direcao_do_sol: a.direcao_do_sol,
                forca_do_sol: a.forca_do_sol,
                cor_do_sol: a.cor_do_sol,
                opacidade_maxima: a.opacidade_maxima,
                borda: a.borda,
                limpo: a.limpo,
            }),
            exposicao: l.exposicao,
            nevoa_em_srgb: l.nevoa_em_srgb,
        });
    }

    pub fn pes(&self) -> Vec3 {
        self.lista[0].pes
    }

    /// O próprio de volta a `pes`.
    pub fn voltar(&mut self, pes: Vec3) {
        self.lista[0].pes = pes;
    }

    /// Onde o meio do corpo de cada um dos três primeiros tipos cai na tela.
    pub fn na_tela(&self, camera: &placa::Camera, largura: u32, altura: u32) -> Vec<(i32, i32)> {
        [0, 2, 4]
            .iter()
            .filter_map(|&i| self.lista.get(i))
            .map(|s| {
                let p = camera.vista_projecao.project_point3(s.pes + Vec3::Y * 0.22);
                (
                    ((p.x * 0.5 + 0.5) * largura as f32) as i32,
                    ((0.5 - p.y * 0.5) * altura as f32) as i32,
                )
            })
            .collect()
    }

    /// Como o jogo faz antes de `atualizar`.
    pub fn deitar_manchas(&mut self, mundo: &Mundo, dt: f32) {
        self.criaturas
            .deitar_manchas(dt, |p| Some(chao(mundo, p.x, p.z, p.y)));
    }

    pub fn atualizar(&mut self, camera: &placa::Camera, dt: f32) {
        self.criaturas.atualizar(&self.lista, camera, dt);
    }

    /// O próprio corre `dt` segundos na direção do giro, seguindo o chão.
    pub fn correr(&mut self, mundo: &Mundo, dt: f32) -> Vec3 {
        let eu = &mut self.lista[0];
        eu.gesto = Gesto::Correndo;
        eu.tempo_gesto += dt;
        eu.pes += Vec3::new(eu.giro.sin(), 0.0, eu.giro.cos()) * 5.0 * dt;
        eu.pes.y = chao(mundo, eu.pes.x, eu.pes.z, eu.pes.y);
        eu.pes
    }
}
