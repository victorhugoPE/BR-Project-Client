//! Separa as luzes e chamas extraídas (`ferramentas/extrair_luzes.py`) em de dentro e de fora:
//! dentro é quem tem teto acima a mais de 1,8 m e parede em pelo menos 6 das 8 direções.
use crate::Res;
use crate::carga::DadosDoJogo;
use contratos::medidas::l2_para_cena;
use glam::Vec3;
use mundo::{Mundo, Nivel};
use placa::{Opcoes, Placa};
use serde_json::{Value, json};

fn dentro(mundo: &Mundo, p: Vec3) -> bool {
    // Os raios saem afastados, para não baterem no próprio lampião.
    let teto = mundo.trace(p + Vec3::Y * 1.8, Vec3::Y, 14.0).is_some();
    let paredes = (0..8)
        .filter(|i| {
            let a = *i as f32 * std::f32::consts::FRAC_PI_4 + 0.2;
            let d = Vec3::new(a.cos(), 0.0, a.sin());
            mundo.trace(p + d * 1.5, d, 10.0).is_some()
        })
        .count();
    teto && paredes >= 6
}

pub fn rodar(mapas: &[String]) -> Res<()> {
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 1 }))?;
    let do_jogo = DadosDoJogo::abrir(crate::apoio::DADOS.into(), false)?;
    for mapa in mapas {
        let dados: Value =
            serde_json::from_slice(&std::fs::read(format!("saida/luzes/{mapa}.json"))?)?;
        let mut mundo = Mundo::novo(&placa, Nivel::Computador);
        do_jogo.mapa(&placa, &mut mundo, mapa, [0.0, 0.0], 12.0)?;
        mundo.enviar_tudo(&placa);
        let mut saida = serde_json::Map::new();
        for lista in ["luzes", "chamas"] {
            let itens: Vec<Value> = dados[lista]
                .as_array()
                .into_iter()
                .flatten()
                .map(|item| {
                    let v = |i: usize| item["pos"][i].as_f64().unwrap_or(0.0) as f32;
                    let d = dentro(&mundo, l2_para_cena(v(0), v(1), v(2)));
                    let mut item = item.clone();
                    item["dentro"] = json!(d);
                    item
                })
                .collect();
            let horario = |v: &Value| v["LightOnTime"] != v["LightOffTime"];
            let n = |dentro: bool, com: bool| {
                itens
                    .iter()
                    .filter(|v| v["dentro"] == dentro && (lista != "luzes" || horario(v) == com))
                    .count()
            };
            if lista == "luzes" {
                println!(
                    "{mapa} luzes: dentro {} com horário e {} fixas; fora {} com horário e {} fixas",
                    n(true, true),
                    n(true, false),
                    n(false, true),
                    n(false, false)
                );
            } else {
                println!(
                    "{mapa} chamas: dentro {}, fora {}",
                    n(true, false),
                    n(false, false)
                );
            }
            saida.insert(lista.into(), Value::Array(itens));
        }
        std::fs::write(
            format!("saida/luzes/{mapa}.classes.json"),
            serde_json::to_vec(&saida)?,
        )?;
    }
    Ok(())
}
