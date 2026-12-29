//! O que as regras entregam ao desenho a cada quadro. Medidas da cena (metros, Y para cima).
use glam::Vec3;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Camera {
    pub olho: Vec3,
    pub alvo: Vec3,
    /// Ângulo vertical, em radianos.
    pub abertura: f32,
}

/// Movimento que o corpo mostra; o pacote `criaturas` escolhe a animação certa para a raça e a arma.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Gesto {
    Parado,
    ParadoEmCombate,
    Andando,
    Correndo,
    Atacando,
    Conjurando,
    Sentado,
    Morto,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tipo {
    Eu,
    Jogador,
    Npc,
}

/// Um ser pronto para desenhar. A aparência (raça, armadura, modelo) vem da última mensagem do servidor, guardada em `regras`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ser {
    pub id: i32,
    pub tipo: Tipo,
    pub pes: Vec3,
    pub giro: f32,
    pub gesto: Gesto,
    /// Segundos desde o começo do gesto.
    pub tempo_gesto: f32,
    /// Ritmo da animação: 1 é o normal.
    pub ritmo: f32,
    /// Quem está escondido por parede não é desenhado, nem o nome.
    pub escondido: bool,
}

/// Máscara `AbnormalEffect` (cliente anterior `abnormalvfx.js`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Anormal(pub u32);

impl Anormal {
    pub const ATORDOADO: u32 = 0x40;
    pub const DORMINDO: u32 = 0x80;
    pub const SILENCIADO: u32 = 0x100;
    pub const ENRAIZADO: u32 = 0x200;
    pub const PARALISADO: u32 = 0x400;
    pub const PETRIFICADO: u32 = 0x800;
    pub const INVISIVEL: u32 = 0x10_0000;

    #[must_use]
    pub fn tem(self, bit: u32) -> bool {
        self.0 & bit != 0
    }

    /// Paralisado ou de pedra: o esqueleto trava.
    #[must_use]
    pub fn congelado(self) -> bool {
        self.tem(Self::PARALISADO | Self::PETRIFICADO)
    }
}

/// Pose que o `Gesto` do contrato ainda não diz.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub enum Pose {
    #[default]
    Normal,
    /// Pegando um item do chão; segundos desde o começo.
    Pegando(f32),
    /// Emote (`actionId` social) e segundos desde o começo.
    Social(i32, f32),
    /// Pescando; a bóia, na cena.
    Pescando(Vec3),
    FingindoMorte,
}

/// Tudo de um ser que o desenho precisa além de `Ser`.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Estado {
    /// (tipo, npcId) da montaria.
    pub montaria: Option<(i32, i32)>,
    pub anormal: Anormal,
    pub pose: Pose,
    pub nadando: bool,
    pub voando: bool,
    pub embarcado: bool,
    /// Arfagem e rolagem do corpo no declive, em radianos (ordem YXZ: guinada antes).
    pub inclinacao: (f32, f32),
    pub nome_escondido: bool,
}
