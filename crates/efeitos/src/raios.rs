//! BeamEmitter: a linha quebrada de ruído nasce com a partícula (`beamfx.js`).
use crate::aleatorio::Sorteio;
use crate::emissor::{Escala, Faixas, Raio};
use glam::Vec3;

pub const FIM_POR_ATOR: u8 = 3;
const PONTOS_GROSSOS: usize = 3;
const PONTOS_FINOS: usize = 10;

#[derive(Debug, Clone, Default)]
pub struct Feixe {
    pub pontos: Vec<Vec3>,
}

#[derive(Debug, Clone, Copy)]
pub struct Contexto {
    pub vel: [f32; 3],
    pub vida: f32,
    pub ruido: f32,
    pub inicio: [f32; 3],
    pub ator: Option<[f32; 3]>,
}

fn sortear(s: &mut Sorteio, f: Option<Faixas>, k: f32) -> Vec3 {
    f.map_or(Vec3::ZERO, |f| Vec3::from_array(f.map(|r| s.faixa(r))) * k)
}

fn escala_em(t: &[Escala], repete: f32, i: usize, n: usize, antes: Vec3) -> Vec3 {
    let f = (i as f32 / n as f32 * (repete + 1.0)).fract();
    let Some(k) = t.iter().position(|e| f <= e.l) else {
        return antes;
    };
    let (f0, l0) = if k == 0 {
        (Vec3::ONE, 0.0)
    } else {
        (Vec3::from_array(t[k - 1].f), t[k - 1].l)
    };
    let u = if t[k].l == 0.0 {
        1.0
    } else {
        (f - l0) / (t[k].l - l0)
    };
    f0.lerp(Vec3::from_array(t[k].f), u)
}

/// Escreve os pontos em unidades UE, relativos à partida. Falso: o raio não tem onde acabar.
pub fn construir(bm: &Raio, s: &mut Sorteio, ctx: &Contexto, saida: &mut Feixe) -> bool {
    let k = if ctx.ruido > 0.0 { ctx.ruido } else { 1.0 };
    let l = bm
        .lf
        .filter(|&n| n > 0)
        .unwrap_or(PONTOS_GROSSOS)
        .clamp(2, 32);
    let h = bm
        .hf
        .filter(|&n| n > 0)
        .unwrap_or(PONTOS_FINOS)
        .clamp(2, 64);
    let vel = Vec3::from_array(ctx.vel);
    let ponta = bm.eps.as_ref().and_then(|eps| {
        let total: f32 = eps.iter().map(|e| e.w).sum();
        if total <= 0.0 {
            return eps.first();
        }
        let x = s.um() * total;
        let mut soma = 0.0;
        eps.iter()
            .find(|e| {
                soma += e.w;
                x < soma
            })
            .or(eps.last())
    });
    let mut forca = false;
    let fim = match bm.by {
        0 => vel * if ctx.vida > 0.0 { ctx.vida } else { 1.0 },
        1 => {
            let d = bm.dist.map_or(0.0, |r| s.faixa(r));
            vel.normalize_or_zero() * d
        }
        2 | 4 => {
            forca = true;
            ponta.map_or(Vec3::ZERO, |p| sortear(s, p.o, 1.0))
        }
        FIM_POR_ATOR => match ctx.ator {
            Some(a) => Vec3::from_array(a),
            None => return false,
        },
        5 => {
            forca = true;
            ponta.map_or(Vec3::ZERO, |p| {
                sortear(s, p.o, 1.0) - Vec3::from_array(ctx.inicio)
            })
        }
        _ => Vec3::ZERO,
    };
    if bm.ne.is_some() {
        forca = false;
    }
    let mut grossos = [Vec3::ZERO; 32];
    let mut escala = Vec3::ONE;
    for (i, g) in grossos.iter_mut().enumerate().take(l).skip(1) {
        let mut ruido = sortear(s, bm.lfn, k);
        if let Some(t) = &bm.lfs {
            escala = escala_em(t, bm.lfr, i, l, escala);
            ruido *= escala;
        }
        *g = fim * (i as f32 / (l - 1) as f32) + ruido;
    }
    if forca {
        grossos[l - 1] = fim;
    }
    saida.pontos.clear();
    let mut escala = Vec3::ONE;
    for j in 0..h {
        let t = j as f32 / (h - 1) as f32;
        let x = t * (l - 1) as f32;
        let i = (x.floor() as usize).min(l - 2);
        let mut p = grossos[i].lerp(grossos[i + 1], x - i as f32);
        if j > 0 {
            let mut ruido = sortear(s, bm.hfn, k);
            if let Some(t) = &bm.hfs {
                escala = escala_em(t, bm.hfr, j, h, escala);
                ruido *= escala;
            }
            p += ruido;
        }
        saida.pontos.push(p);
    }
    if forca && let Some(u) = saida.pontos.last_mut() {
        *u = fim;
    }
    true
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn raio_ate_o_ator_acaba_nele() {
        let bm = Raio {
            by: FIM_POR_ATOR,
            ..Default::default()
        };
        let ctx = Contexto {
            vel: [0.0; 3],
            vida: 1.0,
            ruido: 1.0,
            inicio: [0.0; 3],
            ator: Some([100.0, 0.0, 0.0]),
        };
        let mut f = Feixe::default();
        assert!(construir(&bm, &mut Sorteio::novo(1), &ctx, &mut f));
        assert_eq!(f.pontos.len(), 10);
        assert_eq!(f.pontos.last(), Some(&Vec3::new(100.0, 0.0, 0.0)));
        let sem = Contexto { ator: None, ..ctx };
        assert!(!construir(&bm, &mut Sorteio::novo(1), &sem, &mut f));
    }
}
