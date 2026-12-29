//! O que o desenho das criaturas recebe. Modelos em metros, Y para cima.
use crate::mapa::tipos::Texturas;
use contratos::modelo::Modelo;
use glam::{Quat, Vec3};
use std::collections::HashMap;
use std::sync::Arc;

/// Nome da animação (`Animacao::nome`) para cada movimento, pelas regras do cliente anterior.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Movimentos {
    pub parado: Option<String>,
    pub andar: Option<String>,
    pub correr: Option<String>,
    pub atacar: Option<String>,
    pub conjurar: Option<String>,
    pub disparar: Option<String>,
    pub especial: Option<String>,
    pub apanhar: Option<String>,
    pub morrer: Option<String>,
    /// Parado em combate; pode estar só em `clipes_do_npc`.
    pub guarda: Option<String>,
    /// Gestos 1, 2 e 3, idem.
    pub gestos: [Option<String>; 3],
    /// Magia → animação do corpo (`mobskillanimgrp.dat`), idem.
    pub magias: HashMap<u32, String>,
}

/// NPC ou monstro.
#[derive(Debug, Clone)]
pub struct Criatura {
    /// Id da malha ("gremlin_m00").
    pub id_modelo: String,
    pub modelo: Arc<Modelo>,
    /// Escala por eixo (x, y, z); os pés vão no menor Y do modelo, centrado em x e z.
    pub escala: Vec3,
    pub movimentos: Movimentos,
    /// Nome de sequência do jogo (minúsculo, "spatk01") → animação.
    pub sequencias: HashMap<String, String>,
    pub texturas: Texturas,
    /// Texturas que não vieram (desenhar cor lisa e registrar).
    pub faltando: Vec<String>,
}

/// O que a última mensagem do servidor diz sobre um jogador.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Aparencia {
    /// 0 humano, 1 elfo, 2 elfo negro, 3 orc, 4 anão.
    pub raca: i32,
    pub classe: i32,
    /// 0 homem, 1 mulher.
    pub sexo: u8,
    pub rosto: Option<u8>,
    /// Ids dos itens vestidos; 0 é nada.
    pub peito: i32,
    pub pernas: i32,
    pub luvas: i32,
    pub botas: i32,
    pub cabelo_todo: i32,
    pub cabelo: i32,
    pub enfeite_rosto: i32,
    pub mao_direita: i32,
    pub mao_esquerda: i32,
    /// Outro jogador no celular: textura pela metade.
    pub multidao: bool,
}

/// Modelo rígido preso num osso do corpo (arma, escudo, enfeite de cabelo).
#[derive(Debug, Clone)]
pub struct Preso {
    /// Nome do nó do corpo ("Weapon_R_Bone").
    pub osso: String,
    pub posicao: Vec3,
    pub giro: Quat,
    pub modelo: Arc<Modelo>,
}

#[derive(Debug, Clone)]
pub struct Personagem {
    /// "human_fighter_m".
    pub id_modelo: String,
    /// Corpo com todas as animações; o rosto escolhido já está no material dele.
    pub corpo: Arc<Modelo>,
    pub escala: Vec3,
    /// Nós do corpo que não se desenham (cobertos por armadura ou chapéu).
    pub esconder: Vec<String>,
    /// Peças com pele: usam os ossos do corpo (mesma ordem de juntas da pele 0 do corpo).
    pub pecas: Vec<Arc<Modelo>>,
    pub presos: Vec<Preso>,
    /// Postura da arma ("hand", "1hs", "bow"...); o sufixo das animações (`atk01_1hs`).
    pub postura: String,
    /// `SocialAction` → animação.
    pub sociais: HashMap<u32, String>,
    pub texturas: Texturas,
    pub faltando: Vec<String>,
}
