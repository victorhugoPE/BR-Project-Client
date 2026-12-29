//! Repete no motor novo a série que `fotos/nomes.mjs` gravou e compara a posição do nome.
use super::jogo::{Fonte, Jogo};
use contratos::cena::{Gesto, Ser, Tipo};
use criaturas::{Aparencia, Criaturas, Especie, Movimentos, Rotulo, Tela};
use glam::Vec3;
use placa::{Camera, Parte, Placa};
use serde_json::Value;
use std::error::Error;

fn numero(v: &Value) -> f32 {
    v.as_f64().unwrap_or(0.0) as f32
}

fn vec3(v: &Value) -> Vec3 {
    Vec3::new(numero(&v[0]), numero(&v[1]), numero(&v[2]))
}

pub fn repetir(placa: &Placa, nome: &str, dados: &Value) -> Result<(), Box<dyn Error>> {
    let mut jogo = Jogo::novo();
    let mut c = Criaturas::novo(placa);
    let (largura, altura, dpr) = (
        numero(&dados["largura"]),
        numero(&dados["altura"]),
        numero(&dados["dpr"]),
    );
    c.definir_fonte(Box::new(Fonte::abrir()?));
    c.definir_tela(Tela {
        largura: largura * dpr,
        altura: altura * dpr,
        dpr,
    });
    let cam = &dados["camera"];
    let camera = Camera::olhando(
        vec3(&cam["olho"]),
        vec3(&cam["alvo"]),
        numero(&cam["fov"]).to_radians(),
        largura / altura,
        numero(&cam["perto"]),
        0.0,
    );
    let corpo = jogo.modelo("monsters/models/goblin_m00.gltf", None)?;
    c.definir_rotulo(
        1,
        Rotulo {
            nome: "Goblin Raider".into(),
            titulo: "Lv 7".into(),
            altura_de_colisao: Some(14.0),
            raio_de_colisao: Some(10.0),
            ..Rotulo::default()
        },
    );
    c.definir_aparencia(
        1,
        Aparencia {
            especie: Especie::Npc(Movimentos::default()),
            corpo,
            escala: Vec3::ONE,
            esconder: Vec::new(),
            pecas: Vec::new(),
            presos: Vec::new(),
            clipes: None,
        },
    );
    let (mut iguais, mut pior, mut quadros) = (0, 0.0_f32, 0);
    let mut serie = String::new();
    for q in dados["quadros"].as_array().into_iter().flatten() {
        let ser = Ser {
            id: 1,
            tipo: Tipo::Npc,
            pes: vec3(&q["pes"]),
            giro: 0.0,
            gesto: Gesto::Andando,
            tempo_gesto: 0.0,
            ritmo: 1.0,
            escondido: false,
        };
        c.atualizar(&[ser], &camera, 1.0 / 60.0);
        c.preparar(placa, &camera);
        let &(_, x, y) = c.nomes_na_tela().first().ok_or("nome não escrito")?;
        let d = (x - numero(&q["nome"][0]))
            .abs()
            .max((y - numero(&q["nome"][1])).abs());
        iguais += u32::from(d < 0.01);
        pior = pior.max(d);
        serie.push_str(&format!(
            "{quadros:2}  do_jogo ({:.3}, {:.3})  novo ({x:.3}, {y:.3})\n",
            numero(&q["nome"][0]),
            numero(&q["nome"][1])
        ));
        quadros += 1;
    }
    std::fs::write(super::saida().join(format!("serie-{nome}.txt")), serie)?;
    println!("{nome} (dpr {dpr}): {iguais} de {quadros} quadros iguais, pior {pior:.3} ponto CSS");
    Ok(())
}
