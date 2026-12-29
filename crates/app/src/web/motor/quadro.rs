//! Um quadro do `requestAnimationFrame`: no máximo 60 desenhados por segundo.
use super::{
    COMPASSO, ERRO_AVISADO, ESTADO, GRAFICOS, MEDIDA, NUCLEO, PEDIDO, PISO, REMONTADAS, RESOLUCAO,
    agendar, carga, despachar, enviar, enviar_texto, erro_para_recado, magia, remontar, saguao,
    segundos, trocar_modo,
};
use crate::converte;
use crate::perf::Chaves;
use contratos::pagina::DoMotor;
use criaturas::NomesVisiveis;
use placa::ErroPlaca;

const PERTO_M: f32 = 0.1;

pub(super) fn quadro(instante: f64) {
    PEDIDO.set(None);
    let estado = ESTADO.get();
    if !estado.visivel {
        return;
    }
    // Intervalo entre chamadas do navegador: é o que mostra um engasgo.
    let intervalo = COMPASSO.with_borrow_mut(|c| {
        let antes = c.ultimo_raf.replace(instante);
        antes.map(|a| instante - a)
    });
    if let Some(ms) = intervalo {
        carga::maior_quadro(ms);
    }
    if GRAFICOS.with_borrow(|g| g.as_ref().is_some_and(|g| g.placa.perdida())) {
        enviar(&DoMotor::PlacaCaiu);
        remontar();
        return;
    }
    let celular = super::super::celular();
    if GRAFICOS.with_borrow(|g| {
        g.as_ref().is_some_and(|g| {
            g.placa.saida_srgb() != crate::opcoes::pede_srgb(celular)
                || g.placa.passagem_da_sombra() != crate::opcoes::pede_passagem_da_sombra(celular)
        })
    }) {
        trocar_modo();
        return;
    }
    // cliente anterior: só o celular tem teto de quadros.
    let com_teto = super::super::celular() || crate::ritmo::TETO_NO_COMPUTADOR > 0;
    if com_teto && !COMPASSO.with_borrow_mut(|c| c.ritmo.desenhar(instante)) {
        agendar();
        return;
    }
    let comeco = super::super::agora_ms();
    let agora = segundos();
    let dt = COMPASSO.with_borrow_mut(|c| {
        let antes = c.ultimo_passo.replace(agora);
        antes.map_or(0.0, |a| (agora - a) as f32)
    });
    NUCLEO.with_borrow_mut(|n| {
        let Some(n) = n else { return };
        n.rede(agora, true);
        GRAFICOS.with_borrow(|g| {
            if let Some(g) = g {
                n.passo(dt, agora, &g.desenho);
            }
        });
    });
    despachar();
    // Prédios: quando a hora muda de faixa, a luz gravada dela ainda precisa chegar.
    let luzes = GRAFICOS.with_borrow_mut(|g| {
        g.as_mut()
            .map(|g| {
                g.desenho.mundo.piso(PISO.get());
                g.desenho.luzes_faltando()
            })
            .unwrap_or_default()
    });
    for (tile, folhas, variante) in luzes {
        carga::pedir_a_carga(crate::carga::Pedido::LuzGravada {
            tile,
            folhas,
            variante,
        });
    }
    saguao::quadro(dt);
    let inicio = segundos();
    let chaves = MEDIDA.with_borrow(|m| m.as_ref().map(|m| m.0).unwrap_or_default());
    let mut render = 0.0;
    let voltando = COMPASSO.with_borrow_mut(|c| std::mem::take(&mut c.voltando));
    let (desenhado, camera) = desenhar(agora, dt, voltando, chaves, &mut render);
    let recado = match desenhado {
        Ok(true) => {
            // A cortina só sai com o mundo e as texturas dos seres na placa.
            let completo = GRAFICOS.with_borrow_mut(|g| {
                g.as_mut()
                    .is_some_and(|g| g.desenho.completo() && g.criaturas.texturas_esperando() == 0)
            });
            NUCLEO.with_borrow_mut(|n| {
                if let Some(n) = n
                    && (completo || n.fluxo.vencida(agora))
                {
                    n.quadro_desenhado();
                }
            });
            despachar();
            GRAFICOS.with_borrow_mut(|g| {
                g.as_mut().and_then(|g| {
                    let cpu = (segundos() - inicio) * 1000.0;
                    g.medidor.quadro(instante, cpu, g.quadro.ms_gpu())
                })
            })
        }
        Ok(false) => None,
        Err(e) => Some(erro_para_recado(&e)),
    };
    if let Some(camera) = camera {
        let carregando = NUCLEO.with_borrow(|n| n.as_ref().is_some_and(|n| n.fluxo.carregando()));
        let mexeu = COMPASSO.with_borrow_mut(|c| c.ultima_camera.replace(camera) != Some(camera));
        RESOLUCAO.with_borrow_mut(|r| r.quadro(instante, carregando, mexeu));
    }
    if let Some(recado) = recado {
        // Meio segundo desenhando bem: uma perda futura conta do zero.
        if matches!(recado, DoMotor::Quadros { .. }) {
            REMONTADAS.set(0);
            ERRO_AVISADO.set(false);
            enviar(&recado);
        } else if !matches!(recado, DoMotor::Erro { .. }) || !ERRO_AVISADO.replace(true) {
            enviar(&recado);
        }
    }
    medir(instante, super::super::agora_ms() - comeco, render);
    // Um erro não para o laço: se a placa se perdeu, o próximo quadro remonta.
    agendar();
}

type Desenhado = (Result<bool, ErroPlaca>, Option<contratos::cena::Camera>);

/// A câmera da placa para a das regras.
fn camera_da_placa(c: contratos::cena::Camera, aspecto: f32, agora: f64) -> placa::Camera {
    placa::Camera::olhando(c.olho, c.alvo, c.abertura, aspecto, PERTO_M, agora as f32)
}

/// `?perf=1`: a cada 2 s os tempos e o que está em cena vão à página, que monta a linha.
fn medir(instante: f64, cpu: f64, render: f64) {
    let gpu = GRAFICOS.with_borrow(|g| g.as_ref().and_then(|g| g.quadro.ms_gpu()));
    let Some(tempos) = MEDIDA.with_borrow_mut(|m| {
        m.as_mut()
            .and_then(|(_, j)| j.quadro(instante, cpu, render, gpu))
    }) else {
        return;
    };
    let mut recado = serde_json::json!({ "tipo": "perf", "tempos": tempos });
    NUCLEO.with_borrow(|n| {
        GRAFICOS.with_borrow(|g| {
            let (Some(n), Some(g)) = (n.as_ref(), g.as_ref()) else {
                return;
            };
            let (largura, altura) = g.placa.tamanho();
            let eu = n.jogo.eu();
            recado["cena"] = serde_json::json!({
                "tile": n.jogo.mapa(),
                "x": eu.as_ref().map(|e| e.x),
                "y": eu.as_ref().map(|e| e.y),
                "z": eu.as_ref().map(|e| e.z),
                "entities": n.jogo.seres().len(),
                "point_lights": g.desenho.mundo.luzes_locais().pontos().len(),
                "canvas_w": largura,
                "canvas_h": altura,
                "escala": RESOLUCAO.with_borrow(|r| r.escala),
                "autofarm": n.jogo.autofarm(),
            });
        });
    });
    enviar_texto(&recado.to_string());
}

fn desenhar(agora: f64, dt: f32, voltando: bool, chaves: Chaves, render: &mut f64) -> Desenhado {
    let estado = ESTADO.get();
    let escala = RESOLUCAO.with_borrow(|r| r.escala) * chaves.escala.unwrap_or(1.0);
    let largura = ((estado.largura as f32 * escala).round() as u32).max(1);
    let altura = ((estado.altura as f32 * escala).round() as u32).max(1);
    // A página manda o quadro já no teto de resolução do aparelho, e quanto ele vale por ponto.
    let dpr = estado
        .dpr
        .unwrap_or(if super::super::celular() { 1.4 } else { 1.25 });
    let aspecto = estado.largura as f32 / estado.altura as f32;
    if let Some(c) = NUCLEO.with_borrow(|n| n.as_ref().map(|n| n.jogo.camera())) {
        magia::avancar(
            dt,
            voltando,
            &camera_da_placa(c, aspecto, agora),
            &magia::Tela {
                largura: largura as f32,
                altura: altura as f32,
                escala: dpr * escala,
            },
        );
    }
    NUCLEO.with_borrow(|n| {
        GRAFICOS.with_borrow_mut(|g| {
            let (Some(n), Some(g)) = (n.as_ref(), g.as_mut()) else {
                return (Ok(false), None);
            };
            if g.placa.tamanho() != (largura, altura) {
                g.placa.redimensionar(largura, altura);
            }
            let c = n.jogo.camera();
            let camera = camera_da_placa(c, aspecto, agora);
            g.criaturas.definir_tela(criaturas::Tela {
                largura: largura as f32,
                altura: altura as f32,
                dpr: dpr * escala,
            });
            g.criaturas.definir_alvo(n.jogo.alvo());
            g.criaturas.definir_nomes_visiveis(NomesVisiveis {
                itens: n.alt && !super::super::celular(),
                ..NomesVisiveis::default()
            });
            if let Some(eu) = n.jogo.meu_id().and_then(|id| n.jogo.corpo(id)) {
                g.desenho.mundo.foco(eu.pos.as_vec3());
            }
            g.desenho.mundo.hora(n.hora);
            g.desenho.mundo.tipo_de_ceu(n.tipo_de_ceu());
            g.desenho.mundo.sol_vermelho(n.sol_vermelho(agora));
            g.desenho.mundo.cidade(n.jogo.em_paz());
            g.criaturas
                .definir_luz(converte::luz(g.desenho.mundo.luz()));
            // Ponto único das luzes pontuais dos seres: tocha, braseiros e lampiões do mundo.
            let locais = g.desenho.mundo.luzes_locais();
            let (pontuais, quantas) = converte::pontuais(locais.pontos());
            g.criaturas.definir_luzes(&pontuais[..quantas]);
            g.criaturas
                .definir_destaque(n.destaque.filter(|_| !super::super::celular()));
            if !chaves.sem_seres {
                let desenho = &g.desenho;
                g.criaturas
                    .deitar_manchas(dt, |p| n.jogo.chao_sob(p, desenho));
                g.criaturas.atualizar(n.jogo.seres(), &camera, dt);
            }
            crate::opcoes::aplicar(&mut g.quadro, &mut g.desenho.mundo, super::super::celular());
            if chaves.sem_sombras {
                g.quadro.sombra = g.desenho.mundo.sombra(placa::Qualidade::Desligada);
            }
            if chaves.sem_piso_novo {
                g.desenho.mundo.piso(mundo::chao::Piso::Atual);
            }
            if chaves.sem_grama {
                g.desenho.mundo.mostrar_grama(false);
            }
            g.desenho.mundo.ocultar = mundo::Ocultar {
                objetos: chaves.sem_objetos,
                chao: chaves.sem_chao,
                ceu: chaves.sem_ceu,
                luzes: chaves.sem_luzes,
                agua: chaves.sem_agua,
                vizinhos_de: n
                    .fluxo
                    .centro()
                    .filter(|_| chaves.sem_vizinhos)
                    .map(str::to_owned),
            };
            g.criaturas.ocultar_sombras(chaves.sem_sombras);
            if chaves.sem_desenho {
                return (Ok(true), Some(c));
            }
            let mut partes: Vec<&mut dyn placa::Parte> = vec![&mut g.desenho.mundo];
            if !chaves.sem_seres {
                partes.push(&mut g.criaturas);
            }
            if !chaves.sem_efeitos {
                partes.push(&mut g.efeitos);
            }
            let antes = super::super::agora_ms();
            let r = g.quadro.na_tela(&mut g.placa, &camera, &mut partes);
            *render = super::super::agora_ms() - antes;
            if let Some(texto) = g.placa.erro() {
                return (Err(ErroPlaca::Tela(texto)), None);
            }
            (r, Some(c))
        })
    })
}
