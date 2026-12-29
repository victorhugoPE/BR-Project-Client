//! Lampiões (`nightlights.js`): acesos por hora; são candidatas à lista de luzes do quadro.
use super::linear;
use super::rampas::hsv_ue2;
use crate::entrada::Lampada;
use contratos::medidas::{L2_PARA_M, l2_para_cena};
use glam::Vec3;
use placa::{Candidata, LuzPontual};

const INTENSIDADE: f32 = 6.0;
/// Com a noite mais escura que a do cliente anterior, é a luz delas que conta a cidade.
const VEZES_DE_NOITE: f32 = 2.0;
const FOLGA_DO_ALCANCE: f32 = 1.6;
const LONGE: f32 = 70.0;
const APAGA_EM: f32 = 1.0 / 60.0;
const QUEDA: f32 = 1.5;

#[derive(Debug, Clone, Copy)]
pub struct Lampiao {
    pub posicao: Vec3,
    pub cor: Vec3,
    pub alcance: f32,
    pub acende: f32,
    pub apaga: f32,
}

impl Lampiao {
    #[must_use]
    pub fn de(l: &Lampada) -> Self {
        Self {
            posicao: l2_para_cena(l.posicao[0], l.posicao[1], l.posicao[2]),
            cor: hsv_ue2(l.matiz, l.saturacao, l.brilho),
            alcance: (l.raio * L2_PARA_M * FOLGA_DO_ALCANCE).max(1.0),
            acende: l.acende,
            apaga: l.apaga,
        }
    }

    /// 0 apagado, 1 aceso, com um minuto de jogo para acender e apagar.
    #[must_use]
    pub fn nivel(&self, hora: f32) -> f32 {
        let desde = (hora - self.acende).rem_euclid(24.0);
        if desde < APAGA_EM {
            return desde / APAGA_EM;
        }
        let apagado = (hora - self.apaga).rem_euclid(24.0);
        if apagado < APAGA_EM {
            return 1.0 - apagado / APAGA_EM;
        }
        let aceso = if self.acende == self.apaga {
            true
        } else if self.acende > self.apaga {
            hora >= self.acende || hora < self.apaga
        } else {
            hora >= self.acende && hora < self.apaga
        };
        f32::from(u8::from(aceso))
    }
}

/// Brilho do halo pela distância até a câmera.
#[must_use]
pub fn brilho_do_halo(d: f32) -> f32 {
    if d <= 2.0 {
        0.0
    } else if d < 6.0 {
        (d - 2.0) / 4.0
    } else if d <= 90.0 {
        1.0
    } else {
        (1.0 - (d - 90.0) / 130.0).max(0.0)
    }
}

/// Lâmpadas e chamas acesas perto de `olho`, como candidatas à lista do quadro.
pub fn candidatas<'a>(
    lampioes: impl IntoIterator<Item = &'a Lampiao>,
    olho: Vec3,
    hora: f32,
    saida: &mut Vec<Candidata>,
) {
    // Com o sol baixo, não pelo relógio: às 20h do jogo ainda é dia claro.
    let escuro = super::suave(0.02, -0.16, super::rampas::sol(hora).y);
    let intensidade = INTENSIDADE * (1.0 + (VEZES_DE_NOITE - 1.0) * escuro);
    for l in lampioes {
        let nivel = l.nivel(hora);
        let perto = LONGE + l.alcance;
        if nivel <= 0.0 || l.posicao.distance_squared(olho) > perto * perto {
            continue;
        }
        saida.push(Candidata {
            id: numero(l.posicao),
            luz: LuzPontual {
                posicao: l.posicao,
                cor: l.cor * intensidade * nivel,
                alcance: l.alcance,
                queda: QUEDA,
            },
            peso: 1.0,
        });
    }
}

/// O mesmo número enquanto a lâmpada for a mesma (o bit 63 é das magias).
fn numero(p: Vec3) -> u64 {
    let c = |v: f32| u64::from((v * 8.0) as i32 as u32 & 0x1f_ffff);
    c(p.x) | c(p.y) << 21 | c(p.z) << 42
}

/// Quanto é noite (0 de dia, 1 de noite), com o anoitecer das 17h às 20h e o amanhecer das 5h
/// às 7h.
#[must_use]
pub fn noite(hora: f32) -> f32 {
    let h = hora.rem_euclid(24.0);
    if h < 12.0 {
        ((7.0 - h) / 2.0).clamp(0.0, 1.0)
    } else {
        ((h - 17.0) / 3.0).clamp(0.0, 1.0)
    }
}

/// Alcance, força e cor das chamas ao ar livre e nas casas. No original a malha da chama não tem
/// luz própria (o que há em volta está gravado nas paredes): a luz tremulando é escolha nossa.
const ALCANCE_DA_CHAMA: f32 = 5.5;
const FORCA_DA_CHAMA: f32 = 4.4;
const COR_DA_CHAMA: u32 = 0x00ff_9540;

/// Onde há fogo nas malhas de um mapa (metros da cena); chamas a menos de 1,2 m viram uma.
#[must_use]
pub fn chamas<'a>(objetos: impl IntoIterator<Item = (&'a str, [f32; 3])>) -> Vec<Vec3> {
    let mut saida: Vec<Vec3> = Vec::new();
    for (_, p) in objetos.into_iter().filter(|(m, _)| chama(m)) {
        let p = l2_para_cena(p[0], p[1], p[2]) + Vec3::Y * 0.3;
        if saida.iter().all(|q| q.distance_squared(p) > 1.44) {
            saida.push(p);
        }
    }
    saida
}

/// As chamas perto de `olho` como candidatas; `forca` de 0 a 1 (mais fracas de dia) e o relógio
/// `t` em segundos para um tremor discreto.
pub fn candidatas_de_chamas<'a>(
    chamas: impl IntoIterator<Item = &'a Vec3>,
    olho: Vec3,
    forca: f32,
    t: f32,
    saida: &mut Vec<Candidata>,
) {
    let cor = linear(COR_DA_CHAMA) * FORCA_DA_CHAMA * forca;
    for &p in chamas {
        if p.distance_squared(olho) > LONGE * LONGE {
            continue;
        }
        let fase = p.x * 1.7 + p.z * 2.3;
        let tremor = 0.95 + 0.05 * (t * 11.0 + fase).sin() * (t * 5.3 + fase * 2.0).sin();
        saida.push(Candidata {
            id: numero(p),
            luz: LuzPontual {
                posicao: p,
                cor: cor * tremor,
                alcance: ALCANCE_DA_CHAMA,
                queda: QUEDA,
            },
            peso: 1.0,
        });
    }
}

/// Fogo de masmorra junta as chamas a menos disto (m).
const JUNTA: f32 = 8.0;
const MAXIMO_DE_FOGOS: usize = 16;
const ALTURA_DA_CHAMA: f32 = 1.2;
const FOLGA_DO_PISO: f32 = 1.5;

/// `/(?:^|[._])(?:default_)?flame|(?:^|[._])fire/i` do cliente anterior.
fn chama(malha: &str) -> bool {
    let m = malha.to_ascii_lowercase();
    std::iter::once(0)
        .chain(m.match_indices(['.', '_']).map(|(i, _)| i + 1))
        .any(|i| {
            let r = &m[i..];
            r.starts_with("flame") || r.starts_with("default_flame") || r.starts_with("fire")
        })
}

/// Luzes dos braseiros de uma masmorra (`terrain.js` `_buildFireLights`), em medidas da cena,
/// a partir de (nome da malha, posição L2) dos objetos; os maiores grupos primeiro.
///
/// `piso`: altura em que se anda embaixo do ponto. Braseiro em bacia funda só iluminaria o
/// avesso do chão, então a luz nunca fica a menos de 1,5 m dele.
#[must_use]
pub fn fogos<'a>(
    objetos: impl IntoIterator<Item = (&'a str, [f32; 3])>,
    piso: impl Fn(Vec3) -> f32,
) -> Vec<Vec3> {
    let mut grupos: Vec<([i32; 3], Vec3, f32)> = Vec::new();
    for (_, p) in objetos.into_iter().filter(|(m, _)| chama(m)) {
        let chave = p.map(|v| (v * L2_PARA_M / JUNTA + 0.5).floor() as i32);
        let p = Vec3::from_array(p);
        match grupos.iter_mut().find(|g| g.0 == chave) {
            Some(g) => {
                g.1 += p;
                g.2 += 1.0;
            }
            None => grupos.push((chave, p, 1.0)),
        }
    }
    grupos.sort_by(|a, b| b.2.total_cmp(&a.2));
    grupos
        .into_iter()
        .take(MAXIMO_DE_FOGOS)
        .map(|(_, soma, n)| {
            let c = soma / n;
            let mut p = l2_para_cena(c.x, c.y, c.z) + Vec3::Y * ALTURA_DA_CHAMA;
            p.y = p.y.max(piso(p) + FOLGA_DO_PISO);
            p
        })
        .collect()
}

#[cfg(test)]
mod testes {
    use super::*;

    fn l(x: f32) -> Lampiao {
        Lampiao {
            posicao: Vec3::new(x, 0.0, 0.0),
            cor: Vec3::ONE,
            alcance: 10.0,
            acende: 19.0,
            apaga: 8.0,
        }
    }

    #[test]
    fn braseiros_perto_viram_uma_luz_so() {
        let f = fogos(
            [
                ("FX_E_S.Default_Flame01", [0.0, 0.0, 0.0]),
                ("FX_E_S.Default_Flame01", [200.0, 0.0, 0.0]),
                ("deco01.Fire01", [9000.0, 0.0, 0.0]),
                ("elven.Fireplace_no.Campfire", [0.0, 9000.0, 0.0]),
                ("elven.campfire", [0.0, 0.0, 9000.0]),
            ],
            |_| -100.0,
        );
        assert_eq!(
            fogos([("a.fire", [0.0; 3])], |_| 0.0),
            [Vec3::new(0.0, 1.5, 0.0)]
        );
        assert_eq!(f.len(), 3);
        assert!((f[0] - Vec3::new(1.0, 1.2, 0.0)).length() < 1e-4);
    }

    #[test]
    fn acende_a_noite() {
        assert_eq!(l(0.0).nivel(12.0), 0.0);
        assert_eq!(l(0.0).nivel(22.0), 1.0);
        assert_eq!(l(0.0).nivel(3.0), 1.0);
    }

    #[test]
    fn so_as_acesas_e_perto_sao_candidatas() {
        let todos = [l(30.0), l(5.0), l(500.0)];
        let mut s = Vec::new();
        candidatas(&todos, Vec3::ZERO, 22.0, &mut s);
        assert_eq!(s.len(), 2);
        assert_ne!(s[0].id, s[1].id);
        assert_eq!(s[0].id >> 63, 0);
        s.clear();
        candidatas(&todos, Vec3::ZERO, 12.0, &mut s);
        assert!(s.is_empty());
    }

    #[test]
    fn os_horarios_viram_as_19_e_as_8() {
        let l = l(0.0);
        for (hora, aceso) in [
            (18.0 + 50.0 / 60.0, 0.0),
            (19.0 + 10.0 / 60.0, 1.0),
            (7.9, 1.0),
            (8.1, 0.0),
        ] {
            assert_eq!(l.nivel(hora), aceso, "{hora}");
        }
        let meio = l.nivel(19.0 + 0.5 / 60.0);
        assert!(meio > 0.4 && meio < 0.6, "{meio}");
    }

    #[test]
    fn chamas_tremem_pouco() {
        let c = chamas([
            ("FX_E_S.Default_Flame01", [0.0; 3]),
            ("FX_E_S.Default_Flame01", [50.0, 0.0, 0.0]),
            ("V_Obj_S.Giran_Wall", [900.0, 0.0, 0.0]),
        ]);
        assert_eq!(c.len(), 1);
        let forca = |t| {
            let mut s = Vec::new();
            candidatas_de_chamas(&c, Vec3::ZERO, 1.0, t, &mut s);
            s[0].luz.cor.x
        };
        for i in 1..200 {
            let (a, b) = (forca(i as f32 / 60.0), forca((i - 1) as f32 / 60.0));
            assert!((a - b).abs() / a < 0.03, "{a} {b}");
        }
    }

    #[test]
    fn a_noite_entra_aos_poucos() {
        assert_eq!((noite(12.0), noite(23.0), noite(2.0)), (0.0, 1.0, 1.0));
        let mut antes = noite(0.0);
        for i in 1..=24 * 60 {
            let n = noite(i as f32 / 60.0);
            assert!((n - antes).abs() < 0.01);
            antes = n;
        }
    }
}
