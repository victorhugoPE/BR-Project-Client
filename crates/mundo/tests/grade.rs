//! A grade do raio contra a busca linear, nos arquivos do cliente anterior (porta 8552):
//! `cargo test --release -p mundo --test grade -- --ignored --nocapture`
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
#[allow(dead_code)]
#[path = "../examples/pontos/carga.rs"]
mod carga;

use carga::DadosDoJogo;
use glam::Vec3;
use mundo::{Mundo, Nivel};
use placa::{Opcoes, Placa};
use std::time::Instant;

/// Sorteio repetível, de 0 a 1.
struct Sorteio(u32);

impl Sorteio {
    fn um(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        (self.0 >> 8) as f32 / (1u32 << 24) as f32
    }

    fn entre(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.um()
    }
}

#[test]
#[ignore = "usa a placa de vídeo e os arquivos do cliente anterior"]
fn a_grade_acha_o_mesmo_que_a_busca_linear() {
    let raiz = concat!(env!("CARGO_MANIFEST_DIR"), "/../../dados-do-jogo");
    let do_jogo = DadosDoJogo::abrir(raiz.into(), true).unwrap();
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })).unwrap();
    // (nome, mapa, centro L2): Giran, Elven e uma masmorra.
    let lugares = [
        ("Giran", "22_22", [83_400.0, 147_900.0, -3400.0]),
        ("Elven", "21_19", [46_588.0, 60_503.0, -3540.0]),
        ("masmorra", "21_25", [f32::NAN; 3]),
    ];
    for (nome, tile, centro) in lugares {
        let mut mundo = Mundo::novo(&placa, Nivel::Celular);
        // Sem ponto conhecido na masmorra: o meio do mapa.
        let meio = |eixo: usize, base: f32| {
            let n: f32 = tile.split('_').nth(eixo).unwrap().parse().unwrap();
            (n - base) * 32_768.0 + 16_384.0
        };
        let [lx, ly, lz] = if centro[0].is_nan() {
            [meio(0, 20.0), meio(1, 18.0), -6271.0]
        } else {
            centro
        };
        do_jogo
            .mapa(&placa, &mut mundo, tile, [lx, ly], 12.0)
            .unwrap();
        mundo.enviar_tudo(&placa);
        let (cx, cy, cz) = (lx / 100.0, lz / 100.0, -ly / 100.0);
        let mut s = Sorteio(0x9e37_79b9);
        let (mut iguais, mut acertos) = (0, 0);
        for i in 0..6000 {
            let largo = if i % 3 == 0 { 150.0 } else { 40.0 };
            let de = Vec3::new(
                cx + s.entre(-largo, largo),
                cy + s.entre(-4.0, 14.0),
                cz + s.entre(-largo, largo),
            );
            let (dir, alcance) = match i % 4 {
                // Altura do chão, câmera e visão.
                0 | 1 => (Vec3::NEG_Y, s.entre(2.0, 40.0)),
                2 => (
                    Vec3::new(s.entre(-1.0, 1.0), s.entre(-0.8, 0.2), s.entre(-1.0, 1.0))
                        .normalize(),
                    s.entre(1.0, 25.0),
                ),
                _ => (
                    Vec3::new(s.entre(-1.0, 1.0), s.entre(-0.1, 0.1), s.entre(-1.0, 1.0))
                        .normalize(),
                    s.entre(20.0, 200.0),
                ),
            };
            let com = mundo.trace(de, dir, alcance);
            let sem = mundo.trace_sem_grade(de, dir, alcance);
            assert_eq!(
                com, sem,
                "{nome}: raio {i} de {de} para {dir} até {alcance}"
            );
            iguais += 1;
            acertos += usize::from(com.is_some());
        }
        // 60 seres andando em volta do centro: a consulta de altura de um quadro.
        let seres: Vec<Vec3> = (0..60)
            .map(|_| {
                let x = cx + s.entre(-20.0, 20.0);
                let z = cz + s.entre(-20.0, 20.0);
                Vec3::new(x, mundo.altura_em(x, z).unwrap_or(cy), z)
            })
            .collect();
        let quadro = |linear: bool| {
            let inicio = Instant::now();
            for q in 0..100 {
                for p in &seres {
                    let de = *p + Vec3::new(q as f32 * 0.04, 0.6, 0.0);
                    std::hint::black_box(mundo.altura_em(de.x, de.z));
                    std::hint::black_box(if linear {
                        mundo.trace_sem_grade(de, Vec3::NEG_Y, 4.6)
                    } else {
                        mundo.trace(de, Vec3::NEG_Y, 4.6)
                    });
                }
            }
            inicio.elapsed().as_secs_f64() * 1000.0 / 100.0
        };
        let (antes, depois) = (quadro(true), quadro(false));
        println!(
            "{nome} ({tile}): {iguais} raios iguais, {acertos} com toque; 60 seres: {antes:.3} ms linear, {depois:.3} ms grade"
        );
        assert!(acertos > 100, "{nome}: os raios não acertam nada");
    }
}
