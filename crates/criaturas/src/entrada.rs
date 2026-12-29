//! O que o jogo entrega para desenhar os seres. Espelha `arquivos::seres` (`Personagem`,
//! `Criatura`) para `app` só copiar os campos; este pacote não depende dele.
use crate::tabelas::ancora::AjusteDoNome;
use contratos::modelo::Modelo;
use glam::{Quat, Vec3};
use std::collections::HashMap;
use std::sync::Arc;

/// Nomes das animações de um NPC (`Criatura::movimentos`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Movimentos {
    pub parado: Option<String>,
    pub andar: Option<String>,
    pub correr: Option<String>,
    pub atacar: Option<String>,
    pub morrer: Option<String>,
    /// Parado em combate, quando difere da espera.
    pub guarda: Option<String>,
    /// Gestos 1, 2 e 3.
    pub gestos: [Option<String>; 3],
    /// Magia → animação do corpo (`mobskillanimgrp.dat`).
    pub magias: HashMap<u32, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Especie {
    Jogador {
        /// `human_fighter_m`.
        id_modelo: String,
        /// `hand`, `1hs`, `bow`...
        postura: String,
        /// `SocialAction` → animação (`Personagem::sociais`).
        sociais: HashMap<u32, String>,
    },
    Npc(Movimentos),
}

/// Modelo rígido preso num osso do corpo.
#[derive(Debug, Clone)]
pub struct Preso {
    pub osso: String,
    pub posicao: Vec3,
    pub giro: Quat,
    pub modelo: Arc<Modelo>,
}

/// A aparência completa de um ser.
#[derive(Debug, Clone)]
pub struct Aparencia {
    pub especie: Especie,
    /// Corpo com esqueleto e animações. `Arc` igual quer dizer modelo igual.
    pub corpo: Arc<Modelo>,
    pub escala: Vec3,
    /// Nós do corpo que não se desenham.
    pub esconder: Vec<String>,
    /// Peças com pele, vestidas nos ossos do corpo.
    pub pecas: Vec<Arc<Modelo>>,
    pub presos: Vec<Preso>,
    /// Animações que o corpo não traz (`arquivos::clipes_do_npc`).
    pub clipes: Option<Arc<Modelo>>,
}

/// O que aparece sobre a cabeça e o tamanho de colisão.
#[derive(Debug, Clone, Default)]
pub struct Rotulo {
    pub nome: String,
    pub titulo: String,
    /// `None` usa a cor do nome do cliente (`#dcdcdc`).
    pub cor_do_nome: Option<[u8; 3]>,
    pub cor_do_titulo: Option<[u8; 3]>,
    /// Unidades L2, como o servidor manda.
    pub altura_de_colisao: Option<f32>,
    pub raio_de_colisao: Option<f32>,
    pub ajuste: AjusteDoNome,
    /// `walkSpeed / runSpeed` de um NPC, para quem só tem clipe de correr.
    pub andar_sobre_correr: Option<f32>,
    /// Camadas do ícone de cerco ou guerra (`regras::Jogo::icones_de_relacao`).
    pub icones: Vec<&'static str>,
    /// Nomes das texturas registradas com os brasões (`brasoes::decodificar`).
    pub brasao: Option<String>,
    pub brasao_da_alianca: Option<String>,
}

/// Cor de nome do cliente (`original client`).
pub const COR_DO_NOME: [u8; 3] = [0xdc, 0xdc, 0xdc];

/// sRGB de 8 bits para linear (o alvo é sRGB).
#[must_use]
pub fn linear_de(cor: [u8; 3]) -> [f32; 4] {
    let c = |v: u8| {
        let v = f32::from(v) / 255.0;
        if v <= 0.040_45 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    [c(cor[0]), c(cor[1]), c(cor[2]), 1.0]
}

/// A linha de título de um NPC: `Lv N` (texto nosso) só em quem pode ser atacado, o `*` de
/// agressivo do servidor e o título dele; sem título do servidor, o das tabelas.
#[must_use]
pub fn titulo_do_npc(
    nivel: Option<u8>,
    atacavel: bool,
    da_tabela: Option<&str>,
    do_servidor: &str,
) -> String {
    let (agressivo, proprio) = match do_servidor.strip_prefix('*') {
        Some(resto) => (Some("*"), resto.trim_start()),
        None => (None, do_servidor),
    };
    let titulo = Some(proprio)
        .filter(|t| !t.is_empty())
        .or(da_tabela)
        .unwrap_or_default();
    let nivel = nivel.filter(|_| atacavel && !titulo.starts_with("Lv "));
    let nivel = nivel.map(|n| format!("Lv {n}"));
    let mut linha = String::new();
    for parte in [nivel.as_deref(), agressivo, Some(titulo)]
        .into_iter()
        .flatten()
        .filter(|p| !p.is_empty())
    {
        if !linha.is_empty() {
            linha.push(' ');
        }
        linha.push_str(parte);
    }
    linha
}

/// Imagem pronta para a placa (`arquivos::Textura`).
#[derive(Debug, Clone)]
pub struct Imagem {
    pub formato: FormatoDeImagem,
    pub srgb: bool,
    pub largura: u32,
    pub altura: u32,
    /// Do maior para o menor. RGBA8 com um nível só ganha os menores aqui.
    pub niveis: Vec<Vec<u8>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FormatoDeImagem {
    Astc4x4,
    Bc7,
    Rgba8,
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn titulo_com_nivel() {
        let t = |atacavel, tabela, servidor| titulo_do_npc(Some(3), atacavel, tabela, servidor);
        assert_eq!(t(true, None, ""), "Lv 3");
        assert_eq!(t(true, Some("Raid Boss"), ""), "Lv 3 Raid Boss");
        assert_eq!(t(true, Some("Lv 5 X"), ""), "Lv 5 X");
        assert_eq!(t(false, Some("Trader"), ""), "Trader");
        assert_eq!(t(true, Some("Raid Boss"), "*"), "Lv 3 * Raid Boss");
        assert_eq!(t(true, Some("Raid Boss"), "Champion"), "Lv 3 Champion");
        assert_eq!(t(true, None, "* Champion"), "Lv 3 * Champion");
    }
}
