//! O que carregar para um item no chão, uma porta ou o barco.
use crate::coisas::{ChaveDeObjeto, ObjetoPronto};
use arquivos::pacote::Solta;
use arquivos::{Arquivos, Cancelamento, Erro, Prioridade, Transporte};
use contratos::modelo::Modelo;
use std::collections::HashMap;
use std::sync::Arc;

const BARCO: [&str; 2] = [
    "/characters/vehicles/ship_l01_base.gltf",
    "/characters/vehicles/ship_l01_mast.gltf",
];
const CONVES: &str = "/characters/vehicles/ship_l01_deck.json";

#[derive(serde::Deserialize)]
struct Item {
    #[serde(default)]
    name: String,
}

#[derive(serde::Deserialize)]
struct Conves {
    tris: Vec<f64>,
}

pub(super) async fn carregar<T: Transporte + 'static>(
    arquivos: &Arquivos<T>,
    chave: &ChaveDeObjeto,
) -> Result<ObjetoPronto, Erro> {
    let c = Cancelamento::novo();
    let p = Prioridade::P1;
    let mut o = ObjetoPronto::default();
    match chave {
        ChaveDeObjeto::Item(id) => {
            let nomes = arquivos
                .pacote
                .catalogo::<HashMap<String, Item>>("/gamedata/itemmeta.json", &c)
                .await?;
            o.nome = nomes
                .get(&id.to_string())
                .map_or_else(|| format!("item {id}"), |i| i.name.clone());
            if let Some(l) = arquivos.carregar_drop(*id, p, &c).await? {
                o.modelos.extend(l.modelo);
                o.texturas = l.texturas;
                o.repouso_uu = l.repouso;
                (o.animacao, o.tipo) = (l.registro.animacao, l.registro.tipo);
            }
            return Ok(o);
        }
        ChaveDeObjeto::Porta(malha) => {
            let portas = arquivos.carregar_portas(&c).await?;
            let rel = portas
                .malhas
                .get(malha)
                .ok_or_else(|| Erro::NaoEncontrado(format!("malha {malha}")))?;
            o.modelos.push(
                arquivos
                    .modelo(&format!("/characters/{rel}"), p, &c)
                    .await?,
            );
        }
        ChaveDeObjeto::Barco => {
            for url in BARCO {
                o.modelos.push(arquivos.modelo(url, p, &c).await?);
            }
            let bytes = arquivos.pacote.arquivo(CONVES, p, &c).await?;
            match serde_json::from_slice::<Conves>(&bytes) {
                Ok(d) => o.conves = d.tris,
                Err(e) => log::warn!("{CONVES}: {e}"),
            }
        }
    }
    let (texturas, faltando) = arquivos.pacote.texturas(nomes(&o.modelos), p, &c).await?;
    if !faltando.is_empty() {
        log::warn!("{chave:?}: sem {faltando:?}");
    }
    o.texturas = texturas;
    Ok(o)
}

fn nomes(modelos: &[Arc<Modelo>]) -> Vec<String> {
    let mut v: Vec<String> = modelos
        .iter()
        .flat_map(|m| m.materiais.iter().filter_map(|m| m.textura.clone()))
        .collect();
    v.sort_unstable();
    v.dedup();
    v
}

/// Ordem das vagas e o atlas dos ícones de relação.
pub(super) async fn icones<T: Transporte + 'static>(
    arquivos: &Arquivos<T>,
) -> Result<(Vec<String>, Arc<arquivos::Textura>), Erro> {
    const FICHA: &str = "/ui/native/l2ui_ch3/pledge.json";
    #[derive(serde::Deserialize)]
    struct Ficha {
        image: String,
        order: Vec<String>,
    }
    let c = Cancelamento::novo();
    let bytes = arquivos.pacote.arquivo(FICHA, Prioridade::P2, &c).await?;
    let f: Ficha =
        serde_json::from_slice(&bytes).map_err(|e| Erro::formato(FICHA, e.to_string()))?;
    let solta = Solta {
        ktx2: Some(&f.image),
        png: None,
        irmao: true,
        srgb: true,
    };
    let textura = arquivos
        .pacote
        .textura_solta(&f.image, solta, Prioridade::P2, &c)
        .await?;
    Ok((f.order, textura))
}

/// Na ordem que [`super::Assunto::Extras`] espera.
pub(super) async fn extras<T: Transporte + 'static>(
    arquivos: &Arquivos<T>,
) -> Result<Vec<arquivos::Bytes>, Erro> {
    const PARTES: [&str; 6] = [
        "/gamedata/npceffects.json",
        "/gamedata/npcgrp.json",
        "/gamedata/vertmesh.json",
        "/gamedata/vertmesh.bin",
        "/characters/weapons/models/wooden_arrow_m00_et.gltf",
        "/characters/weapons/models/wooden_arrow_m00_et.bin",
    ];
    let c = Cancelamento::novo();
    let mut saida = Vec::with_capacity(PARTES.len());
    for url in PARTES {
        saida.push(arquivos.pacote.arquivo(url, Prioridade::P2, &c).await?);
    }
    // Opcional e por último: sem ela, os efeitos de antes.
    let classes = arquivos
        .pacote
        .arquivo(crate::npcs::URL_DAS_CLASSES, Prioridade::P2, &c)
        .await;
    saida.push(classes.unwrap_or_else(|e| {
        log::warn!("classes dos NPCs: {e}");
        arquivos::Bytes::new()
    }));
    Ok(saida)
}
