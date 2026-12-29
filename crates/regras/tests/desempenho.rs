//! 200 seres andando, atacando e perseguindo: custo do passo e alocações por quadro.
//!   cargo test -p regras --release --test desempenho -- --ignored --nocapture
mod comum;

use comum::*;
use regras::Jogo;
use std::time::Instant;

#[test]
#[ignore = "medida de tempo"]
fn passo_de_200_seres() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    for i in 0..200 {
        npc(&mut j, 100 + i, 200 + (i % 20) * 60, (i / 20) * 60 - 300);
    }
    let mut t = correr(&mut j, 0.0, 0.5);
    let (mut total, quadros) = (0.0, 3000);
    for q in 0..quadros {
        if q % 120 == 0 {
            for i in 0..200 {
                let x = 200 + (i % 20) * 60 + if (q / 120) % 2 == 0 { 300 } else { 0 };
                let texto = if i % 4 == 0 {
                    format!(
                        r#"{{"op":"moveToPawn","id":{},"targetId":1,"distance":40}}"#,
                        100 + i
                    )
                } else {
                    format!(
                        r#"{{"op":"move","id":{},"tx":{x},"ty":{},"tz":0}}"#,
                        100 + i,
                        (i / 20) * 60 - 300
                    )
                };
                receber(&mut j, &texto, t);
            }
        }
        t += 1.0 / 60.0;
        let antes = Instant::now();
        j.passo(1.0 / 60.0, t, &Plano);
        total += antes.elapsed().as_secs_f64();
    }
    assert_eq!(j.seres().len(), 201);
    println!(
        "200 seres: {:.1} us por passo",
        total / f64::from(quadros) * 1e6
    );
}

#[test]
#[ignore = "medida de tempo"]
fn passo_de_200_jogadores_andando() {
    let mut j = Jogo::novo();
    entrar(&mut j);
    let mandar = |j: &mut Jogo, i: i32, x: i32, t: f64| {
        let y = (i / 20) * 60 - 300;
        let texto = format!(
            r#"{{"op":"move","id":{},"tx":{x},"ty":{y},"tz":0}}"#,
            100 + i
        );
        receber(j, &texto, t);
    };
    for i in 0..200 {
        let (x, y) = (200 + (i % 20) * 60, (i / 20) * 60 - 300);
        let texto = format!(
            r#"{{"op":"addPlayer","id":{},"name":"p{i}","x":{x},"y":{y},"z":0}}"#,
            100 + i
        );
        receber(&mut j, &texto, 0.0);
    }
    let mut t = correr(&mut j, 0.0, 0.5);
    let (mut total, quadros) = (0.0, 3000);
    for q in 0..quadros {
        if q % 120 == 0 {
            for i in 0..200 {
                let lado = if (q / 120) % 2 == 0 { 500 } else { 0 };
                mandar(&mut j, i, 200 + (i % 20) * 60 + lado, t);
            }
        }
        t += 1.0 / 60.0;
        let antes = Instant::now();
        j.passo(1.0 / 60.0, t, &Plano);
        total += antes.elapsed().as_secs_f64();
    }
    println!(
        "200 seres jogadores: {:.1} us por passo",
        total / f64::from(quadros) * 1e6
    );
}
