//! Os números de dano na tela, com a fonte das janelas.
use super::filas::{Chave, Fila};
use crate::fonte::{Atlas, LADO_DO_ATLAS};
use crate::numeros::{Numero, Numeros};
use glam::Mat4;

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Glifo {
    /// Canto em NDC e tamanho (altura negativa: desce).
    pub caixa: [f32; 4],
    pub recorte: [f32; 4],
    pub cor: [f32; 4],
}

/// Rótulo "CRITICAL" em pixels CSS.
const ROTULO: f32 = 10.0;
/// Distância entre letras do rótulo, em em.
const ROTULO_ESPACO: f32 = 0.08;

#[derive(Debug, Clone, Copy)]
pub struct Tela {
    /// Pixels CSS.
    pub largura: f32,
    pub altura: f32,
}

struct Linha<'a> {
    texto: &'a str,
    /// Centro e linha de base, em pixels CSS.
    x: f32,
    base: f32,
    px: f32,
    espaco: f32,
    cor: [f32; 4],
}

fn escrever(l: &Linha<'_>, atlas: &Atlas, tela: Tela, fila: &mut Fila<Glifo>) {
    let k = l.px / atlas.px;
    let extra = l.espaco * l.px;
    let mut x = l.x - (atlas.largura_de(l.texto) * k + extra * l.texto.len() as f32) / 2.0;
    let lado = LADO_DO_ATLAS as f32;
    for c in l.texto.chars() {
        let g = atlas.letra(c);
        if g.largura > 0 {
            let (px, py) = (x + g.desvio[0] * k, l.base + g.desvio[1] * k);
            fila.por(
                Chave::default(),
                Glifo {
                    caixa: [
                        px / tela.largura * 2.0 - 1.0,
                        1.0 - py / tela.altura * 2.0,
                        g.largura as f32 * k / tela.largura * 2.0,
                        -(g.altura as f32 * k / tela.altura * 2.0),
                    ],
                    recorte: [
                        g.x as f32 / lado,
                        g.y as f32 / lado,
                        g.largura as f32 / lado,
                        g.altura as f32 / lado,
                    ],
                    cor: l.cor,
                },
            );
        }
        x += g.avanco * k + extra;
    }
}

fn um(n: &Numero, vp: &Mat4, atlas: &Atlas, tela: Tela, agora: f64, fila: &mut Fila<Glifo>) {
    let Some((sobe, opacidade)) = n.movimento(agora, tela.altura) else {
        return;
    };
    let c = *vp * n.mundo.extend(1.0);
    if c.w <= 0.0 {
        return;
    }
    let x = (c.x / c.w * 0.5 + 0.5) * tela.largura + n.desvio[0];
    let y = (0.5 - c.y / c.w * 0.5) * tela.altura + n.desvio[1] + sobe;
    let [r, g, b] = n.tipo.cor().map(|v| f32::from(v) / 255.0);
    let cor = [r, g, b, opacidade];
    let px = n.tipo.tamanho();
    let mut topo = y;
    if n.tipo.critico() {
        let l = Linha {
            texto: "CRITICAL",
            x,
            base: topo + ROTULO * 0.8,
            px: ROTULO,
            espaco: ROTULO_ESPACO,
            cor,
        };
        escrever(&l, atlas, tela, fila);
        topo += ROTULO;
    }
    // A linha de base fica a ~0,92 do tamanho abaixo do topo da caixa de linha do navegador.
    escrever(
        &Linha {
            texto: &n.texto,
            x,
            base: topo + px * 0.92,
            px,
            espaco: 0.0,
            cor,
        },
        atlas,
        tela,
        fila,
    );
}

pub fn numeros(
    n: &Numeros,
    vp: &Mat4,
    atlas: &Atlas,
    tela: Tela,
    agora: f64,
    fila: &mut Fila<Glifo>,
) {
    for numero in &n.vivos {
        um(numero, vp, atlas, tela, agora, fila);
    }
}
