//! O que o mundo recebe. Os campos espelham o que `arquivos` entrega (mesmos nomes onde dá),
//! para a ligação entre os dois ser só uma cópia de campos.
use bytes::Bytes;
use contratos::modelo::Modelo;
use glam::{Quat, Vec3};
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Formato {
    Astc4x4,
    Bc7,
    Rgba8,
    R8,
}

/// Textura na memória do processador: um bloco por nível, do maior para o menor.
/// PNG traz só o primeiro; o mundo gera os outros.
#[derive(Debug, Clone)]
pub struct Imagem {
    pub formato: Formato,
    pub srgb: bool,
    pub largura: u32,
    pub altura: u32,
    pub niveis: Vec<Bytes>,
}

/// Nome da textura (o de `Material::textura`) para os pixels.
pub type Texturas = HashMap<String, Arc<Imagem>>;

#[derive(Debug, Clone, Default)]
pub struct Bordas {
    pub leste: Option<Vec<f32>>,
    pub sul: Option<Vec<f32>>,
    pub sudeste: Option<f32>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Transformacao {
    pub origem_z: f32,
    pub escala_z: f32,
}

/// Grade de alturas de um mapa, em medidas do L2.
#[derive(Debug, Clone)]
pub struct Terreno {
    pub lado: usize,
    pub origem: [f32; 3],
    pub espacamento: f32,
    pub escala_altura: f32,
    /// `lado * lado` amostras, linha = Y, u16 little-endian.
    pub alturas: Bytes,
    pub bordas: Bordas,
    pub visivel: Option<Vec<u32>>,
    pub diagonal_bc: Option<Vec<u32>>,
    pub transformacao: Option<Transformacao>,
}

#[derive(Debug, Clone)]
pub struct Camada {
    pub difusa: String,
    /// Mistura em tons de cinza (R8 ou Rgba8); a primeira camada não tem.
    pub mistura: Option<String>,
    pub uescala: f32,
    pub vescala: f32,
}

#[derive(Debug, Clone)]
pub struct Chao {
    pub terreno: Terreno,
    pub camadas: Vec<Camada>,
    pub texturas: Texturas,
    /// `ring-ground.ktx2`: o chão já misturado, usado longe.
    pub assado: Option<Arc<Imagem>>,
}

/// Vizinho visto de longe: só o chão já misturado.
#[derive(Debug, Clone)]
pub struct Anel {
    pub terreno: Terreno,
    pub assado: Arc<Imagem>,
}

/// Uma colocação de objeto, em metros, Y para cima.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Instancia {
    pub posicao: Vec3,
    pub giro: Quat,
    pub escala: Vec3,
}

#[derive(Debug, Clone)]
pub struct Lote {
    pub modelo: Arc<Modelo>,
    pub instancias: Vec<Instancia>,
}

#[derive(Debug, Clone)]
pub struct Objetos {
    pub lotes: Vec<Lote>,
    pub texturas: Texturas,
}

/// Uma folha de luz gravada: `lightmap/g{folha}p{variante}`.
#[derive(Debug, Clone)]
pub struct LuzGravada {
    pub folha: u32,
    pub variante: u8,
    pub imagem: Arc<Imagem>,
}

/// Prédios (BSP). O modelo vem em unidades L2 com Z para cima, como o `bsp.gltf`.
#[derive(Debug, Clone)]
pub struct Predios {
    pub modelo: Arc<Modelo>,
    pub luzes: Vec<LuzGravada>,
    pub texturas: Texturas,
}

/// O `light.json` do mapa em que o jogador está. O que falta vale o padrão do cliente anterior.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct LuzDoMapa {
    /// `ambient.vector`, linear: troca a cor da luz ambiente, dentro e fora de masmorra.
    pub ambiente: Option<[f32; 3]>,
    /// `fog.color`, sRGB.
    pub neblina_cor: Option<[u8; 3]>,
    /// `fog.enabled`: liga o alcance abaixo (só a masmorra o usa).
    pub neblina_ligada: bool,
    /// `fog.start` e `fog.end`, unidades L2.
    pub neblina_inicio: Option<f32>,
    pub neblina_fim: Option<f32>,
}

/// Retângulo de água, plano (os mesmos campos de `arquivos::mapa::tipos::Lamina`).
#[derive(Debug, Clone)]
pub struct Agua {
    /// Altura Y na cena.
    pub altura: f32,
    /// Cantos em [x, z] da cena.
    pub min: [f32; 2],
    pub max: [f32; 2],
    /// Repetições da textura em x e z.
    pub repeticoes: [f32; 2],
    pub textura: String,
}

#[derive(Debug, Clone)]
pub struct CamadaGrama {
    pub indice: usize,
    pub modelo: Arc<Modelo>,
    pub deslocamento: usize,
    pub multiplicador: [f32; 2],
    pub max_por_quadrado: u32,
    pub escala: [[f32; 2]; 3],
    /// Unidades L2.
    pub some: [f32; 2],
    pub semente: i64,
    pub giro_sorteado: bool,
    pub em_chao_invisivel: bool,
}

/// Grama e enfeites. O chão do mesmo mapa precisa ter sido adicionado antes.
#[derive(Debug, Clone)]
pub struct Grama {
    pub lado: usize,
    /// Plano de densidade (`decolayers.bin`).
    pub densidade: Bytes,
    pub posicao: [f32; 3],
    pub escala: [f32; 3],
    pub camadas: Vec<CamadaGrama>,
    pub texturas: Texturas,
}

/// Lampião de `timedlights.json`.
#[derive(Debug, Clone)]
pub struct Lampada {
    /// L2, Z para cima.
    pub posicao: [f32; 3],
    pub matiz: f32,
    pub saturacao: f32,
    pub brilho: f32,
    /// Alcance em unidades L2.
    pub raio: f32,
    pub acende: f32,
    pub apaga: f32,
}

/// Ruído das nuvens e a lua do céu (`sky/dynamic/*.png`), RGBA8.
#[derive(Debug, Clone)]
pub struct Ceu {
    pub ruido: Arc<Imagem>,
    pub lua: Arc<Imagem>,
}
