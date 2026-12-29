//! Junta tudo: o laço do jogo, a carga dos mapas e o desenho.
pub mod aparelho;
pub mod audio;
pub mod carga;
pub mod cena_fx;
pub mod coisas;
pub mod converte;
pub mod demo;
pub mod desenho;
pub mod estado;
pub mod fio;
pub mod fluxo;
pub mod medidor;
pub mod npcs;
pub mod nucleo;
pub mod opcoes;
pub mod perf;
pub mod povo;
pub mod relogio;
pub mod resolucao;
pub mod ritmo;
pub mod ser;
#[cfg(target_arch = "wasm32")]
mod web;

/// Masmorra: o `floorY` do cliente anterior (`terrain.js` `_detectInterior`), a altura (L2) do objeto mais
/// cercado de outros; com poucos objetos, o 6º centil das alturas.
#[must_use]
pub fn piso_de_masmorra(cena: &arquivos::leitores::cena::Cena) -> Option<f64> {
    const VIZINHO_UU: f32 = 1500.0;
    const POUCOS: usize = 20;
    if !cena.interior {
        return None;
    }
    let objetos: Vec<[f32; 3]> = cena
        .props
        .iter()
        .filter(|p| p.gltf.is_some())
        .filter_map(|p| p.position)
        .collect();
    let z = if objetos.len() < POUCOS {
        let mut alturas: Vec<f32> = objetos.iter().map(|p| p[2]).collect();
        alturas.sort_by(f32::total_cmp);
        alturas
            .get(alturas.len() * 6 / 100)
            .copied()
            .unwrap_or(cena.origin[2])
    } else {
        let vizinhos = |a: &[f32; 3]| {
            let perto = |b: &&[f32; 3]| {
                (b[0] - a[0]).abs() < VIZINHO_UU && (b[1] - a[1]).abs() < VIZINHO_UU
            };
            objetos.iter().filter(perto).count()
        };
        // No empate vale o primeiro, como no cliente anterior.
        let mut melhor = (0, cena.origin[2]);
        for a in &objetos {
            let n = vizinhos(a);
            if n > melhor.0 {
                melhor = (n, a[2]);
            }
        }
        melhor.1
    };
    Some(f64::from(z))
}
pub mod zona;

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes_do_piso {
    use super::*;

    #[test]
    fn o_piso_e_o_do_objeto_mais_cercado() {
        // 12 juntos a -6271 e 15 espalhados, na mesma altura entre si, a -6608.
        let objeto = |x: i32, z: i32| format!(r#"{{"gltf":"a.gltf","position":[{x},0,{z}]}}"#);
        let props: Vec<String> = (0..12)
            .map(|i| objeto(i * 100, -6271))
            .chain((0..15).map(|i| objeto(20_000 + i * 4000, -6608)))
            .collect();
        let json = format!(
            r#"{{"tile":"21_25","interior":true,"props":[{}]}}"#,
            props.join(",")
        );
        let cena = arquivos::leitores::cena::Cena::ler("c", json.as_bytes()).unwrap();
        assert_eq!(piso_de_masmorra(&cena), Some(-6271.0));
    }
}
