//! Jogador: corpo por raça, classe e sexo; rosto, armadura, enfeites e armas por cima.
use super::armadura::{self, Manifesto, Tabela, plano_de_cabelo, procurar, sufixo};
use super::tipos::{Aparencia, Personagem, Preso};
use crate::Arquivos;
use crate::agendador::Prioridade;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::mapa::tipos::Texturas;
use crate::transporte::Transporte;
use contratos::modelo::{Alfa, Modelo};
use futures_util::future::{join, join_all, join3, join4};
use glam::{Quat, Vec3};
use serde::Deserialize;
use serde_json::Value;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

const CORPOS: &str = "/characters/";
const ARMADURAS: &str = "/characters/armor/";
const ARMAS: &str = "/characters/weapons/";

#[derive(Deserialize)]
struct Corpos {
    models: Vec<Corpo>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Corpo {
    id: String,
    race: String,
    gender: String,
    class_name: String,
    gltf: String,
    #[serde(default)]
    social_actions: HashMap<String, String>,
}

/// `isMysticClass`, com as terceiras classes.
fn e_mistico(classe: i32) -> bool {
    [
        (10, 17),
        (25, 30),
        (38, 43),
        (49, 52),
        (94, 98),
        (103, 105),
        (110, 112),
        (115, 116),
    ]
    .iter()
    .any(|&(i, f)| (i..=f).contains(&classe))
}

/// `getModelIdForChar`.
#[must_use]
pub fn id_do_modelo(raca: i32, classe: i32, sexo: u8) -> Option<String> {
    let s = if sexo == 1 { "f" } else { "m" };
    let tipo = if e_mistico(classe) {
        "mystic"
    } else {
        "fighter"
    };
    Some(match raca {
        0 => format!("human_{tipo}_{s}"),
        1 => format!("elf_{s}"),
        2 => format!("darkelf_{s}"),
        3 => format!("orc_{tipo}_{s}"),
        4 => format!("dwarf_{s}"),
        _ => return None,
    })
}

/// `pickModelId`; a lista do servidor manda quando o id do cliente anterior não está nela.
fn escolher<'a>(corpos: &'a [Corpo], a: &Aparencia) -> Option<&'a Corpo> {
    let raca = usize::try_from(a.raca)
        .ok()
        .and_then(|r| ["Human", "Elf", "DarkElf", "Orc", "Dwarf"].get(r));
    let mistico = e_mistico(a.classe);
    if let Some(c) =
        id_do_modelo(a.raca, a.classe, a.sexo).and_then(|id| corpos.iter().find(|c| c.id == id))
    {
        return Some(c);
    }
    let sexo = if a.sexo == 1 { "female" } else { "male" };
    let querido = if mistico { "mystic" } else { "fighter" };
    let da_raca: Vec<&Corpo> = corpos
        .iter()
        .filter(|c| raca.is_some_and(|r| c.race == *r))
        .collect();
    let classe = |c: &&&Corpo| c.class_name.to_ascii_lowercase().contains(querido);
    da_raca
        .iter()
        .find(|c| classe(c) && c.gender == sexo)
        .or_else(|| da_raca.iter().find(|c| classe(c) && c.gender == "male"))
        .or_else(|| da_raca.iter().find(classe))
        .or_else(|| da_raca.iter().find(|c| c.gender == sexo))
        .or_else(|| da_raca.iter().find(|c| c.gender == "male"))
        .or_else(|| da_raca.first())
        .copied()
        .or_else(|| corpos.iter().find(|c| c.id == "human_fighter_m"))
        .or_else(|| corpos.first())
}

#[derive(Deserialize)]
struct MalhasDeArma {
    items: HashMap<String, LinhaDeArma>,
    meshes: Vec<String>,
}

#[derive(Deserialize)]
struct LinhaDeArma {
    /// Mão (ausente = 0, escudo).
    #[serde(default)]
    h: u32,
    m: usize,
}

#[derive(Deserialize)]
struct Armas {
    models: Vec<Arma>,
}

#[derive(Deserialize)]
struct Arma {
    id: String,
    gltf: String,
    handness: Option<u32>,
}

#[derive(Deserialize)]
struct Postura {
    stance: Option<String>,
}

#[derive(Deserialize)]
struct Posturas {
    no_weapon: Option<String>,
    #[serde(default)]
    by_handness: HashMap<String, Postura>,
}

#[derive(Deserialize, Default)]
struct Duplas {
    #[serde(default)]
    items: HashMap<String, String>,
}

impl MalhasDeArma {
    /// (nome da malha sem pacote, mão).
    fn de(&self, item: i32) -> Option<(String, u32)> {
        let l = self.items.get(&item.to_string())?;
        let malha = self.meshes.get(l.m)?;
        let nome = malha.split_once('.').map_or(malha.as_str(), |(_, n)| n);
        Some((nome.to_ascii_lowercase(), l.h))
    }
}

fn no_do_corpo(corpo: &Modelo, nome: &str) -> Option<String> {
    corpo
        .nos
        .iter()
        .find(|n| n.nome.eq_ignore_ascii_case(nome))
        .map(|n| n.nome.clone())
}

/// `armor.js`: toda peça vestida (armadura, enfeite e cabelo de reposição) ganha um
/// `MeshStandardMaterial` novo, branco; o `baseColorFactor` do glTF não vale.
fn vestir_materiais(modelo: &mut Modelo, textura: Option<&armadura::TexturaDeArmadura>) {
    for m in &mut modelo.materiais {
        m.textura = textura.map(|t| format!("{ARMADURAS}{}", t.png));
        m.cor = [1.0; 4];
    }
}

/// Peça ou enfeite a vestir: malha, textura e se é preso a um osso.
type Querida = (String, Option<String>, bool);

/// O que vestir, na ordem em que entra, e as partes do corpo que o chapéu já esconde.
fn planejar_roupa(
    tabela: &Tabela,
    manifesto: &Manifesto,
    a: &Aparencia,
    modelo: &str,
) -> (Vec<Querida>, HashSet<String>) {
    let mut querido: Vec<Querida> = Vec::new();
    for item in [a.peito, a.pernas, a.luvas, a.botas] {
        if let Some((_, por)) = tabela.para(item, modelo) {
            for (i, malha) in por.meshes.iter().enumerate() {
                let textura = por.textures.get(i).cloned().flatten();
                querido.push((malha.clone(), textura, false));
            }
        }
    }
    // `resolveAccessorySlots`: o "hairall" toma os dois lugares (17 e 18).
    let mut vistos = HashSet::new();
    let usados: Vec<(&str, &armadura::PorModelo)> = [a.cabelo_todo, a.cabelo, a.enfeite_rosto]
        .into_iter()
        .filter(|&i| i != 0 && vistos.insert(i))
        .filter_map(|i| tabela.para(i, modelo))
        .filter(|(item, _)| matches!(item.slot.as_str(), "hair" | "hair2" | "hairall"))
        .map(|(item, por)| (item.slot.as_str(), por))
        .collect();
    let do_lugar = |s: &str| usados.iter().find(|(slot, _)| *slot == s).map(|(_, p)| *p);
    let todo = do_lugar("hairall");
    let chapeu = todo.or_else(|| do_lugar("hair"));
    let desenhados = match todo {
        Some(t) => vec![t],
        None => [chapeu, do_lugar("hair2")].into_iter().flatten().collect(),
    };
    let cabelo = manifesto.hair_accessory.as_ref();
    let plano = cabelo
        .map(|r| {
            let malha = chapeu.and_then(|p| p.meshes.first()).map(String::as_str);
            plano_de_cabelo(r, modelo, malha)
        })
        .unwrap_or_default();
    for por in desenhados {
        if let Some(malha) = por.meshes.first() {
            let textura = por.textures.first().cloned().flatten();
            querido.push((malha.clone(), textura, true));
        }
    }
    if let (Some(malha), Some(r)) = (&plano.trocar_tras, cabelo) {
        let textura = r
            .replacement_hair_textures
            .get(modelo)
            .and_then(|m| m.get(&plano.numero_tras.to_string()));
        querido.push((malha.clone(), textura.cloned(), false));
    }

    let mut coberto = HashSet::new();
    if plano.esconder_frente {
        coberto.insert("_ah".to_string());
    }
    if plano.esconder_tras && plano.trocar_tras.is_none() {
        coberto.insert("_bh".to_string());
    }
    (querido, coberto)
}

/// (postura com a arma da mão direita, (malha, soquete) de cada arma a prender).
fn planejar_armas(
    malhas: &MalhasDeArma,
    armas: &Armas,
    duplas: &Duplas,
    posturas: &Posturas,
    a: &Aparencia,
) -> (Option<String>, Vec<(String, &'static str)>) {
    let postura = malhas.de(a.mao_direita).and_then(|(_, mao)| {
        let p = posturas.by_handness.get(&mao.to_string())?;
        p.stance.clone()
    });
    let dupla = |mao: u32| mao == 3 || mao == 7;
    let mut pedidos = Vec::new();
    if let Some((malha, mao)) = malhas.de(a.mao_direita) {
        let escudo = mao == 0;
        pedidos.push((
            malha.clone(),
            if escudo {
                "Shield_L_Bone"
            } else {
                "Weapon_R_Bone"
            },
        ));
        if dupla(mao) {
            let outra = duplas.items.get(&a.mao_direita.to_string());
            let outra = outra.map_or(malha, |s| s.to_ascii_lowercase());
            pedidos.push((outra, "Weapon_L_Bone"));
        }
    }
    if let Some((malha, mao)) = malhas.de(a.mao_esquerda)
        && !dupla(mao)
    {
        let ficha = armas
            .models
            .iter()
            .find(|m| m.id.eq_ignore_ascii_case(&malha));
        let escudo = ficha.and_then(|f| f.handness).unwrap_or(mao) == 0;
        pedidos.push((
            malha,
            if escudo {
                "Shield_L_Bone"
            } else {
                "Weapon_L_Bone"
            },
        ));
    }
    (postura, pedidos)
}

/// As texturas de um personagem, pedidas assim que cada modelo é lido e uma vez cada.
struct Pintura<'a, T> {
    arquivos: &'a Arquivos<T>,
    metade: bool,
    prioridade: Prioridade,
    cancelar: &'a Cancelamento,
    pedidas: RefCell<HashSet<String>>,
    vindas: RefCell<(Texturas, Vec<String>)>,
}

impl<T: Transporte + 'static> Pintura<'_, T> {
    /// Devolve o próprio modelo, já com as texturas dele a caminho ou prontas.
    async fn pintar(&self, modelo: Result<Arc<Modelo>, Erro>) -> Result<Arc<Modelo>, Erro> {
        let modelo = modelo?;
        let nomes: Vec<String> = modelo
            .materiais
            .iter()
            .filter_map(|m| m.textura.clone())
            .filter(|n| self.pedidas.borrow_mut().insert(n.clone()))
            .collect();
        let (texturas, faltando) = self
            .arquivos
            .texturas_de(nomes, self.metade, self.prioridade, self.cancelar)
            .await?;
        let mut vindas = self.vindas.borrow_mut();
        vindas.0.extend(texturas);
        vindas.1.extend(faltando);
        Ok(modelo)
    }
}

impl<T: Transporte + 'static> Arquivos<T> {
    /// Traz as tabelas de personagem antes de alguém precisar, em prioridade baixa. Falha não
    /// conta: quem carregar pede de novo.
    pub async fn adiantar_personagens(&self, c: &Cancelamento) {
        let (pacote, p) = (&self.pacote, Prioridade::P3);
        let url_de_corpos = format!("{CORPOS}manifest.json");
        let url_de_armaduras = format!("{ARMADURAS}manifest.json");
        let url_de_armas = format!("{ARMAS}manifest.json");
        let url_de_duplas = format!("{ARMAS}duals.json");
        let _ = join3(
            join4(
                pacote.catalogo_com::<Corpos>(&url_de_corpos, p, c),
                pacote.catalogo_com::<Value>("/gamedata/appearance.json", p, c),
                pacote.catalogo_com::<Tabela>("/gamedata/armormesh.json", p, c),
                pacote.catalogo_com::<Manifesto>(&url_de_armaduras, p, c),
            ),
            join4(
                pacote.catalogo_com::<Posturas>("/characters/stances.json", p, c),
                pacote.catalogo_com::<MalhasDeArma>("/gamedata/weaponmesh.json", p, c),
                pacote.catalogo_com::<Armas>(&url_de_armas, p, c),
                pacote.catalogo_com::<Duplas>(&url_de_duplas, p, c),
            ),
            self.indice_de_texturas(p, c),
        )
        .await;
    }

    /// Pede juntas as tabelas; depois corpo, peças e armas juntos, cada um já com as texturas.
    /// O resultado sai na ordem das regras, não na de chegada.
    pub async fn carregar_personagem(
        &self,
        a: &Aparencia,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Personagem, Erro> {
        let veste = [a.peito, a.pernas, a.luvas, a.botas]
            .iter()
            .chain(&[a.cabelo_todo, a.cabelo, a.enfeite_rosto])
            .any(|&i| i != 0);
        let armado = a.mao_direita != 0 || a.mao_esquerda != 0;
        let pacote = &self.pacote;
        let url_de_corpos = format!("{CORPOS}manifest.json");
        let url_de_armaduras = format!("{ARMADURAS}manifest.json");
        let url_de_armas = format!("{ARMAS}manifest.json");
        let url_de_duplas = format!("{ARMAS}duals.json");
        let (corpos, aparencias, roupa, (posturas, armas, _)) = join4(
            pacote.catalogo::<Corpos>(&url_de_corpos, c),
            async {
                match a.rosto {
                    Some(_) => Some(
                        pacote
                            .catalogo::<Value>("/gamedata/appearance.json", c)
                            .await,
                    ),
                    None => None,
                }
            },
            async {
                if !veste {
                    return None;
                }
                Some(
                    join(
                        pacote.catalogo::<Tabela>("/gamedata/armormesh.json", c),
                        pacote.catalogo::<Manifesto>(&url_de_armaduras, c),
                    )
                    .await,
                )
            },
            join3(
                pacote.catalogo::<Posturas>("/characters/stances.json", c),
                async {
                    if !armado {
                        return None;
                    }
                    Some(
                        join3(
                            pacote.catalogo::<MalhasDeArma>("/gamedata/weaponmesh.json", c),
                            pacote.catalogo::<Armas>(&url_de_armas, c),
                            pacote.catalogo::<Duplas>(&url_de_duplas, c),
                        )
                        .await,
                    )
                },
                // Só adianta o índice que as texturas vão ler; a falha aparece nelas.
                self.indice_de_texturas(Prioridade::P0, c),
            ),
        )
        .await;

        let corpos = corpos?;
        let ficha = escolher(&corpos.models, a)
            .ok_or_else(|| Erro::NaoEncontrado("modelo de personagem".into()))?;
        let id = ficha.id.clone();
        let url = format!("{CORPOS}{}", ficha.gltf);
        let rosto = match (a.rosto, aparencias) {
            (Some(rosto), Some(cat)) => textura_do_rosto(&*cat?, &id, rosto),
            _ => None,
        };
        let roupa = match roupa {
            Some((tabela, manifesto)) => Some((tabela?, manifesto?)),
            None => None,
        };
        let posturas = posturas?;
        let armas = match armas {
            Some((malhas, armas, duplas)) => {
                let (malhas, armas) = (malhas?, armas?);
                let duplas = match duplas {
                    Ok(d) => d,
                    Err(Erro::Cancelado) => return Err(Erro::Cancelado),
                    Err(_) => Default::default(),
                };
                Some((malhas, armas, duplas))
            }
            None => None,
        };

        let (querido, mut coberto) = roupa
            .as_ref()
            .map(|(t, m)| planejar_roupa(t, m, a, &id))
            .unwrap_or_default();
        let (postura, pedidos) = armas
            .as_ref()
            .map(|(m, ar, d)| planejar_armas(m, ar, d, &posturas, a))
            .unwrap_or_default();
        let pedidos: Vec<(String, &str, Option<&Arma>)> = pedidos
            .into_iter()
            .map(|(malha, soquete)| {
                let ficha = armas.as_ref().and_then(|(_, ar, _)| {
                    ar.models.iter().find(|m| m.id.eq_ignore_ascii_case(&malha))
                });
                (malha, soquete, ficha)
            })
            .collect();

        let pintura = Pintura {
            arquivos: self,
            metade: a.multidao,
            prioridade: p,
            cancelar: c,
            pedidas: RefCell::default(),
            vindas: RefCell::default(),
        };
        let manifesto = roupa.as_ref().map(|(_, m)| m.as_ref());
        let (corpo, pecas, presas) = join3(
            async {
                let modelo = match &rosto {
                    Some((material, textura)) => {
                        let chave = format!("{material}={textura}");
                        self.variante(&url, &chave, p, c, |m| {
                            for m in m.materiais.iter_mut().filter(|m| m.nome == *material) {
                                m.textura = Some(textura.clone());
                            }
                        })
                        .await
                    }
                    None => self.modelo(&url, p, c).await,
                };
                pintura.pintar(modelo).await
            },
            join_all(querido.iter().map(|(malha, textura, _)| {
                let pintura = &pintura;
                async move {
                    let manifesto = manifesto?;
                    let entrada = procurar(&manifesto.meshes, malha)?;
                    let vestida = self
                        .peca_vestida(manifesto, entrada, textura.as_deref(), p, c)
                        .await;
                    Some((entrada, pintura.pintar(vestida).await))
                }
            })),
            join_all(pedidos.iter().map(|(_, _, ficha)| {
                let pintura = &pintura;
                async move {
                    let url = format!("{ARMAS}{}", (*ficha)?.gltf);
                    Some(pintura.pintar(self.modelo(&url, p, c).await).await)
                }
            })),
        )
        .await;
        let corpo = corpo?;

        // Escala original conferida pelo cliente anterior: só o guerreiro humano foge de 1.
        let escala = if id == "human_fighter_m" { 1.03 } else { 1.0 };
        let sem_arma = posturas.no_weapon.clone().unwrap_or_else(|| "hand".into());
        let mut pronto = Personagem {
            sociais: ficha
                .social_actions
                .iter()
                .filter_map(|(k, v)| Some((k.parse().ok()?, v.clone())))
                .collect(),
            id_modelo: id,
            escala: Vec3::splat(escala),
            esconder: Vec::new(),
            pecas: Vec::new(),
            presos: Vec::new(),
            postura: postura.unwrap_or(sem_arma),
            texturas: Default::default(),
            faltando: Vec::new(),
            corpo,
        };

        for ((malha, _, enfeite), vinda) in querido.iter().zip(pecas) {
            let Some((entrada, vestida)) = vinda else {
                pronto.faltando.push(format!("malha {malha}"));
                continue;
            };
            let modelo = match vestida {
                Ok(m) => m,
                Err(Erro::Cancelado) => return Err(Erro::Cancelado),
                Err(e) => {
                    pronto.faltando.push(format!("malha {malha}: {e}"));
                    continue;
                }
            };
            if *enfeite {
                let osso = entrada
                    .attach
                    .as_ref()
                    .and_then(|e| e.bone.as_deref())
                    .unwrap_or("Bip01_head");
                let do_estilo = entrada.loc_by_style.first().and_then(Option::as_ref);
                let lugar = do_estilo.or(entrada.attach.as_ref());
                match (lugar, no_do_corpo(&pronto.corpo, osso)) {
                    (Some(l), Some(osso)) => pronto.presos.push(Preso {
                        osso,
                        posicao: Vec3::from(l.position),
                        giro: Quat::from_array(l.quaternion),
                        modelo,
                    }),
                    _ => pronto.faltando.push(format!("osso para {malha}")),
                }
            } else {
                // Só se esconde a parte do corpo que ganhou substituta de verdade.
                coberto.extend(sufixo(malha));
                pronto.pecas.push(modelo);
            }
        }
        if veste {
            pronto.esconder = pronto
                .corpo
                .nos
                .iter()
                .filter(|n| !n.primitivas.is_empty())
                .filter(|n| sufixo(&n.nome).is_some_and(|s| coberto.contains(&s)))
                .map(|n| n.nome.clone())
                .collect();
        }

        for ((malha, soquete, _), vinda) in pedidos.iter().zip(presas) {
            let Some(vinda) = vinda else {
                pronto.faltando.push(format!("arma {malha}"));
                continue;
            };
            // Modelos antigos sem soquete usam a mão; o escudo não tem reserva.
            let mao = match *soquete {
                "Weapon_R_Bone" => Some("Bip01_R_Hand"),
                "Weapon_L_Bone" => Some("Bip01_L_Hand"),
                _ => None,
            };
            let Some(osso) = no_do_corpo(&pronto.corpo, soquete)
                .or_else(|| mao.and_then(|m| no_do_corpo(&pronto.corpo, m)))
            else {
                pronto.faltando.push(format!("osso {soquete}"));
                continue;
            };
            match vinda {
                Ok(modelo) => pronto.presos.push(Preso {
                    osso,
                    posicao: Vec3::ZERO,
                    giro: Quat::IDENTITY,
                    modelo,
                }),
                Err(Erro::Cancelado) => return Err(Erro::Cancelado),
                Err(e) => pronto.faltando.push(format!("arma {malha}: {e}")),
            }
        }

        // Modelo lido e recusado (sem osso) não leva textura.
        let usadas: HashSet<&str> = pronto
            .pecas
            .iter()
            .chain(pronto.presos.iter().map(|p| &p.modelo))
            .chain([&pronto.corpo])
            .flat_map(|m| m.materiais.iter().filter_map(|m| m.textura.as_deref()))
            .collect();
        let (mut texturas, mut faltando) = pintura.vindas.into_inner();
        texturas.retain(|nome, _| usadas.contains(nome.as_str()));
        faltando.retain(|nome| usadas.contains(nome.as_str()));
        faltando.sort();
        pronto.texturas = texturas;
        pronto.faltando.extend(faltando);
        Ok(pronto)
    }

    /// Peça de armadura já com o material dela.
    async fn peca_vestida(
        &self,
        manifesto: &Manifesto,
        entrada: &armadura::MalhaDeArmadura,
        textura: Option<&str>,
        p: Prioridade,
        c: &Cancelamento,
    ) -> Result<Arc<Modelo>, Erro> {
        let url = format!("{ARMADURAS}{}", entrada.gltf);
        // O glTF da peça não traz textura: ela vem do manifesto de armaduras.
        let textura = textura.and_then(|t| procurar(&manifesto.textures, t));
        let alfa = match textura.and_then(|t| t.alpha_mode.as_deref()) {
            Some("MASK") => Alfa::Recortado(textura.and_then(|t| t.alpha_cutoff).unwrap_or(0.5)),
            Some("BLEND") => Alfa::Mistura,
            _ => Alfa::Opaco,
        };
        let chave = format!("{}|{alfa:?}", textura.map_or("", |t| t.png.as_str()));
        self.variante(&url, &chave, p, c, |modelo| {
            vestir_materiais(modelo, textura);
            for m in &mut modelo.materiais {
                m.dois_lados = true;
                m.alfa = alfa;
            }
        })
        .await
    }
}

/// `facePlan`: (material do corpo, textura que o rosto escolhido põe nele).
fn textura_do_rosto(cat: &Value, id: &str, rosto: u8) -> Option<(String, String)> {
    let modelo = &cat["models"][id];
    let textura = modelo["faces"].as_array().and_then(|f| {
        f.iter()
            .find(|f| f["index"].as_u64() == Some(u64::from(rosto)))
            .and_then(|f| f["texture"].as_str())
    });
    let ((pacote, nome), material) = (
        textura.and_then(|t| t.split_once('.'))?,
        modelo["materialName"].as_str()?,
    );
    Some((material.to_owned(), format!("/faces/{pacote}/{nome}.png")))
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn peca_vestida_fica_branca() {
        let mut m = Modelo {
            materiais: vec![contratos::modelo::Material {
                nome: "x".into(),
                textura: None,
                alfa: Alfa::Opaco,
                dois_lados: false,
                cor: [0.7, 0.6, 0.55, 1.0],
                extras: Value::Null,
            }],
            ..Modelo::default()
        };
        vestir_materiais(&mut m, None);
        assert_eq!(m.materiais[0].cor, [1.0; 4]);
    }

    #[test]
    fn modelo_por_raca_classe_e_sexo() {
        let corpo = |id: &str, race: &str, gender: &str, class: &str| Corpo {
            id: id.into(),
            race: race.into(),
            gender: gender.into(),
            class_name: class.into(),
            gltf: String::new(),
            social_actions: HashMap::new(),
        };
        let c = [
            corpo("human_fighter_m", "Human", "male", "Human Fighter"),
            corpo("human_mystic_f", "Human", "female", "Human Mystic"),
            corpo("orc_fighter_m", "Orc", "male", "Orc Fighter"),
        ];
        let id = |raca, classe, sexo| {
            let a = Aparencia {
                raca,
                classe,
                sexo,
                ..Aparencia::default()
            };
            escolher(&c, &a).map(|c| c.id.as_str())
        };
        assert_eq!(id(0, 0, 0), Some("human_fighter_m"));
        assert_eq!(id(0, 10, 1), Some("human_mystic_f"));
        assert_eq!(id(3, 0, 1), Some("orc_fighter_m"));
        assert_eq!(id(9, 0, 0), Some("human_fighter_m"));
    }
}
