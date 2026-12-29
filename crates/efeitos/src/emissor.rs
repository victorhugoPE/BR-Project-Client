//! O registro de um emissor UE2, no formato compacto do `skillvfx.json` do cliente anterior
//! (`tools/dat/build_skillvfx.py`, lido por `skillvfx-emitters.js`).
use serde::Deserialize;

pub type Faixas = [[f32; 2]; 3];

/// Como o material mistura (`EParticleDrawStyle`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Estilo {
    Opaco,
    Alfa,
    Modulado,
    Translucido,
    AlfaModulado,
    Escurece,
    Clareia,
}

impl Estilo {
    /// Sem `DrawStyle` é Translucent, o padrão da classe no `Engine.u`.
    #[must_use]
    pub fn de(n: Option<u8>) -> Self {
        match n {
            Some(0) => Self::Opaco,
            Some(1) => Self::Alfa,
            Some(2) => Self::Modulado,
            Some(4) => Self::AlfaModulado,
            Some(5) => Self::Escurece,
            Some(6) => Self::Clareia,
            _ => Self::Translucido,
        }
    }

    /// Os que aplicam fade e opacidade no alfa; os outros, na cor.
    #[must_use]
    pub fn no_alfa(self) -> bool {
        matches!(self, Self::Alfa | Self::Modulado | Self::AlfaModulado)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Revolucao {
    pub c: Option<Faixas>,
    pub r: Option<Faixas>,
    pub s: Option<Vec<[f32; 4]>>,
    pub sr: Option<f32>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct Ponta {
    pub o: Option<Faixas>,
    #[serde(default)]
    pub w: f32,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct Escala {
    pub f: [f32; 3],
    pub l: f32,
}

/// Bloco `beam` de um BeamEmitter.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Raio {
    #[serde(default)]
    pub by: u8,
    pub lf: Option<usize>,
    pub hf: Option<usize>,
    pub eps: Option<Vec<Ponta>>,
    pub dist: Option<[f32; 2]>,
    pub lfn: Option<Faixas>,
    pub hfn: Option<Faixas>,
    pub lfs: Option<Vec<Escala>>,
    pub hfs: Option<Vec<Escala>>,
    #[serde(default)]
    pub lfr: f32,
    #[serde(default)]
    pub hfr: f32,
    pub ne: Option<u8>,
}

/// Chaves curtas como no arquivo; o significado de cada uma está em `packEffectEmitter`.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Emissor {
    /// 0 sprite, 1 malha, 2 malha animada por vértice, 3 raio.
    pub k: Option<u8>,
    pub t: Option<usize>,
    pub g: Option<usize>,
    pub vm: Option<String>,
    pub ar: Option<f32>,
    pub ts: Option<u8>,
    pub mb: Option<u8>,
    pub pc: Option<u8>,
    pub bm: Option<Raio>,
    pub n: Option<u32>,
    pub l: Option<[f32; 2]>,
    pub pps: Option<f32>,
    pub au: Option<u8>,
    pub rs: Option<u8>,
    pub dl: Option<[f32; 2]>,
    pub it: Option<[f32; 2]>,
    pub wu: Option<[f32; 2]>,
    pub fl: Option<u8>,
    pub ff: Option<u8>,
    pub fm: Option<u8>,
    pub z: Option<[f32; 2]>,
    pub zy: Option<[f32; 2]>,
    pub zz: Option<[f32; 2]>,
    pub zg: Option<u8>,
    pub zs: Option<Vec<[f32; 2]>>,
    pub zr: Option<f32>,
    pub d: Option<u8>,
    pub o: Option<f32>,
    pub r: Option<Vec<(f32, u32, f32)>>,
    pub rr: Option<f32>,
    pub mr: Option<Faixas>,
    pub m: Option<[f32; 3]>,
    pub fi: Option<f32>,
    pub fo: Option<f32>,
    pub fic: Option<[f32; 4]>,
    pub foc: Option<[f32; 4]>,
    pub u: Option<[f32; 2]>,
    pub ru: Option<u8>,
    pub s0: Option<f32>,
    pub s1: Option<f32>,
    pub bs: Option<u8>,
    pub ss: Option<Vec<f32>>,
    pub sp: Option<u8>,
    pub q0: Option<Faixas>,
    pub qs: Option<Faixas>,
    pub qw: Option<[f32; 3]>,
    pub v: Option<Faixas>,
    pub vl: Option<Faixas>,
    pub a: Option<[f32; 3]>,
    pub sh: Option<u8>,
    pub sr: Option<[f32; 2]>,
    pub sl: Option<Faixas>,
    pub so: Option<[f32; 3]>,
    pub pl: Option<Faixas>,
    pub ud: Option<u8>,
    pub vd: Option<u8>,
    pub rf: Option<u8>,
    pub cs: Option<u8>,
    pub pn: Option<[f32; 3]>,
    pub vs: Option<Vec<[f32; 4]>>,
    pub vr: Option<f32>,
    pub rv: Option<Revolucao>,

    /// `Pacote/nome` da textura (sprite e raio); preenchido ao carregar.
    #[serde(skip)]
    pub textura: Option<String>,
    /// Nome no `skillmesh.json` (malha); preenchido ao carregar.
    #[serde(skip)]
    pub malha: Option<String>,
}

impl Emissor {
    #[must_use]
    pub fn estilo(&self) -> Estilo {
        Estilo::de(self.d)
    }

    #[must_use]
    pub fn vida(&self) -> [f32; 2] {
        self.l.unwrap_or([4.0, 4.0])
    }

    #[must_use]
    pub fn maximo(&self) -> u32 {
        self.n.filter(|&n| n > 0).unwrap_or(10)
    }
}
