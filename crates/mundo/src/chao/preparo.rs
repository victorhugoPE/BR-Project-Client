//! A parte pesada do chão, sem placa de vídeo (pode rodar no segundo Worker): grade, geometria,
//! camadas com peso em cada pedaço, pilhas de textura e páginas de pesos já com os níveis.
use super::escalas::originais;
use super::malha::{self, Geometria};
use super::mistura::{Conjunto, MAXIMO_DE_CAMADAS, Mistura};
use super::superficie::Superficie;
use crate::entrada::{Anel, Camada, Chao, Formato, Imagem, Terreno, Texturas};
use crate::textura::{Molde, ladrilhar, lisa, niveis};
use bytemuck::{Pod, Zeroable};
use std::sync::Arc;

pub(crate) const CONJUNTOS: usize = 64;

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub(crate) struct Azulejo {
    pub origem: [f32; 4],
    /// x, y: repetições por quadrado; z, w: as do mapa original.
    pub escala: [[f32; 4]; 16],
    /// [`super::escalas::Original::empacotar`] de cada camada.
    pub jeito: [[u32; 4]; 4],
    pub conjuntos: [[u32; 4]; CONJUNTOS],
}

/// Uma pilha pronta: camada -> nível -> bytes.
pub(crate) struct Camadas {
    pub molde: Molde,
    pub camadas: Vec<Vec<Vec<u8>>>,
}

/// Um mapa (ou vizinho) pronto para subir aos poucos.
pub struct ChaoPreparado {
    pub superficie: Arc<Superficie>,
    /// Só o mapa do jogador guarda o terreno (para a grama).
    pub(crate) terreno: Option<Terreno>,
    pub(crate) geometria: Geometria,
    pub(crate) ordem: Vec<usize>,
    pub(crate) conjunto_de: Vec<Option<u16>>,
    pub(crate) conjuntos: Vec<Conjunto>,
    pub(crate) azulejo: Azulejo,
    pub(crate) difusas: Camadas,
    pub(crate) pesos: Camadas,
    pub(crate) longe: Camadas,
    pub(crate) tem_assado: bool,
    pub(crate) tem_misturas: bool,
}

#[must_use]
pub fn preparar(chao: Chao) -> ChaoPreparado {
    let mut p = montar(
        &chao.terreno,
        &chao.camadas,
        &chao.texturas,
        chao.assado.as_deref(),
    );
    p.terreno = Some(chao.terreno);
    p
}

/// Vizinho visto de longe, só com o chão já misturado.
#[must_use]
pub fn preparar_vizinho(anel: &Anel) -> ChaoPreparado {
    montar(&anel.terreno, &[], &Texturas::new(), Some(&anel.assado))
}

fn cinza() -> Imagem {
    lisa([140, 130, 110, 255])
}

/// As camadas num molde só: o do maior tamanho entre as texturas que vieram (nunca o do
/// substituto). Devolve também quantas vezes cada uma se repete na camada, em x e y.
fn pilha_de_difusas(camadas: &[Camada], texturas: &Texturas) -> (Camadas, Vec<[f32; 2]>) {
    let vindas: Vec<Option<&Imagem>> = camadas
        .iter()
        .map(|c| texturas.get(&c.difusa).map(|i| &**i))
        .collect();
    let reserva = cinza();
    // Formato da maioria; no jogo todas vêm no mesmo.
    let conta = |a: &Imagem| {
        vindas
            .iter()
            .flatten()
            .filter(|b| (a.formato, a.srgb) == (b.formato, b.srgb))
            .count()
    };
    let modelo = vindas
        .iter()
        .flatten()
        .copied()
        .max_by_key(|i| conta(i))
        .unwrap_or(&reserva);
    let mut molde = Molde::de(modelo);
    let mesmo = |i: &&Imagem| (i.formato, i.srgb) == (molde.formato, molde.srgb);
    let largura = vindas
        .iter()
        .flatten()
        .filter(|i| mesmo(i))
        .map(|i| i.largura);
    let altura = vindas
        .iter()
        .flatten()
        .filter(|i| mesmo(i))
        .map(|i| i.altura);
    let (largura, altura) = (
        largura.max().unwrap_or(molde.largura),
        altura.max().unwrap_or(molde.altura),
    );
    molde.niveis = vindas
        .iter()
        .flatten()
        .filter(|i| mesmo(i) && (i.largura, i.altura) == (largura, altura))
        .map(|i| Molde::de(i).niveis)
        .max()
        .unwrap_or(molde.niveis);
    (molde.largura, molde.altura) = (largura, altura);

    let mut repeticoes = Vec::with_capacity(camadas.len());
    let mut prontas = Vec::with_capacity(camadas.len().max(1));
    for (i, vinda) in vindas.iter().enumerate() {
        let feita = vinda
            .and_then(|img| Some((img, ladrilhar(img, molde)?)))
            .or_else(|| {
                log::warn!("camada {i} do chão sem textura que sirva");
                Some((modelo, ladrilhar(modelo, molde)?))
            });
        let (img, niveis) = feita.unwrap_or((&reserva, Vec::new()));
        repeticoes.push([
            (molde.largura / img.largura.max(1)).max(1) as f32,
            (molde.altura / img.altura.max(1)).max(1) as f32,
        ]);
        prontas.push(niveis);
    }
    if prontas.is_empty() {
        prontas.push(ladrilhar(modelo, molde).unwrap_or_default());
    }
    (
        Camadas {
            molde,
            camadas: prontas,
        },
        repeticoes,
    )
}

fn pilha_de_pesos(misturas: &[Option<Mistura<'_>>]) -> Camadas {
    let splats = misturas.len().saturating_sub(1);
    let lado = misturas
        .iter()
        .flatten()
        .map(|m| m.largura.max(m.altura))
        .max()
        .unwrap_or(4)
        .min(2048);
    let paginas = splats.div_ceil(4).max(1);
    let molde = Molde {
        formato: Formato::Rgba8,
        srgb: false,
        largura: lado as u32,
        altura: lado as u32,
        niveis: lado.ilog2() + 1,
    };
    let mut folhas: Vec<Vec<u8>> = (0..paginas)
        .map(|pagina| {
            let mut pontos = vec![0u8; lado * lado * 4];
            for canal in 0..4 {
                if let Some(Some(m)) = misturas.get(pagina * 4 + canal + 1) {
                    m.gravar(&mut pontos, lado, canal);
                }
            }
            pontos
        })
        .collect();
    pintar_ate_a_divisa(&mut folhas, lado);
    let camadas = folhas
        .into_iter()
        .map(|pontos| {
            cadeia(&Imagem {
                formato: Formato::Rgba8,
                srgb: false,
                largura: lado as u32,
                altura: lado as u32,
                niveis: vec![pontos.into()],
            })
        })
        .collect();
    Camadas { molde, camadas }
}

/// Em muitos mapas a pintura acaba um a três metros antes da divisa, e a camada de baixo aparecia
/// numa faixa entre dois mapas. O que está pintado logo dentro segue até a linha.
fn pintar_ate_a_divisa(folhas: &mut [Vec<u8>], lado: usize) {
    let faixa = lado * 10 / 1024;
    let ponto = |beira: usize, ao_longo: usize, fundo: usize| {
        let (x, y) = match beira {
            0 => (ao_longo, fundo),
            1 => (ao_longo, lado - 1 - fundo),
            2 => (fundo, ao_longo),
            _ => (lado - 1 - fundo, ao_longo),
        };
        (y * lado + x) * 4
    };
    for beira in 0..4 {
        for ao_longo in 0..lado {
            let pintado = |f: usize, folhas: &[Vec<u8>]| {
                let i = ponto(beira, ao_longo, f);
                folhas.iter().any(|p| p[i..i + 4].iter().any(|v| *v >= 128))
            };
            let Some(dentro) = (0..=faixa).find(|&f| pintado(f, folhas)) else {
                continue;
            };
            let de = ponto(beira, ao_longo, dentro);
            for f in 0..dentro {
                let para = ponto(beira, ao_longo, f);
                for p in folhas.iter_mut() {
                    p.copy_within(de..de + 4, para);
                }
            }
        }
    }
}

fn cadeia(i: &Imagem) -> Vec<Vec<u8>> {
    niveis(i)
        .into_iter()
        .map(std::borrow::Cow::into_owned)
        .collect()
}

/// `uv_pintado` do `chao.wgsl`: a coordenada da grade no que foi pintado para o mapa.
fn pintado(ponto: usize, grade: f32) -> f32 {
    let x = ponto as f32;
    (x + 0.5 - (x - (grade - 16.0)).max(0.0) / 16.0) / grade
}

/// Camadas de cada pedaço (só onde há peso).
fn conjuntos_dos_pedacos(
    s: &Superficie,
    misturas: &[Option<Mistura<'_>>],
    grade: f32,
) -> Vec<Conjunto> {
    let por_lado = s.quadrados.div_ceil(malha::QUADRADOS_POR_PEDACO);
    (0..por_lado * por_lado)
        .map(|p| {
            let uv = |i: usize| {
                let a = i * malha::QUADRADOS_POR_PEDACO;
                let b = (a + malha::QUADRADOS_POR_PEDACO).min(s.quadrados);
                [pintado(a, grade), pintado(s.coordenada(b), grade)]
            };
            let (u, v) = (uv(p % por_lado), uv(p / por_lado));
            Conjunto(
                (1u8..)
                    .zip(misturas.iter().skip(1))
                    .filter(|(_, m)| m.as_ref().is_some_and(|m| m.usa(u, v)))
                    .map(|(i, _)| i)
                    .take(MAXIMO_DE_CAMADAS)
                    .collect(),
            )
        })
        .collect()
}

fn montar(
    terreno: &Terreno,
    camadas: &[Camada],
    texturas: &Texturas,
    assado: Option<&Imagem>,
) -> ChaoPreparado {
    let superficie = Arc::new(Superficie::nova(terreno));
    // As misturas cobrem `lado` quadrados do mapa.
    let grade = terreno.lado as f32;
    let misturas: Vec<Option<Mistura<'_>>> = camadas
        .iter()
        .map(|c| {
            c.mistura
                .as_ref()
                .and_then(|n| texturas.get(n))
                .and_then(|i| Mistura::de(i))
        })
        .collect();
    let por_pedaco = conjuntos_dos_pedacos(&superficie, &misturas, grade);
    let mut conjuntos: Vec<Conjunto> = por_pedaco.clone();
    conjuntos.sort();
    conjuntos.dedup();
    if conjuntos.len() > CONJUNTOS {
        // Juntar tudo que sobra no conjunto de todas as camadas.
        let todas = Conjunto((1..camadas.len().min(MAXIMO_DE_CAMADAS + 1) as u8).collect());
        conjuntos.truncate(CONJUNTOS - 1);
        conjuntos.push(todas);
    }
    let conjunto_de: Vec<u16> = por_pedaco
        .iter()
        .map(|c| {
            conjuntos
                .iter()
                .position(|o| o == c)
                .unwrap_or(conjuntos.len().saturating_sub(1)) as u16
        })
        .collect();
    let mut ordem: Vec<usize> = (0..por_pedaco.len()).collect();
    ordem.sort_by_key(|&p| (conjunto_de[p], p));
    let geometria = malha::gerar(&superficie, &ordem);
    let conjunto_de = geometria
        .pedacos
        .iter()
        .zip(conjunto_de)
        .map(|(p, c)| {
            let [x0, x1, y0, y1] = p.quadrados;
            (y0..y1)
                .any(|y| (x0..x1).any(|x| superficie.quadrado_visivel(x, y)))
                .then_some(c)
        })
        .collect();

    let (difusas, repeticoes) = pilha_de_difusas(camadas, texturas);
    let pesos = pilha_de_pesos(&misturas);
    let reserva = cinza();
    let longe = assado.unwrap_or(&reserva);
    let origem = superficie.origem_m();
    let origem_l2 = [terreno.origem[0], terreno.origem[1]];
    let mut azulejo = Azulejo {
        origem: [origem[0], origem[1], superficie.passo_m(), grade],
        escala: [[1.0; 4]; 16],
        jeito: [[0; 4]; 4],
        conjuntos: [[0; 4]; CONJUNTOS],
    };
    let nomes: Vec<&str> = camadas.iter().map(|c| c.difusa.as_str()).collect();
    let originais = originais(origem_l2, &nomes);
    for ((j, o), m) in azulejo
        .jeito
        .iter_mut()
        .flatten()
        .zip(&originais)
        .zip(&misturas)
    {
        *j = o.empacotar(m.as_ref().is_some_and(Mistura::suave));
    }
    for (((e, c), r), o) in azulejo
        .escala
        .iter_mut()
        .zip(camadas)
        .zip(repeticoes)
        .zip(originais)
    {
        *e = [
            1.0 / (c.uescala.max(1e-3) * r[0]),
            1.0 / (c.vescala.max(1e-3) * r[1]),
            1.0 / (o.escala[0] * r[0]),
            1.0 / (o.escala[1] * r[1]),
        ];
    }
    for (d, c) in azulejo.conjuntos.iter_mut().zip(&conjuntos) {
        *d = c.empacotar();
    }
    ChaoPreparado {
        superficie,
        terreno: None,
        geometria,
        ordem,
        conjunto_de,
        conjuntos,
        azulejo,
        difusas,
        pesos,
        longe: Camadas {
            molde: Molde::de(longe),
            camadas: vec![cadeia(longe)],
        },
        tem_assado: assado.is_some(),
        tem_misturas: !camadas.is_empty(),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    /// Valores da conta do cliente (`original client`: 0,5; 0,25; 1/1024) num mapa de 256 quadrados.
    #[test]
    fn o_pintado_cai_onde_o_cliente_poe() {
        let cliente = |x: usize| {
            let longe = x.saturating_sub(240) as f32;
            (x as f32 + 0.5) / 256.0 - longe * 0.25 / 1024.0
        };
        for x in 0..=256 {
            assert!((pintado(x, 256.0) - cliente(x)).abs() < 1e-6, "{x}");
        }
        assert_eq!(pintado(0, 256.0), 0.5 / 256.0);
        assert_eq!(pintado(256, 256.0), 255.5 / 256.0);
    }

    fn textura(lado: u32, tom: u8) -> Arc<Imagem> {
        let mut i = lisa([tom, tom, tom, 255]);
        (i.largura, i.altura) = (lado, lado);
        i.niveis = vec![[tom, tom, tom, 255].repeat((lado * lado) as usize).into()];
        Arc::new(i)
    }

    fn camada(nome: &str) -> Camada {
        Camada {
            difusa: nome.into(),
            mistura: None,
            uescala: 1.0,
            vescala: 1.0,
        }
    }

    #[test]
    fn a_pintura_chega_ate_a_divisa_mas_a_terra_de_dentro_fica() {
        let lado = 1024;
        let mut p = vec![0u8; lado * lado * 4];
        // Pintado da linha 6 em diante, menos uma clareira que encosta na divisa.
        for y in 6..lado {
            for x in 0..lado {
                p[(y * lado + x) * 4 + 1] = if x < 100 && y < 60 { 0 } else { 255 };
            }
        }
        let mut folhas = vec![p];
        pintar_ate_a_divisa(&mut folhas, lado);
        let em = |x: usize, y: usize| folhas[0][(y * lado + x) * 4 + 1];
        assert_eq!((em(500, 0), em(500, 5)), (255, 255));
        assert_eq!((em(50, 0), em(50, 30)), (0, 0));
    }

    #[test]
    fn camada_maior_que_a_base_entra_e_a_base_ausente_nao_encolhe_a_pilha() {
        let texturas: Texturas = [("a".into(), textura(8, 10)), ("b".into(), textura(16, 200))]
            .into_iter()
            .collect();
        let (pilha, rep) = pilha_de_difusas(&[camada("a"), camada("b")], &texturas);
        assert_eq!((pilha.molde.largura, pilha.molde.niveis), (16, 5));
        assert_eq!(rep, [[2.0, 2.0], [1.0, 1.0]]);
        assert_eq!((pilha.camadas[0][0][0], pilha.camadas[1][0][0]), (10, 200));
        assert_eq!(pilha.camadas[0][0].len(), 16 * 16 * 4);

        let (pilha, _) = pilha_de_difusas(&[camada("falta"), camada("b")], &texturas);
        assert_eq!(pilha.molde.largura, 16);
        assert_eq!(pilha.camadas[0][0][0], 200);
    }
}
