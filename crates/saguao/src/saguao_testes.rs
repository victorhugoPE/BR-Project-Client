//! Testes com a placa de verdade (sem tela) e um boneco de um triângulo: memória e entradas ruins.
use super::*;
use contratos::modelo::{Alfa, Material, Modelo, No, Pele, Primitiva};
use contratos::pagina::FasePonteiro;
use criaturas::{Aparencia, Especie, FormatoDeImagem};
use glam::Quat;
use placa::Opcoes;
use std::sync::Arc;

fn placa() -> Placa {
    pollster::block_on(Placa::abrir_sem_tela(Opcoes::default())).unwrap()
}

/// Um triângulo de 1 m de altura, com uma textura própria chamada `textura`.
fn boneco(textura: &str, com_imagem: bool) -> Figura {
    let no = |nome: &str, pai, primitivas, pele| No {
        nome: nome.into(),
        pai,
        posicao: Vec3::ZERO,
        giro: Quat::IDENTITY,
        escala: Vec3::ONE,
        primitivas,
        pele,
    };
    let corpo = Modelo {
        nos: vec![
            no("Bip01", None, vec![], None),
            no("Corpo", None, vec![0], Some(0)),
        ],
        peles: vec![Pele {
            juntas: vec![0],
            inversas: vec![Mat4::IDENTITY],
        }],
        primitivas: vec![Primitiva {
            posicoes: vec![[-0.3, 0.0, 0.0], [0.3, 0.0, 0.0], [0.0, 1.0, 0.0]],
            ossos: vec![[0; 4]; 3],
            pesos: vec![[1.0, 0.0, 0.0, 0.0]; 3],
            material: Some(0),
            ..Primitiva::default()
        }],
        materiais: vec![Material {
            nome: "m".into(),
            textura: Some(textura.into()),
            alfa: Alfa::Opaco,
            dois_lados: true,
            cor: [1.0; 4],
            extras: Default::default(),
        }],
        animacoes: vec![],
    };
    let imagem = Imagem {
        formato: FormatoDeImagem::Rgba8,
        srgb: true,
        largura: 4,
        altura: 4,
        niveis: vec![vec![200; 64]],
    };
    Figura {
        aparencia: aparencia(corpo),
        texturas: com_imagem
            .then(|| (textura.to_owned(), imagem))
            .into_iter()
            .collect(),
    }
}

fn aparencia(corpo: Modelo) -> Aparencia {
    Aparencia {
        clipes: None,
        especie: Especie::Jogador {
            sociais: Default::default(),
            id_modelo: "x".into(),
            postura: "hand".into(),
        },
        corpo: Arc::new(corpo),
        escala: Vec3::ONE,
        esconder: Vec::new(),
        pecas: Vec::new(),
        presos: Vec::new(),
    }
}

fn raca(race: i32) -> Ficha {
    Ficha {
        race,
        criacao: true,
        ..Ficha::default()
    }
}

fn medida(largura: f32, altura: f32, dpr: f32) -> Medida {
    Medida {
        largura,
        altura,
        dpr,
    }
}

fn abrir(s: &mut Saguao, tela: u32, uso: Uso, m: Medida) {
    s.receber(ParaSaguao::TelaNova {
        tela,
        uso,
        medida: m,
    });
}

fn mostrar(s: &mut Saguao, tela: u32, ficha: Option<Ficha>) {
    s.receber(ParaSaguao::Mostrar { tela, ficha });
}

/// Atende os pedidos, cada personagem com a sua textura.
fn atender(s: &mut Saguao) {
    for f in s.pedidos() {
        s.entregar(f, boneco(&format!("pele{}", f.race), true));
    }
}

fn destino(placa: &Placa, (w, h): (u32, u32)) -> wgpu::Texture {
    placa.device.create_texture(&wgpu::TextureDescriptor {
        label: None,
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: placa.formato(),
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
        texture_binding_view_dimension: None,
    })
}

/// Pinta até a tela ficar limpa e confere que a placa não reclamou.
fn pintar(placa: &Placa, s: &mut Saguao, tela: u32) {
    let d = destino(placa, s.tamanho(tela).unwrap());
    let vista = d.create_view(&Default::default());
    for _ in 0..100 {
        s.pintar(placa, tela, &vista);
        if !s.sujas().any(|t| t == tela) {
            break;
        }
    }
    assert!(!s.sujas().any(|t| t == tela), "a tela não terminou");
    placa
        .device
        .poll(wgpu::PollType::wait_indefinitely())
        .unwrap();
    assert_eq!(placa.erro(), None);
}

/// Só a textura branca e o que os pipelines precisam.
fn vazio(s: &Saguao) -> bool {
    s.memoria() == (1, 4)
}

#[test]
fn trocar_de_raca_e_fechar_devolve_a_memoria() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    assert!(vazio(&s));
    let mut depois_de_fechar = Vec::new();
    for _ in 0..3 {
        abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
        for r in [0, 1, 2, 3, 4, 0, 1] {
            mostrar(&mut s, 1, Some(raca(r)));
            atender(&mut s);
            pintar(&placa, &mut s, 1);
        }
        let aberta = s.memoria();
        // Cinco figuras guardadas, cada uma com textura, material, vértices e índices.
        assert!(aberta.0 > 5 * 4, "{aberta:?}");
        s.receber(ParaSaguao::TelaFechada { tela: 1 });
        depois_de_fechar.push(s.memoria());
    }
    assert_eq!(depois_de_fechar, [(1, 4); 3]);
}

#[test]
fn fechar_uma_tela_solta_so_o_que_ela_guardava() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    abrir(&mut s, 2, Uso::Vitrine, medida(300.0, 420.0, 1.0));
    mostrar(&mut s, 2, Some(raca(4)));
    atender(&mut s);
    pintar(&placa, &mut s, 2);
    let so_a_vitrine = s.memoria();
    for r in 0..3 {
        mostrar(&mut s, 1, Some(raca(r)));
        atender(&mut s);
        pintar(&placa, &mut s, 1);
    }
    s.receber(ParaSaguao::TelaFechada { tela: 1 });
    assert_eq!(s.memoria(), so_a_vitrine);
    s.receber(ParaSaguao::TelaFechada { tela: 2 });
    assert!(vazio(&s));
}

#[test]
fn a_reserva_de_figuras_nao_cresce_sem_fim() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    let mut maior = 0;
    for r in 0..3 * GUARDADAS as i32 {
        mostrar(&mut s, 1, Some(raca(r)));
        atender(&mut s);
        pintar(&placa, &mut s, 1);
        maior = maior.max(s.memoria().0);
    }
    // Por figura: textura, material, vértices e índices. Fora delas: branca e os 5 da tela.
    assert!(maior <= 1 + 5 + 4 * (GUARDADAS + 1), "{maior}");
    assert_eq!(s.figuras.len(), GUARDADAS);
    // Sai a mais antiga, não a reserva toda.
    assert!(!s.figuras.contains_key(&raca(0)));
    assert!(
        s.figuras
            .contains_key(&raca(3 * GUARDADAS as i32 - GUARDADAS as i32))
    );
}

#[test]
fn mudar_o_tamanho_troca_o_alvo_sem_acumular() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    pintar(&placa, &mut s, 1);
    let antes = s.memoria().0;
    for w in [640.0, 200.0, 915.0] {
        s.receber(ParaSaguao::TelaTamanho {
            tela: 1,
            medida: medida(w, 412.0, 1.0),
        });
        pintar(&placa, &mut s, 1);
    }
    assert_eq!(s.memoria().0, antes);
}

#[test]
fn retirar_antes_de_carregar_nao_guarda_nada() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    mostrar(&mut s, 1, Some(raca(0)));
    mostrar(&mut s, 1, None);
    s.entregar(raca(0), boneco("a", true));
    pintar(&placa, &mut s, 1);
    assert_eq!(s.contadores(1).0, 0);
    mostrar(&mut s, 1, Some(raca(1)));
    let pedidos = s.pedidos();
    s.receber(ParaSaguao::TelaFechada { tela: 1 });
    s.eventos();
    s.entregar(pedidos[0], boneco("b", true));
    s.falhou(pedidos[0]);
    assert!(s.eventos().is_empty());
    assert!(s.figuras.is_empty() && vazio(&s));
}

#[test]
fn recado_fora_de_ordem_e_ignorado() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    mostrar(&mut s, 9, Some(raca(0)));
    s.receber(ParaSaguao::TelaFechada { tela: 9 });
    s.receber(ParaSaguao::Roda {
        tela: 9,
        delta: 1.0,
    });
    s.entregar(raca(0), boneco("a", true));
    s.falhou(raca(1));
    assert!(s.pedidos().is_empty() && s.eventos().is_empty() && s.figuras.is_empty());
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    for (fase, x) in [(FasePonteiro::Soltou, 1.0), (FasePonteiro::Moveu, 500.0)] {
        s.receber(ParaSaguao::Toque {
            tela: 1,
            fase,
            dedo: 3,
            x,
            y: 0.0,
        });
    }
    assert_eq!(s.telas[&1].palco.giro(), crate::toque::GIRO_DO_PALCO);
}

#[test]
fn tirar_o_personagem_tira_o_nome_da_pagina() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    mostrar(&mut s, 1, Some(raca(0)));
    atender(&mut s);
    s.eventos();
    mostrar(&mut s, 1, None);
    assert_eq!(
        s.eventos(),
        [DoSaguao::Nome {
            tela: 1,
            lugar: None
        }]
    );
}

#[test]
fn item_sem_textura_nao_desenha_e_nao_quebra() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    mostrar(&mut s, 1, Some(raca(0)));
    s.entregar(raca(0), boneco("nao veio", false));
    pintar(&placa, &mut s, 1);
}

#[test]
fn modelo_vazio_usa_a_altura_padrao_do_referencia() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    mostrar(&mut s, 1, Some(raca(0)));
    s.eventos();
    s.entregar(
        raca(0),
        Figura {
            aparencia: aparencia(Modelo::default()),
            texturas: Default::default(),
        },
    );
    pintar(&placa, &mut s, 1);
    let nome = s.eventos().into_iter().find_map(|e| match e {
        DoSaguao::Nome { lugar, .. } => lugar,
        _ => None,
    });
    assert!(
        nome.is_some_and(|n| n.iter().all(|v| v.is_finite())),
        "{nome:?}"
    );
}

#[test]
fn tela_minuscula_de_lado_ou_sem_tamanho() {
    let placa = placa();
    let medidas = [
        medida(0.0, 0.0, 0.0),
        medida(f32::NAN, f32::NAN, f32::NAN),
        medida(-10.0, 5.0, -1.0),
        medida(1.0, 1.0, 1.0),
        medida(412.0, 915.0, 2.625),
        medida(915.0, 120.0, 2.0),
    ];
    for uso in [Uso::Palco, Uso::Vitrine, Uso::Retrato] {
        for m in medidas {
            let mut s = Saguao::novo(&placa, true);
            abrir(&mut s, 1, uso, m);
            mostrar(&mut s, 1, Some(raca(0)));
            atender(&mut s);
            // Pinça e roda numa janela sem altura, e coordenadas que não são números.
            for (fase, dedo, x) in [
                (FasePonteiro::Baixou, 1, 0.0),
                (FasePonteiro::Baixou, 2, 10.0),
                (FasePonteiro::Moveu, 2, 10.0),
                (FasePonteiro::Moveu, 2, f32::NAN),
                (FasePonteiro::Moveu, 1, f32::INFINITY),
            ] {
                s.receber(ParaSaguao::Toque {
                    tela: 1,
                    fase,
                    dedo,
                    x,
                    y: 0.0,
                });
            }
            s.receber(ParaSaguao::Roda {
                tela: 1,
                delta: f32::NAN,
            });
            s.avancar(0.1);
            pintar(&placa, &mut s, 1);
            for e in s.eventos() {
                if let DoSaguao::Nome { lugar: Some(l), .. } = e {
                    assert!(l.iter().all(|v| v.is_finite()), "{uso:?} {m:?} {l:?}");
                }
            }
            let t = &s.telas[&1];
            assert!(t.palco.aproximacao.is_finite() && t.palco.giro().is_finite());
            assert!(t.vitrine.distancia.is_finite() && t.vitrine.giro.is_finite());
        }
    }
}

/// Boneco com três texturas de 1 MB: mais que um passo de envio.
fn pesado(nome: &str) -> Figura {
    let mut f = boneco(nome, false);
    let mut corpo = (*f.aparencia.corpo).clone();
    for i in 0..3 {
        let textura = format!("{nome}{i}");
        let mut primitiva = corpo.primitivas[0].clone();
        primitiva.material = Some(i);
        let mut material = corpo.materiais[0].clone();
        material.textura = Some(textura.clone());
        if i == 0 {
            corpo.primitivas[0] = primitiva;
            corpo.materiais[0] = material;
        } else {
            corpo.primitivas.push(primitiva);
            corpo.materiais.push(material);
            corpo.nos[1].primitivas.push(i);
        }
        f.texturas.insert(
            textura,
            Imagem {
                formato: FormatoDeImagem::Rgba8,
                srgb: true,
                largura: 512,
                altura: 512,
                niveis: vec![vec![200; 512 * 512 * 4]],
            },
        );
    }
    f.aparencia = aparencia(corpo);
    f
}

#[test]
fn figura_grande_sobe_em_passos_e_o_rosto_antigo_espera() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    let com_rosto = |face| Ficha {
        face: Some(face),
        ..raca(0)
    };
    mostrar(&mut s, 1, Some(com_rosto(0)));
    for f in s.pedidos() {
        s.entregar(f, pesado("a"));
    }
    pintar(&placa, &mut s, 1);
    mostrar(&mut s, 1, Some(com_rosto(1)));
    for f in s.pedidos() {
        s.entregar(f, pesado("b"));
    }
    let d = destino(&placa, s.tamanho(1).unwrap());
    let vista = d.create_view(&Default::default());
    for _ in 0..2 {
        s.pintar(&placa, 1, &vista);
        assert!(s.sujas().any(|t| t == 1), "deveria faltar textura");
        assert_eq!(s.telas[&1].desenhada, Some(com_rosto(0)));
    }
    s.pintar(&placa, 1, &vista);
    assert_eq!(s.telas[&1].desenhada, Some(com_rosto(1)));
    assert_eq!(s.contadores(1).0, 3);
    assert!(!s.sujas().any(|t| t == 1));
    assert_eq!(placa.erro(), None);
    s.receber(ParaSaguao::TelaFechada { tela: 1 });
    assert!(vazio(&s));
}

#[test]
fn fechar_no_meio_do_envio_nao_deixa_textura() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    mostrar(&mut s, 1, Some(raca(0)));
    for f in s.pedidos() {
        s.entregar(f, pesado("a"));
    }
    let d = destino(&placa, s.tamanho(1).unwrap());
    s.pintar(&placa, 1, &d.create_view(&Default::default()));
    s.receber(ParaSaguao::TelaFechada { tela: 1 });
    assert!(vazio(&s), "{:?}", s.memoria());
}

fn praca() -> Cenario {
    Cenario {
        olho: [0.0, 0.5, 3.0],
        inclinacao: 0.0,
        tan: 0.4,
        aspecto: 16.0 / 9.0,
        recorte: [1.0, 1.0, 0.5, 0.5],
        sol: [-0.6, 0.7, -0.4],
        tarde: 0.0,
        noite: 0.0,
    }
}

/// A imagem pintada (RGBA) de uma tela.
fn foto(placa: &Placa, s: &mut Saguao, tela: u32) -> (u32, Vec<u8>) {
    let (w, h) = s.tamanho(tela).unwrap();
    let t = placa.device.create_texture(&wgpu::TextureDescriptor {
        label: None,
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: placa.formato(),
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
        texture_binding_view_dimension: None,
    });
    let vista = t.create_view(&Default::default());
    for _ in 0..100 {
        s.pintar(placa, tela, &vista);
        if !s.sujas().any(|t| t == tela) {
            break;
        }
    }
    let linha = (w * 4).next_multiple_of(256);
    let b = placa.device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: u64::from(linha * h),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut e = placa.device.create_command_encoder(&Default::default());
    e.copy_texture_to_buffer(
        t.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &b,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(linha),
                rows_per_image: None,
            },
        },
        t.size(),
    );
    placa.queue.submit([e.finish()]);
    b.slice(..).map_async(wgpu::MapMode::Read, |r| r.unwrap());
    placa
        .device
        .poll(wgpu::PollType::wait_indefinitely())
        .unwrap();
    assert_eq!(placa.erro(), None);
    let bruto = b.slice(..).get_mapped_range().unwrap().to_vec();
    let rgba = bruto
        .chunks(linha as usize)
        .flat_map(|l| l[..w as usize * 4].to_vec())
        .collect();
    (w, rgba)
}

#[test]
fn na_paisagem_ele_faz_sombra_para_longe_do_sol_e_nao_ha_losango() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    s.receber(ParaSaguao::Cenario {
        tela: 1,
        cenario: Some(praca()),
    });
    mostrar(&mut s, 1, Some(raca(0)));
    atender(&mut s);
    let (w, img) = foto(&placa, &mut s, 1);
    // Sombra: escura e meio transparente, no chão. Sol à esquerda: ela cai à direita dos pés.
    let c = camera::cenario(&praca()).unwrap();
    let alfa = |p: Vec3| {
        let [x, y] = c.na_tela(p, 320.0, 180.0);
        img[(y as usize * w as usize + x as usize) * 4 + 3]
    };
    let direita = alfa(Vec3::new(0.62, 0.0, 0.42));
    let esquerda = alfa(Vec3::new(-0.75, 0.0, 0.3));
    assert!((40..200).contains(&direita), "sombra: {direita}");
    assert_eq!(esquerda, 0, "nada do lado do sol");
}

#[test]
fn cenario_ruim_nao_apaga_o_bom_e_o_nome_segue_a_camera() {
    let placa = placa();
    let mut s = Saguao::novo(&placa, false);
    abrir(&mut s, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    mostrar(&mut s, 1, Some(raca(0)));
    atender(&mut s);
    pintar(&placa, &mut s, 1);
    s.eventos();
    let mandar = |s: &mut Saguao, recorte| {
        s.receber(ParaSaguao::Cenario {
            tela: 1,
            cenario: Some(Cenario { recorte, ..praca() }),
        });
        s.eventos()
    };
    let lugar = |e: Vec<DoSaguao>| match e.as_slice() {
        [DoSaguao::Nome { lugar, .. }] => *lugar,
        _ => None,
    };
    let inteira = lugar(mandar(&mut s, [1.0, 1.0, 0.5, 0.5])).unwrap();
    let perto = lugar(mandar(&mut s, [0.5, 0.5, 0.5, 0.4])).unwrap();
    assert!((inteira[0] - perto[0]).abs() < 0.5 && inteira[1] != perto[1]);
    assert!(mandar(&mut s, [0.0, 0.5, 0.5, 0.4]).is_empty());
    pintar(&placa, &mut s, 1);
}

#[test]
fn a_placa_cai_e_o_personagem_volta_com_a_mesma_camera() {
    let placa = placa();
    let mut velho = Saguao::novo(&placa, false);
    abrir(&mut velho, 1, Uso::Palco, medida(320.0, 180.0, 1.0));
    velho.receber(ParaSaguao::Cenario {
        tela: 1,
        cenario: Some(praca()),
    });
    mostrar(&mut velho, 1, Some(raca(0)));
    atender(&mut velho);
    let (_, antes) = foto(&placa, &mut velho, 1);
    velho.eventos();

    velho.avisar_queda();
    assert!(matches!(
        velho.eventos().as_slice(),
        [DoSaguao::Palco {
            tela: 1,
            situacao: Situacao::Carregando
        }]
    ));
    let mut novo = Saguao::novo(&placa, false);
    novo.herdar(velho);
    atender(&mut novo);
    let (_, depois) = foto(&placa, &mut novo, 1);
    assert!(antes == depois, "a imagem tem de ser a mesma");
}
