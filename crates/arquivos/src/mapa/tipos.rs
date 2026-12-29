//! O que o desenho do mundo recebe. Medidas da cena (metros, Y para cima), salvo onde diz L2.
use crate::leitores::bspfloor::PisoBsp;
use crate::leitores::cena::{Cena, Instancia};
use crate::leitores::decos::{CamadaDeco, Terreno as TerrenoDeco};
use crate::leitores::geodados::Geodados;
use crate::leitores::luzes::{Lampada, LuzDoMapa};
use crate::leitores::terreno::Terreno;
use crate::textura::Textura;
use bytes::Bytes;
use contratos::modelo::Modelo;
use std::collections::HashMap;
use std::sync::Arc;

/// Nome (o mesmo de `Material::textura`) → textura pronta para a placa.
pub type Texturas = HashMap<String, Arc<Textura>>;

/// Primeira parte: o que se sabe só com o `scene.json`.
#[derive(Debug, Clone)]
pub struct InfoMapa {
    /// Nome do mapa ("21_19").
    pub tile: String,
    /// O `scene.json` lido (origem L2, grade, água, objetos).
    pub cena: Arc<Cena>,
    /// Sol, ambiente e neblina (`light.json`).
    pub luz: Option<LuzDoMapa>,
}

/// Uma camada do chão, na ordem de mistura (a 0 é a base opaca).
#[derive(Debug, Clone)]
pub struct CamadaChao {
    /// Nome original ("T_oren.OG_53").
    pub nome: String,
    /// Chave em `Chao::texturas` da textura que se repete.
    pub difusa: String,
    /// Chave do peso (R8, 1 por quadrado; linha 0 = borda de Y mínimo). `None` só na base.
    pub mistura: Option<String>,
    /// Uma repetição da difusa cobre `128 * escala` unidades L2.
    pub uescala: f32,
    pub vescala: f32,
}

#[derive(Debug, Clone)]
pub struct Chao {
    /// Alturas, bordas e diagonais (ver `Terreno`).
    pub terreno: Terreno,
    pub camadas: Vec<CamadaChao>,
    pub texturas: Texturas,
}

/// Uma folha do atlas de luz gravada, numa das 8 horas (variante = hora / 3).
#[derive(Debug, Clone)]
pub struct LuzGravada {
    /// `extras.lightmapSheet` do material.
    pub folha: u32,
    pub variante: u8,
    /// sRGB, sem inverter; usar com `Primitiva::uvs_luz`, preso nas bordas.
    pub textura: Arc<Textura>,
}

/// Prédios (BSP). Já em coordenadas do mundo.
#[derive(Debug, Clone)]
pub struct Predios {
    pub modelo: Arc<Modelo>,
    pub luzes: Vec<LuzGravada>,
    /// Raster dos pisos desenhados, para as regras andarem sobre eles.
    pub piso: Option<PisoBsp>,
    pub texturas: Texturas,
}

/// Um modelo e todas as suas colocações (desenhar por instâncias).
#[derive(Debug, Clone)]
pub struct Lote {
    /// Caminho do glTF relativo ao mapa ("props/x.gltf").
    pub nome: String,
    pub modelo: Arc<Modelo>,
    pub instancias: Vec<Instancia>,
}

#[derive(Debug, Clone)]
pub struct Objetos {
    pub lotes: Vec<Lote>,
    pub texturas: Texturas,
}

#[derive(Debug, Clone)]
pub struct CamadaGrama {
    /// Densidade, alcance, escala e semente (`decolayers.json`).
    pub ficha: CamadaDeco,
    pub modelo: Arc<Modelo>,
}

#[derive(Debug, Clone)]
pub struct Grama {
    /// Lado do plano de densidade (256).
    pub grade: usize,
    /// Posição e escala L2 do terreno a que a densidade se refere.
    pub terreno: TerrenoDeco,
    /// Todos os planos R8, cada camada a partir de `ficha.density_offset`.
    pub densidade: Bytes,
    pub camadas: Vec<CamadaGrama>,
    pub texturas: Texturas,
}

/// Retângulo de água, plano e horizontal.
#[derive(Debug, Clone, PartialEq)]
pub struct Lamina {
    /// Altura Y na cena.
    pub altura: f32,
    /// Cantos em [x, z] da cena.
    pub min: [f32; 2],
    pub max: [f32; 2],
    /// Quantas vezes a textura se repete em x e z (uma a cada 128 unidades L2).
    pub repeticoes: [f32; 2],
    /// Chave em `Agua::texturas`.
    pub textura: String,
}

#[derive(Debug, Clone)]
pub struct Agua {
    pub laminas: Vec<Lamina>,
    pub texturas: Texturas,
}

/// As partes chegam na ordem em que o jogador precisa delas.
#[derive(Debug, Clone)]
pub enum ParteMapa {
    Info(Box<InfoMapa>),
    Chao(Box<Chao>),
    /// `None` se o mapa não tem (anda pelo heightmap).
    Geodados(Arc<Geodados>),
    Predios(Box<Predios>),
    /// Primeiro os do alcance de entrada (`perto`), depois o resto.
    Objetos {
        perto: bool,
        objetos: Objetos,
    },
    Grama(Box<Grama>),
    Agua(Agua),
    /// Lampiões que acendem de 19h a 8h (posição L2).
    Lampadas(Vec<Lampada>),
}

/// Vizinho visto de longe: só o chão, com uma textura já misturada.
#[derive(Debug, Clone)]
pub struct Anel {
    pub tile: String,
    pub terreno: Terreno,
    /// Chão pronto do mapa inteiro (1024 px).
    pub chao: Option<Arc<Textura>>,
}
