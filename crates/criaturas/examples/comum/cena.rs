//! Monta no motor novo a cena que `fotos/do_jogo.mjs` descreveu num JSON.
use super::jogo::{Fonte, Jogo};
use contratos::cena::{Anormal, Estado, Gesto, Pose, Ser, Tipo};
use criaturas::{
    AjusteDoNome, Aparencia, Criaturas, Especie, FormatoDeImagem, Imagem, ItemNoChao, Luz,
    LuzPontual, Movimentos, NevoaAtmosferica, NomesVisiveis, Preso, Rotulo, TabelaDoPeao, Tela,
};
use glam::{Mat4, Quat, Vec3};
use placa::Camera;
use serde_json::Value;
use std::collections::HashMap;
use std::error::Error;

pub fn vec3(v: &Value) -> Vec3 {
    let n = |i| v.get(i).and_then(Value::as_f64).unwrap_or(0.0) as f32;
    Vec3::new(n(0), n(1), n(2))
}

pub fn numero(v: &Value) -> f32 {
    v.as_f64().unwrap_or(0.0) as f32
}

pub fn texto(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

fn cor_hex(v: &Value) -> Option<[u8; 3]> {
    let t = v.as_str()?.strip_prefix('#')?;
    let c = |i: usize| u8::from_str_radix(t.get(i..i + 2)?, 16).ok();
    Some([c(0)?, c(2)?, c(4)?])
}

pub fn luz_de(l: &Value) -> Luz {
    let a = &l["atmosfera"];
    let p = |k: &str, i: usize| numero(&a[k][i]);
    Luz {
        ambiente: vec3(&l["ambiente"]),
        ceu: vec3(&l["ceu"]),
        solo: vec3(&l["solo"]),
        sol: vec3(&l["sol"]),
        direcao_do_sol: vec3(&l["direcao"]),
        cor_da_nevoa: vec3(&l["nevoa"]["cor"]),
        nevoa: l["nevoa"]
            .get("perto")
            .map(|p| (numero(p), numero(&l["nevoa"]["longe"]))),
        atmosfera: (p("params", 3) > 0.5).then(|| NevoaAtmosferica {
            densidade: p("params", 0),
            queda: p("params", 1),
            base: p("params", 2),
            direcao_do_sol: Vec3::new(p("sol", 0), p("sol", 1), p("sol", 2)),
            forca_do_sol: p("sol", 3),
            cor_do_sol: Vec3::new(p("corSol", 0), p("corSol", 1), p("corSol", 2)),
            opacidade_maxima: p("corSol", 3),
            borda: (p("borda", 0), p("borda", 1)),
            limpo: p("borda", 2),
        }),
        exposicao: numero(&l["exposicao"]),
        nevoa_em_srgb: false,
    }
}

fn gesto_do_clipe(clipe: &str) -> Gesto {
    let c = clipe.to_ascii_lowercase();
    match () {
        () if c.starts_with("run") => Gesto::Correndo,
        () if c.starts_with("walk") => Gesto::Andando,
        () if c.starts_with("atk") || c.starts_with("attack") => Gesto::Atacando,
        () if c.starts_with("sit") => Gesto::Sentado,
        () if c.starts_with("die") => Gesto::Morto,
        () => Gesto::Parado,
    }
}

/// Registra o ser da cena e devolve o `Ser` e o instante do clipe.
pub fn registrar(
    jogo: &mut Jogo,
    c: &mut Criaturas,
    ajustes: &Value,
    dados: &Value,
    s: &Value,
) -> Result<(Ser, f32), Box<dyn Error>> {
    let id = s["id"].as_i64().ok_or("sem id")? as i32;
    let rosto = &s["rosto"];
    let corpo = jogo.corpo(
        texto(&s["gltf"]),
        rosto["no"].as_str().zip(rosto["textura"].as_str()),
    )?;
    jogo.texturas_de(c, &corpo)?;
    let mut pecas = Vec::new();
    for p in s["pecas"].as_array().into_iter().flatten() {
        let m = jogo.modelo(texto(&p["gltf"]), p["textura"].as_str())?;
        jogo.texturas_de(c, &m)?;
        pecas.push(m);
    }
    let mut presos = Vec::new();
    for p in s["presos"].as_array().into_iter().flatten() {
        let modelo = jogo.modelo(texto(&p["gltf"]), None)?;
        jogo.texturas_de(c, &modelo)?;
        presos.push(Preso {
            osso: texto(&p["osso"]).into(),
            posicao: Vec3::ZERO,
            giro: Quat::IDENTITY,
            modelo,
        });
    }
    let npc = texto(&s["tipo"]) == "npc";
    let existe = |n: &str| {
        corpo
            .animacoes
            .iter()
            .any(|a| a.nome == n)
            .then(|| n.to_owned())
    };
    // Os nomes que o cliente anterior deu a cada movimento; sem eles, os de sempre.
    let movimentos = &dados["movimentos"][id.to_string()];
    let existe = |n: &str| {
        movimentos[n]
            .as_str()
            .map(str::to_owned)
            .or_else(|| existe(n))
    };
    let especie = if npc {
        Especie::Npc(Movimentos {
            parado: existe("idle"),
            andar: existe("walk"),
            correr: existe("run"),
            atacar: existe("attack"),
            morrer: existe("die"),
            guarda: None,
            gestos: [(); 3].map(|()| existe("social")),
            magias: Default::default(),
        })
    } else {
        Especie::Jogador {
            id_modelo: texto(&s["modelo"]).into(),
            postura: texto(&s["postura"]).into(),
            sociais: sociais_de(&dados["sociais"][id.to_string()]),
        }
    };
    let esconder = s["esconder"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|v| texto(v).to_owned())
        .collect();
    let linha = &ajustes["npcs"][s["npcId"].as_i64().unwrap_or(0).to_string()];
    let ou = |v: &Value, p: f32| v.as_f64().map_or(p, |v| v as f32);
    c.definir_rotulo(
        id,
        Rotulo {
            nome: texto(&s["nome"]).into(),
            titulo: texto(&s["titulo"]).into(),
            cor_do_nome: None,
            cor_do_titulo: cor_hex(&s["corTitulo"]),
            altura_de_colisao: s["alturaColisao"].as_f64().map(|v| v as f32),
            raio_de_colisao: s["raioColisao"].as_f64().map(|v| v as f32),
            ajuste: AjusteDoNome {
                deslocamento: ou(&linha["o"], 0.0),
                deslocamento_morto: ou(&linha["d"], 0.0),
                escala_da_malha: ou(&linha["s"], 1.0),
            },
            icones: icones_de(&dados["relacoes"][id.to_string()]),
            brasao: brasao_de(&dados["crests"][id.to_string()][0], "brasao-cla"),
            brasao_da_alianca: brasao_de(&dados["crests"][id.to_string()][1], "brasao-alianca"),
            ..Rotulo::default()
        },
    );
    c.definir_aparencia(
        id,
        Aparencia {
            especie,
            corpo: corpo.clone(),
            escala: vec3(&s["escala"]),
            esconder,
            pecas,
            presos,
            clipes: None,
        },
    );
    let ser = Ser {
        id,
        tipo: if npc { Tipo::Npc } else { Tipo::Jogador },
        pes: vec3(&s["pes"]),
        giro: numero(&s["giro"]),
        gesto: match s["gestoNovo"].as_str() {
            Some("parado") => Gesto::Parado,
            Some("andando") => Gesto::Andando,
            Some("correndo") => Gesto::Correndo,
            _ => gesto_do_clipe(texto(&s["clipe"])),
        },
        tempo_gesto: 0.0,
        ritmo: 1.0,
        escondido: false,
    };
    Ok((ser, numero(&s["tempo"])))
}

pub struct Cena {
    pub largura: u32,
    pub altura: u32,
    pub camera: Camera,
    pub seres: Vec<(Ser, f32)>,
    /// Estados, golpes, emotes e pesca de cada ser, na ordem de `seres`.
    pub extras: Vec<Value>,
}

pub fn carregar(jogo: &mut Jogo, c: &mut Criaturas, dados: &Value) -> Result<Cena, Box<dyn Error>> {
    let ajustes = jogo.json("assets/gamedata/nameplate.json")?;
    c.definir_tabela_do_peao(TabelaDoPeao::de_json(&std::fs::read(
        jogo.do_jogo.join("editor/characters/pawnanim.json"),
    )?)?);
    c.definir_fonte(Box::new(Fonte::abrir()?));
    // As fotos do cliente anterior são do perfil de celular: sem pós-processo, mistura em sRGB.
    c.definir_luz(Luz {
        nevoa_em_srgb: true,
        ..luz_de(&dados["luz"])
    });
    let (largura, altura) = (
        numero(&dados["largura"]) as u32,
        numero(&dados["altura"]) as u32,
    );
    c.definir_tela(Tela {
        largura: largura as f32,
        altura: altura as f32,
        dpr: 1.0,
    });
    let cam = &dados["camera"];
    let camera = Camera::olhando(
        vec3(&cam["olho"]),
        vec3(&cam["alvo"]),
        numero(&cam["fov"]).to_radians(),
        largura as f32 / altura as f32,
        numero(&cam["perto"]),
        0.0,
    );
    let mut seres = Vec::new();
    let mut extras = Vec::new();
    for s in dados["seres"].as_array().into_iter().flatten() {
        let (mut ser, t) = registrar(jogo, c, &ajustes, dados, s)?;
        if let Some(giro) = dados["giros"][ser.id.to_string()].as_f64() {
            ser.giro = giro as f32;
        }
        montar(jogo, c, ser.id, &dados["montarias"][ser.id.to_string()])?;
        seres.push((ser, t));
        let mut extra = s.clone();
        if dados["pesca"]["id"].as_i64() == Some(i64::from(ser.id)) {
            extra["boia"] = dados["pesca"]["boia"].clone();
        }
        extras.push(extra);
    }
    objetos(jogo, c, dados)?;
    c.definir_alvo(dados["alvo"].as_i64().map(|i| i as i32));
    c.definir_destaque(dados["destaque"].as_i64().map(|i| i as i32));
    let pontuais: Vec<LuzPontual> = dados["pontuais"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|l| LuzPontual {
            posicao: vec3(&l["pos"]),
            cor: vec3(&l["cor"]),
            alcance: numero(&l["alcance"]),
            queda: numero(&l["queda"]),
        })
        .collect();
    // `SEM_PONTUAIS=1`: como era antes, para comparar.
    if std::env::var("SEM_PONTUAIS").is_err() {
        c.definir_luzes(&pontuais);
    }
    c.definir_orcamento_de_envio(usize::MAX);
    c.definir_orcamento_de_preparo(usize::MAX);
    Ok(Cena {
        largura,
        altura,
        camera,
        seres,
        extras,
    })
}

/// Leva cada laço ao instante da cena: um ser por vez, que aparece e depois avança o tempo
/// do clipe (quem não vai na lista não acumula tempo).
pub fn posar(c: &mut Criaturas, cena: &Cena) {
    for (&(mut ser, t), extra) in cena.seres.iter().zip(&cena.extras) {
        // Golpe e morte saem de `tempo_gesto`; o laço, do relógio do animador.
        let sentado = ser.gesto == Gesto::Sentado;
        ser.tempo_gesto = if sentado { 30.0 } else { 0.0 };
        c.atualizar(&[ser], &cena.camera, 0.0);
        if let Some(pose) = pose_de(extra) {
            c.definir_estado(
                ser.id,
                Estado {
                    pose,
                    ..Estado::default()
                },
            );
        }
        // O golpe chega `dt` antes do instante da foto.
        let golpe = extra["golpe"]["dt"].as_f64().unwrap_or(0.0) as f32;
        // O gesto de uma vez entra num quadro e só então o tempo corre.
        let passo = if pose_de(extra).is_some() { 0.05 } else { 0.0 };
        if passo > 0.0 {
            c.atualizar(&[ser], &cena.camera, passo);
        }
        // Em parcelas: `atualizar` não anda mais que 1 s de uma vez.
        let mut falta = t - golpe - passo;
        loop {
            let dt = falta.min(1.0);
            falta -= dt;
            ser.tempo_gesto = if sentado { 30.0 } else { t - golpe - falta };
            c.atualizar(&[ser], &cena.camera, dt);
            if falta <= 0.0 {
                break;
            }
        }
        if golpe > 0.0 {
            let de = &extra["golpe"]["de"];
            c.reagir(
                ser.id,
                ser.pes + Vec3::new(numero(&de[0]), 0.0, numero(&de[1])),
            );
            ser.tempo_gesto += golpe;
            c.atualizar(&[ser], &cena.camera, golpe);
        }
        // Como no cliente anterior, o estado anormal pega a pose em que o corpo está.
        let anormal = extra["anormal"].as_u64().unwrap_or(0) as u32;
        if anormal != 0 {
            c.definir_estado(
                ser.id,
                Estado {
                    anormal: Anormal(anormal),
                    ..Estado::default()
                },
            );
            c.atualizar(&[ser], &cena.camera, 0.0);
        }
    }
}

pub fn final_dos_seres(cena: &Cena) -> Vec<Ser> {
    cena.seres
        .iter()
        .map(|&(mut s, t)| {
            s.tempo_gesto = if s.gesto == Gesto::Sentado { 30.0 } else { t };
            s
        })
        .collect()
}

fn sociais_de(v: &Value) -> HashMap<u32, String> {
    v.as_object()
        .into_iter()
        .flatten()
        .filter_map(|(k, v)| Some((k.parse().ok()?, v.as_str()?.to_owned())))
        .collect()
}

fn icones_de(v: &Value) -> Vec<&'static str> {
    const NOMES: [&str; 10] = [
        "war_single",
        "blueshield",
        "bluesword",
        "war_double",
        "redshield",
        "redsword",
        "blueattleader",
        "blueleader",
        "redattleader",
        "redleader",
    ];
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|n| NOMES.iter().find(|x| n.as_str() == Some(x)).copied())
        .collect()
}

fn brasao_de(tem: &Value, nome: &str) -> Option<String> {
    (tem.as_i64() == Some(1)).then(|| nome.to_owned())
}

fn pose_de(extra: &Value) -> Option<Pose> {
    if let Some(acao) = extra["social"].as_i64() {
        return Some(Pose::Social(acao as i32, 0.0));
    }
    extra.get("boia").map(|b| Pose::Pescando(vec3(b)))
}

fn montar(jogo: &mut Jogo, c: &mut Criaturas, id: i32, m: &Value) -> Result<(), Box<dyn Error>> {
    if m.is_null() {
        return Ok(());
    }
    let corpo = jogo.modelo(texto(&m["gltf"]), None)?;
    jogo.texturas_de(c, &corpo)?;
    let clipe = |n: &str| m["clipes"][n].as_str().map(str::to_owned);
    let especie = Especie::Npc(Movimentos {
        parado: clipe("idle"),
        andar: clipe("walk"),
        correr: clipe("run"),
        atacar: clipe("attack"),
        morrer: clipe("die"),
        guarda: None,
        gestos: [(); 3].map(|()| clipe("social")),
        magias: Default::default(),
    });
    let aparencia = Aparencia {
        especie,
        corpo,
        escala: vec3(&m["escala"]),
        esconder: Vec::new(),
        pecas: Vec::new(),
        presos: Vec::new(),
        clipes: None,
    };
    c.definir_montaria(id, Some((aparencia, texto(&m["clipeDoCavaleiro"]).into())));
    Ok(())
}

/// Itens no chão, portas, barcos, ícones de relação e brasões.
fn objetos(jogo: &mut Jogo, c: &mut Criaturas, dados: &Value) -> Result<(), Box<dyn Error>> {
    for i in dados["itens"].as_array().into_iter().flatten() {
        let modelo = match i["gltf"].as_str() {
            Some(g) => {
                let m = jogo.modelo(g, None)?;
                jogo.texturas_de(c, &m)?;
                Some(m)
            }
            None => None,
        };
        let chave = i["chave"].as_u64().ok_or("item sem chave")?;
        let item = ItemNoChao {
            modelo,
            item_id: i["itemId"].as_i64().unwrap_or(0) as i32,
            repouso_uu: numero(&i["repousoUU"]),
            animacao: i["animacao"].as_i64().unwrap_or(0) as i32,
            tipo: i["tipo"].as_i64().unwrap_or(0) as i32,
            nome: texto(&i["nome"]).into(),
        };
        c.definir_item(chave, item, vec3(&i["pos"]));
    }
    if dados["alt"].as_bool() == Some(true) {
        c.definir_nomes_visiveis(NomesVisiveis {
            itens: true,
            ..NomesVisiveis::default()
        });
    }
    for o in dados["objetos"].as_array().into_iter().flatten() {
        let mut modelos = Vec::new();
        for g in o["modelos"].as_array().into_iter().flatten() {
            let m = jogo.modelo(texto(g), None)?;
            jogo.texturas_de(c, &m)?;
            modelos.push(m);
        }
        let chave = o["chave"].as_u64().ok_or("objeto sem chave")?;
        c.definir_objeto(chave, &modelos);
        let mut matriz = [0.0; 16];
        for (i, v) in matriz.iter_mut().enumerate() {
            *v = numero(&o["matriz"][i]);
        }
        c.mover_objeto(chave, Mat4::from_cols_array(&matriz), true);
        if let (Some(v), Some(m)) = (o["vida"][0].as_i64(), o["vida"][1].as_i64()) {
            c.vida_do_objeto(chave, Some((v as i32, m as i32)));
        }
    }
    if let Some(atlas) = dados.get("atlas") {
        c.registrar_textura("pledge", imagem(atlas));
        let ordem = atlas["ordem"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|v| texto(v).to_owned())
            .collect();
        c.definir_icones_de_relacao("pledge", ordem);
    }
    if let Some(b) = dados["brasoes"].as_object() {
        for (chave, nome) in [("clan", "brasao-cla"), ("ally", "brasao-alianca")] {
            c.registrar_textura(nome, imagem(&b[chave]));
        }
    }
    Ok(())
}

/// RGBA tirado de um canvas da página.
fn imagem(v: &Value) -> Imagem {
    Imagem {
        formato: FormatoDeImagem::Rgba8,
        srgb: true,
        largura: numero(&v["largura"]) as u32,
        altura: numero(&v["altura"]) as u32,
        niveis: vec![
            v["rgba"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|x| x.as_u64().unwrap_or(0) as u8)
                .collect(),
        ],
    }
}
