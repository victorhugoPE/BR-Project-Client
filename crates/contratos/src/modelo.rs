//! Modelo 3D já lido: `arquivos` entrega, `mundo` e `criaturas` mandam para a placa. Medidas da cena.
use glam::{Mat4, Quat, Vec3};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Alfa {
    Opaco,
    /// Descarta o ponto com alfa abaixo do corte.
    Recortado(f32),
    Mistura,
    Soma,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Material {
    pub nome: String,
    /// Nome da textura para pedir a `arquivos`; `None` é cor lisa.
    pub textura: Option<String>,
    pub alfa: Alfa,
    pub dois_lados: bool,
    pub cor: [f32; 4],
    /// Campos próprios do cliente anterior que vêm em `extras`.
    pub extras: serde_json::Value,
}

/// Listas vazias querem dizer "não tem"; as outras têm um item por vértice.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Primitiva {
    pub posicoes: Vec<[f32; 3]>,
    pub normais: Vec<[f32; 3]>,
    pub uvs: Vec<[f32; 2]>,
    /// Segundo par, usado pelo mapa de luz.
    pub uvs_luz: Vec<[f32; 2]>,
    pub cores: Vec<[u8; 4]>,
    pub ossos: Vec<[u16; 4]>,
    pub pesos: Vec<[f32; 4]>,
    pub indices: Vec<u32>,
    pub material: Option<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct No {
    pub nome: String,
    pub pai: Option<usize>,
    pub posicao: Vec3,
    pub giro: Quat,
    pub escala: Vec3,
    pub primitivas: Vec<usize>,
    pub pele: Option<usize>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Pele {
    pub juntas: Vec<usize>,
    pub inversas: Vec<Mat4>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Valores {
    Posicao(Vec<Vec3>),
    Giro(Vec<Quat>),
    Escala(Vec<Vec3>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Canal {
    pub no: usize,
    pub tempos: Vec<f32>,
    pub valores: Valores,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Animacao {
    pub nome: String,
    pub duracao: f32,
    pub canais: Vec<Canal>,
}

/// Nós em ordem: o pai sempre vem antes do filho.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Modelo {
    pub materiais: Vec<Material>,
    pub primitivas: Vec<Primitiva>,
    pub nos: Vec<No>,
    pub peles: Vec<Pele>,
    pub animacoes: Vec<Animacao>,
}
