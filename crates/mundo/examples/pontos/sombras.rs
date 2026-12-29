//! Medidas da sombra no tempo: `--tique` (o sol anda, a câmera não) e `--andar` (o personagem
//! atravessa sol e sombra).
use crate::{gravar, seres::Seres};
use glam::Vec3;
use mundo::Mundo;
use placa::{Camera, Placa, Quadro, Qualidade, wgpu};
use std::error::Error;
use std::time::Instant;

type Res = Result<(), Box<dyn Error>>;

/// Quadros de `--tique`: 12 s de jogo, dez degraus do sol.
const QUADROS: u32 = 720;
/// Os primeiros só assentam os mapas.
const ASSENTAR: u32 = 60;
/// Um dia de jogo anda seis vezes mais depressa.
const HORAS_POR_QUADRO: f32 = 6.0 / 3600.0 / 60.0;

/// Quanto a imagem muda de um quadro para o outro. Grava `quadro soma mudou_3 mudou_10` por linha
/// e escreve o pior quadro.
pub fn tique(
    placa: &Placa,
    quadro: &mut Quadro,
    mundo: &mut Mundo,
    (camera, hora): (&Camera, f32),
    (l, a): (u32, u32),
    q: Qualidade,
    saida: &str,
) -> Res {
    let mut antes: Option<Vec<u8>> = None;
    let mut linhas = String::new();
    let mut pior = [0u64; 3];
    let mut total = 0;
    for i in 0..QUADROS {
        mundo.hora(hora + i as f32 * HORAS_POR_QUADRO);
        quadro.sombra = mundo.sombra(q);
        let px = quadro.fotografar(placa, l, a, camera, &mut [&mut *mundo])?;
        if let Some(b) = antes.filter(|_| i >= ASSENTAR) {
            let mut n = [0u64; 3];
            for k in (1..px.len()).step_by(4) {
                let d = px[k].abs_diff(b[k]);
                n[0] += u64::from(d);
                n[1] += u64::from(d >= 3);
                n[2] += u64::from(d >= 10);
            }
            linhas += &format!("{i} {} {} {}\n", n[0], n[1], n[2]);
            pior = std::array::from_fn(|k| pior[k].max(n[k]));
            total += n[0];
        }
        if i == ASSENTAR || i == QUADROS - 1 {
            gravar(&format!("{saida}-t{i}.png"), l, a, &px)?;
        }
        antes = Some(px);
    }
    std::fs::write(format!("{saida}-tique.txt"), linhas)?;
    println!(
        "tique {q:?} {:?}: pior quadro soma {}, pontos com 3 ou mais {}, com 10 ou mais {}; soma de todos {total}",
        quadro.tique, pior[0], pior[1], pior[2]
    );
    Ok(())
}

/// O personagem corre com a câmera atrás; grava com ele e só o mundo.
pub fn andar(
    placa: &Placa,
    quadro: &mut Quadro,
    mundo: &mut Mundo,
    s: &mut Seres,
    (posicao, alvo, base): (Vec3, Vec3, &Camera),
    (l, a): (u32, u32),
    (q, quantos, saida): (Qualidade, u32, &str),
) -> Res {
    let inicio = s.pes();
    let abertura = 2.0 * (1.0 / base.vista_projecao.y_axis.length()).atan();
    for i in 0..quantos {
        let pes = s.correr(mundo, 1.0 / 60.0);
        mundo.foco(pes);
        let andou = pes - inicio;
        let camera = Camera::olhando(
            posicao + andou,
            alvo + andou,
            abertura,
            l as f32 / a as f32,
            0.1,
            base.tempo,
        );
        quadro.sombra = mundo.sombra(q);
        s.deitar_manchas(mundo, 1.0 / 60.0);
        s.atualizar(&camera, 1.0 / 60.0);
        let com = quadro.fotografar(placa, l, a, &camera, &mut [&mut *mundo, &mut s.criaturas])?;
        if i % 4 == 0 {
            let sem = quadro.fotografar(placa, l, a, &camera, &mut [&mut *mundo])?;
            gravar(&format!("{saida}-a{i:03}-com.png"), l, a, &com)?;
            gravar(&format!("{saida}-a{i:03}-sem.png"), l, a, &sem)?;
        }
    }
    s.voltar(inicio);
    mundo.foco(inicio);
    Ok(())
}

/// Custo do quadro com o sol andando e o personagem correndo: medianas de (placa, espera da placa).
/// Rode com e sem `--sem-passagem`, alternando.
pub fn custo(
    placa: &Placa,
    quadro: &mut Quadro,
    mundo: &mut Mundo,
    s: &mut Seres,
    (camera, hora): (&Camera, f32),
    (l, a): (u32, u32),
    q: Qualidade,
) -> Res {
    let alvo = placa.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("custo"),
        size: wgpu::Extent3d {
            width: l,
            height: a,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: placa.formato(),
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[placa.formato().remove_srgb_suffix()],
        texture_binding_view_dimension: None,
    });
    let vista = alvo.create_view(&Default::default());
    let inicio = s.pes();
    let mut medidas = [Vec::new(), Vec::new()];
    for i in 0..480 {
        if i % 240 == 0 {
            s.voltar(inicio);
        }
        mundo.hora(hora + i as f32 * HORAS_POR_QUADRO);
        // `correr` anda a 5 m/s; um jogador, a uns 2.
        mundo.foco(s.correr(mundo, 0.4 / 60.0));
        quadro.sombra = mundo.sombra(q);
        s.atualizar(camera, 1.0 / 60.0);
        let t = Instant::now();
        let partes: &mut [&mut dyn placa::Parte] = &mut [&mut *mundo, &mut s.criaturas];
        quadro.desenhar(placa, &vista, (l, a), camera, partes);
        placa.device.poll(wgpu::PollType::wait_indefinitely())?;
        if i >= ASSENTAR {
            medidas[0].extend(quadro.ms_gpu().map(f64::from));
            medidas[1].push(t.elapsed().as_secs_f64() * 1000.0);
        }
    }
    // Um quinto dos quadros é mais rápido que isto: a máquina dividida pesa menos que na mediana.
    let quinto = medidas.map(|mut v| {
        v.sort_by(f64::total_cmp);
        [v.len() / 5, v.len() / 2].map(|i| v.get(i).copied().unwrap_or(0.0))
    });
    println!(
        "custo {l}x{a} {q:?} passagem {}: (quinto, mediana) placa {:.2?} ms, quadro {:.2?} ms, {:.0} MB",
        placa.passagem_da_sombra(),
        quinto[0],
        quinto[1],
        quadro.bytes_das_sombras() as f64 / 1e6
    );
    s.voltar(inicio);
    mundo.foco(inicio);
    Ok(())
}
