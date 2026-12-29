//! Repete no motor novo cada roteiro de `ferramentas/fotos-do_jogo.mjs`, sobre a foto do cliente anterior sem o
//! efeito, e grava a sequência de quadros.
//!   cargo run -p efeitos --release --example fotos -- <pasta dos roteiros> [nome...]
//!   cargo run -p efeitos --release --example fotos -- <pasta> carga
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod apoio;

use apoio::{Cenario, Fundo, abrir, gravar, novo_efeitos, servir_texturas};
use efeitos::{Cena, Evento};
use glam::Vec3;
use placa::{Parte, Quadro};
use serde_json::Value;

const DT: f32 = 1.0 / 60.0;
/// Segundos em volta do instante da foto que viram a sequência: efeitos curtos mudam em 50 ms.
const SEQUENCIA: [f32; 6] = [-0.6, -0.3, -0.12, -0.06, 0.12, 0.4];

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let pasta = std::path::PathBuf::from(&args[0]);
    let so = &args[1..];
    let mut placa = abrir();
    if so.iter().any(|s| s == "carga") {
        apoio::carga(&mut placa, &pasta);
        return;
    }
    let mut roteiros: Vec<_> = std::fs::read_dir(&pasta)
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    roteiros.sort();
    for caminho in roteiros {
        let r: Value = serde_json::from_slice(&std::fs::read(&caminho).unwrap()).unwrap();
        let nome = r["nome"].as_str().unwrap().to_owned();
        if !so.is_empty() && !so.contains(&nome) {
            continue;
        }
        rodar(&placa, &pasta, &nome, &r);
    }
    assert!(placa.erro().is_none());
    placa.redimensionar(1, 1);
}

fn rodar(placa: &placa::Placa, pasta: &std::path::Path, nome: &str, r: &Value) {
    let cenario = Cenario::de(r);
    let camera = cenario.camera;
    let pes = cenario
        .corpo(r["eu"].as_i64().unwrap() as i32)
        .map_or(0.0, |c| c.pes.y);
    // Em ladeira o plano dos pés esconderia o anel: a foto entra sem profundidade.
    let pes = if r["chao"].is_null() { pes } else { -1.0e4 };
    let mut fundo = Fundo::novo(
        placa,
        &pasta.join(r["fundo"].as_str().unwrap()),
        &camera,
        pes,
    );
    let (largura, altura) = fundo.tamanho;
    let mut ef = novo_efeitos(placa);
    ef.definir_tela(placa, largura as f32, altura as f32, 1.0);
    ef.motor.eu = r["eu"].as_i64().unwrap() as i32;
    if let Some(mapa) = r["mapa"].as_str() {
        apoio::carregar_fumaca(&mut ef, mapa);
    }
    let passos = r["passos"].as_array().unwrap();
    let mut feitos = vec![false; passos.len()];
    // `medido` inclui o tempo de gravar a foto, que às vezes demora.
    let pedido = r["t"].as_f64().unwrap() as f32;
    let foto_em = (r["medido"].as_f64().unwrap() as f32).min(pedido + 0.08);
    let mut instantes: Vec<(f32, String)> = SEQUENCIA
        .iter()
        .enumerate()
        .map(|(i, d)| ((foto_em + d).max(0.05), format!("{nome}.q{i}")))
        .collect();
    instantes.push((foto_em, format!("{nome}.novo")));
    instantes.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut quadro = Quadro::novo(placa);
    let mut t = 0.0f32;
    for (ate, arquivo) in instantes {
        while t <= ate {
            for (p, feito) in passos.iter().zip(&mut feitos) {
                if !*feito && p["em"].as_f64().unwrap_or(0.0) as f32 <= t {
                    *feito = true;
                    aplicar(&mut ef, p, r, &cenario);
                }
            }
            ef.avancar(DT, &camera, &cenario);
            servir_texturas(placa, &mut ef);
            t += DT;
        }
        if std::env::var_os("DEPURAR").is_some() && arquivo.ends_with(".novo") {
            for e in &ef.motor.efeitos {
                for s in &e.emissores {
                    let v: Vec<_> = s.p.iter().filter(|p| p.viva).collect();
                    let Some(p) = v.first() else { continue };
                    let k = s.escala_tamanho(p.idade / p.vida, p.idade);
                    println!(
                        "  {} k={:?} ud={:?} d={:?} {:?} {:?} vivas={} tam={:?} dir={:.3} cor={:?} pos={:?}",
                        e.nome,
                        s.def.k,
                        s.def.ud,
                        s.def.d,
                        s.def.textura,
                        s.def.malha,
                        v.len(),
                        p.tam * k,
                        p.pos.distance(p.anterior),
                        s.cor(p, p.idade / p.vida),
                        e.pos
                    );
                }
            }
        }
        let mut partes: [&mut dyn Parte; 2] = [&mut fundo, &mut ef];
        let pixels = quadro
            .fotografar(placa, largura, altura, &camera, &mut partes)
            .unwrap();
        gravar(
            &pasta.join(format!("{arquivo}.png")),
            largura,
            altura,
            &pixels,
        );
    }
    println!(
        "{nome}: {} desenhos, {} partículas",
        ef.desenhos(),
        ef.particulas()
    );
}

fn aplicar(ef: &mut efeitos::Efeitos, p: &Value, r: &Value, cena: &Cenario) {
    if p["chega"].as_bool() == Some(true) {
        // O corpo passa a estar sobre a marca: quem troca globo pelo estouro é o motor.
        let m = |i: usize| r["marca"][i].as_f64().unwrap() as f32;
        cena.chegar(Vec3::new(m(0), m(1), m(2)));
        return;
    }
    if let Some(classe) = p["classe"].as_str() {
        let m = |i: usize| r["marca"][i].as_f64().unwrap() as f32;
        // Cada efeito posto muda a semente do sorteio do seguinte.
        for _ in 0..p["semente"].as_u64().unwrap_or(0) {
            ef.motor.tocar(classe, Vec3::ZERO, glam::Quat::IDENTITY);
        }
        ef.motor.efeitos.clear();
        ef.motor
            .tocar(classe, Vec3::new(m(0), m(1), m(2)), glam::Quat::IDENTITY);
        // Diagnóstico: só um emissor da classe.
        if let Some(so) = p["so"].as_u64()
            && let Some(e) = ef.motor.efeitos.last_mut()
        {
            let mut k = 0;
            e.emissores.retain(|_| {
                k += 1;
                k - 1 == so
            });
        }
        return;
    }
    if p["marca"].as_bool() == Some(true) {
        let m = |i: usize| r["marca"][i].as_f64().unwrap() as f32;
        ef.motor.marcar_destino(Vec3::new(m(0), m(1), m(2)));
        return;
    }
    let msg = &p["msg"];
    let id = msg["id"].as_i64().unwrap_or(0) as i32;
    match msg["op"].as_str() {
        Some("target_ok") => ef.motor.alvo = Some(id),
        Some("addNpc") => ef.receber(
            &Evento::Estado {
                id,
                anormal: msg["abnormal"].as_u64().unwrap_or(0) as u32,
                heroi: false,
            },
            cena,
        ),
        _ => {
            if let Some(e) = Evento::de_json(msg) {
                ef.receber(&e, cena);
            }
        }
    }
}
