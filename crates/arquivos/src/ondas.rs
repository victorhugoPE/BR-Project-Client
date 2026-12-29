//! Um personagem pede o que precisa de uma vez: o transporte de mentira conta as idas em série.
#![allow(clippy::unwrap_used)]
use crate::agendador::Perfil as PerfilRede;
use crate::cache::CacheMemoria;
use crate::cancelar::Cancelamento;
use crate::erro::Erro;
use crate::seres::tipos::{Aparencia, Personagem};
use crate::transporte::{Resposta, Transporte};
use crate::{Arquivos, Perfil, Prioridade};
use futures_executor::LocalPool;
use futures_util::FutureExt;
use futures_util::future::LocalBoxFuture;
use futures_util::task::LocalSpawnExt;
use std::cell::RefCell;
use std::rc::Rc;

type Presos = Rc<RefCell<Vec<futures_channel::oneshot::Sender<()>>>>;

/// Todo pedido fica no ar até o teste soltar a onda inteira.
#[derive(Clone, Default)]
struct Ondas(Presos);

fn gltf(textura: &str, nos: &str) -> String {
    format!(
        r#"{{"asset":{{"version":"2.0"}},"nodes":[{nos}],
        "images":[{{"uri":"{textura}"}}],"textures":[{{"source":0}}],
        "materials":[{{"name":"rosto","pbrMetallicRoughness":{{"baseColorTexture":{{"index":0}}}}}}]}}"#
    )
}

fn corpo_de(url: &str) -> Option<String> {
    let texto = match url {
        "/asset-versions.json" | "/characters/stances.json" => "{}",
        "/characters/manifest.json" => {
            r#"{"models":[{"id":"human_fighter_m","race":"Human","gender":"male",
            "className":"Fighter","gltf":"h.gltf"}]}"#
        }
        "/gamedata/appearance.json" => {
            r#"{"models":{"human_fighter_m":{"materialName":"rosto",
            "faces":[{"index":1,"texture":"p.f1"}]}}}"#
        }
        "/gamedata/armormesh.json" => {
            r#"{"items":{
            "1":{"slot":"chest","byModel":{"human_fighter_m":{"meshes":["p.m_u"],"textures":["t.u"]}}},
            "2":{"slot":"legs","byModel":{"human_fighter_m":{"meshes":["p.m_l"],"textures":["t.l"]}}},
            "3":{"slot":"gloves","byModel":{"human_fighter_m":{"meshes":["p.m_g"]}}},
            "4":{"slot":"feet","byModel":{"human_fighter_m":{"meshes":["p.sumida"]}}},
            "5":{"slot":"hair","byModel":{"human_fighter_m":{"meshes":["p.chapeu"],"textures":["t.c"]}}}}}"#
        }
        "/characters/armor/manifest.json" => {
            r#"{"meshes":{"p.m_u":{"gltf":"u.gltf"},"p.m_l":{"gltf":"l.gltf"},
            "p.m_g":{"gltf":"nao_ha.gltf"},
            "p.chapeu":{"gltf":"c.gltf","attach":{"position":[0,0,0],"quaternion":[0,0,0,1]}}},
            "textures":{"t.u":{"png":"u.png"},"t.l":{"png":"l.png"},"t.c":{"png":"c.png"}}}"#
        }
        "/gamedata/weaponmesh.json" => {
            r#"{"items":{"7":{"h":1,"m":0},"8":{"h":0,"m":1}},
            "meshes":["w.espada","w.escudo"]}"#
        }
        "/characters/weapons/manifest.json" => {
            r#"{"models":[{"id":"espada","gltf":"espada.gltf"},{"id":"escudo","gltf":"escudo.gltf"}]}"#
        }
        "/characters/weapons/duals.json" => r#"{"items":{}}"#,
        "/characters/ktx2/runtime-manifest.json" => {
            r#"{"format":"elbera-character-ktx2-runtime-v1","entries":{
            "armor/u.png":["1","srgb"],"armor/l.png":["1","srgb"],"armor/c.png":["1","srgb"],
            "weapons/w.png":["1","srgb"]}}"#
        }
        "/characters/h.gltf" => {
            return Some(gltf(
                "b.png",
                r#"{"name":"Bip01_head"},{"name":"Weapon_R_Bone"},{"name":"Shield_L_Bone"}"#,
            ));
        }
        "/characters/armor/u.gltf" | "/characters/armor/l.gltf" | "/characters/armor/c.gltf" => {
            return Some(gltf("x.png", ""));
        }
        "/characters/weapons/espada.gltf" | "/characters/weapons/escudo.gltf" => {
            return Some(gltf("w.png", ""));
        }
        _ => return None,
    };
    Some(texto.into())
}

impl Transporte for Ondas {
    fn get(
        &self,
        url: &str,
        _: Prioridade,
        _: &Cancelamento,
    ) -> LocalBoxFuture<'static, Result<Resposta, Erro>> {
        let corpo = corpo_de(url.split('?').next().unwrap_or(url));
        let r = Resposta {
            status: if corpo.is_some() { 200 } else { 404 },
            corpo: corpo.unwrap_or_default().into_bytes().into(),
        };
        let (tx, rx) = futures_channel::oneshot::channel();
        self.0.borrow_mut().push(tx);
        async move {
            let _ = rx.await;
            Ok(r)
        }
        .boxed_local()
    }
    fn dormir(&self, _: u32) -> LocalBoxFuture<'static, ()> {
        async {}.boxed_local()
    }
}

/// `cancelar_na`: cancela antes de soltar essa onda.
fn carregar(cancelar_na: Option<usize>, adiantar: bool) -> (Result<Personagem, Erro>, usize) {
    let f = Ondas::default();
    let rede = PerfilRede {
        celular: false,
        multiplexado: true,
        restrita: false,
    };
    let a = Arquivos::novo(
        f.clone(),
        Rc::new(CacheMemoria::default()),
        Perfil::Bc7,
        rede,
    );
    let c = Cancelamento::novo();
    let saida = Rc::new(RefCell::new(None));
    let mut pool = LocalPool::new();
    {
        let (saida, c) = (saida.clone(), c.clone());
        let eu = Aparencia {
            rosto: Some(1),
            peito: 1,
            pernas: 2,
            luvas: 3,
            botas: 4,
            cabelo: 5,
            mao_direita: 7,
            mao_esquerda: 8,
            ..Aparencia::default()
        };
        let a = Rc::new(a);
        if adiantar {
            let a = a.clone();
            pool.spawner()
                .spawn_local(async move { a.adiantar_personagens(&Cancelamento::novo()).await })
                .unwrap();
            loop {
                pool.run_until_stalled();
                let presos = f.0.take();
                if presos.is_empty() {
                    break;
                }
                for t in presos {
                    let _ = t.send(());
                }
            }
        }
        pool.spawner()
            .spawn_local(async move {
                let r = a.carregar_personagem(&eu, Prioridade::P0, &c).await;
                *saida.borrow_mut() = Some(r);
            })
            .unwrap();
    }
    let mut ondas = 0;
    loop {
        pool.run_until_stalled();
        if let Some(r) = saida.borrow_mut().take() {
            return (r, ondas);
        }
        let presos = f.0.take();
        assert!(!presos.is_empty(), "parou sem pedido no ar");
        ondas += 1;
        if Some(ondas) == cancelar_na {
            c.cancelar();
            continue;
        }
        for t in presos {
            let _ = t.send(());
        }
    }
}

#[test]
fn tabelas_modelos_e_texturas_vao_juntos() {
    let (r, ondas) = carregar(None, false);
    let p = r.unwrap();
    let cores = |m: &contratos::modelo::Modelo| m.materiais[0].textura.clone().unwrap_or_default();
    assert_eq!(
        p.pecas.iter().map(|m| cores(m)).collect::<Vec<_>>(),
        ["/characters/armor/u.png", "/characters/armor/l.png"]
    );
    assert_eq!(
        p.presos.iter().map(|x| x.osso.as_str()).collect::<Vec<_>>(),
        ["Bip01_head", "Weapon_R_Bone", "Shield_L_Bone"]
    );
    assert_eq!(cores(&p.corpo), "/faces/p/f1.png");
    assert_eq!(p.postura, "hand");
    assert_eq!(p.faltando.len(), 7, "{:?}", p.faltando);
    assert!(p.faltando[0].starts_with("malha p.m_g: "));
    assert_eq!(
        p.faltando[1..],
        [
            "malha p.sumida",
            "/characters/armor/c.png",
            "/characters/armor/l.png",
            "/characters/armor/u.png",
            "/characters/weapons/w.png",
            "/faces/p/f1.png",
        ]
    );
    // Versões, tabelas, modelos e texturas.
    assert!(ondas <= 4, "{ondas} idas em série");
}

#[test]
fn cancelar_em_qualquer_onda_devolve_cancelado() {
    for onda in 1..=4 {
        let (r, _) = carregar(Some(onda), false);
        assert!(matches!(r, Err(Erro::Cancelado)), "onda {onda}");
    }
}

#[test]
fn com_as_tabelas_adiantadas_sobram_modelos_e_texturas() {
    let (r, ondas) = carregar(None, true);
    assert_eq!(r.unwrap().pecas.len(), 2);
    assert!(ondas <= 2, "{ondas} idas em série");
}
