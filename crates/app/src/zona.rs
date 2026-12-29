//! Política de mapas: contas de tile, histerese da fronteira e quais vizinhos trazer. Parte do
//! `editor/world/js/zone-policy.js` do cliente anterior, com alcances maiores por decisão do dono (25/12): o
//! vizinho fica pronto antes de o jogador chegar. Unidades L2.
use std::collections::{HashMap, HashSet};

pub const LADO: f64 = 32768.0;
/// Até onde trazer os vizinhos, e quantos.
#[derive(Debug, Clone, Copy)]
pub struct Limites {
    /// Começa a baixar a esta distância; solta só além de `soltar`...
    pub baixar: f64,
    pub soltar: f64,
    pub quantos: usize,
    /// Fica completo na tela a esta distância; volta a só o chão além de `desmontar`.
    pub montar: f64,
    pub desmontar: f64,
    pub montados: usize,
    /// Destes, quantos podem estar longe; os outros só a até `perto`, o caso de quem está no
    /// encontro de quatro mapas, e voltam a só o chão além de `perto_demais`.
    pub longe: usize,
    pub perto: f64,
    pub perto_demais: f64,
    /// Chão de um mapa que deixou de ser vizinho: some além daqui, já dentro da neblina.
    pub chao: f64,
}

const COMPUTADOR: Limites = Limites {
    baixar: 20_000.0,
    soltar: 26_000.0,
    quantos: 4,
    montar: 20_000.0,
    desmontar: 26_000.0,
    montados: 4,
    longe: 4,
    perto: 20_000.0,
    perto_demais: 26_000.0,
    chao: 36_000.0,
};
const CELULAR: Limites = Limites {
    baixar: 16_500.0,
    soltar: 19_000.0,
    quantos: 3,
    montar: 10_000.0,
    desmontar: 13_000.0,
    montados: 3,
    longe: 1,
    perto: 7_000.0,
    perto_demais: 9_000.0,
    chao: 20_000.0,
};

#[must_use]
pub fn limites(celular: bool) -> &'static Limites {
    if celular { &CELULAR } else { &COMPUTADOR }
}

/// Um mapa só toma o lugar de outro se estiver este tanto mais perto: quem anda de um lado para o
/// outro (autofarm) não faz os vizinhos entrarem e saírem sem parar.
pub const VANTAGEM: f64 = 5000.0;
/// O lado para onde se anda vale este tanto na ordem.
const PESO_DO_LADO: f64 = 2000.0;
/// ...por este tempo.
const SOLTA_APOS_S: f64 = 30.0;
/// Troca o centro só este tanto para dentro do tile novo.
pub const H_TRAVESSIA: f64 = 512.0;
const OLHAR_A_FRENTE_S: f64 = 3.0;
const EXTENSAO_MAXIMA: f64 = 4096.0;
/// Vizinhos baixados de longe no celular; o terceiro só no canto.
const DE_LONGE_CELULAR: usize = 2;

#[must_use]
pub fn indice(nome: &str) -> Option<(i32, i32)> {
    let (x, y) = nome.split_once('_')?;
    Some((x.parse().ok()?, y.parse().ok()?))
}

#[must_use]
pub fn nome(tx: i32, ty: i32) -> String {
    format!("{tx}_{ty}")
}

#[must_use]
pub fn do_ponto(p: [f64; 2]) -> String {
    contratos::medidas::mapa_em(p[0].floor() as i32, p[1].floor() as i32)
}

#[must_use]
pub fn origem(tile: &str) -> Option<[f64; 2]> {
    let (tx, ty) = indice(tile)?;
    Some([f64::from(tx - 20) * LADO, f64::from(ty - 18) * LADO])
}

#[must_use]
pub fn vizinhos(tile: &str) -> Vec<String> {
    let Some((tx, ty)) = indice(tile) else {
        return Vec::new();
    };
    (-1..=1)
        .flat_map(|dy| (-1..=1).map(move |dx| (dx, dy)))
        .filter(|&d| d != (0, 0))
        .map(|(dx, dy)| nome(tx + dx, ty + dy))
        .collect()
}

#[must_use]
pub fn distancia(p: [f64; 2], tile: &str) -> f64 {
    origem(tile).map_or(f64::INFINITY, |[x, y]| {
        let dx = (x - p[0]).max(0.0).max(p[0] - (x + LADO));
        let dy = (y - p[1]).max(0.0).max(p[1] - (y + LADO));
        dx.hypot(dy)
    })
}

/// Centro novo quando o ponto passou `H_TRAVESSIA` da borda num eixo.
#[must_use]
pub fn centro_com_histerese(p: [f64; 2], centro: &str) -> Option<String> {
    let (Some([ox, oy]), Some((tx, ty))) = (origem(centro), indice(centro)) else {
        return Some(do_ponto(p));
    };
    let eixo = |v: f64, min: f64, atual: i32, base: i32| {
        let passou = (min - v).max(v - (min + LADO)).max(0.0);
        if passou >= H_TRAVESSIA {
            base + (v / LADO).floor() as i32
        } else {
            atual
        }
    };
    let novo = nome(eixo(p[0], ox, tx, 20), eixo(p[1], oy, ty, 18));
    (novo != centro).then_some(novo)
}

/// 0 à frente, 1 de lado ou parado, 2 atrás.
fn lado_do_movimento(p: [f64; 2], v: [f64; 2], tile: &str) -> u8 {
    let rapidez = v[0].hypot(v[1]);
    let Some([ox, oy]) = origem(tile).filter(|_| rapidez >= 1.0) else {
        return 1;
    };
    let (cx, cy) = (ox + LADO / 2.0 - p[0], oy + LADO / 2.0 - p[1]);
    let cos = (cx * v[0] + cy * v[1]) / (cx.hypot(cy).max(1.0) * rapidez);
    match cos {
        c if c > 0.1 => 0,
        c if c < -0.1 => 2,
        _ => 1,
    }
}

/// Vizinhos que deveriam estar quentes, o melhor primeiro.
#[must_use]
pub fn escolher(
    p: [f64; 2],
    v: [f64; 2],
    centro: &str,
    celular: bool,
    disponivel: &HashSet<String>,
) -> Vec<String> {
    let lim = limites(celular);
    let alcance = lim.baixar + (v[0].hypot(v[1]) * OLHAR_A_FRENTE_S).min(EXTENSAO_MAXIMA);
    let Some((cx, cy)) = indice(centro) else {
        return Vec::new();
    };
    let mut lista: Vec<(u8, f64, String)> = vizinhos(centro)
        .into_iter()
        .filter_map(|t| {
            let d = distancia(p, &t);
            let diagonal = indice(&t).is_some_and(|(x, y)| x != cx && y != cy);
            (d <= alcance && disponivel.contains(&t) && !(celular && diagonal && d > lim.perto))
                .then(|| (lado_do_movimento(p, v, &t), d, t))
        })
        .collect();
    let valor = |x: &(u8, f64, String)| x.1 + f64::from(x.0) * PESO_DO_LADO;
    lista.sort_by(|a, b| valor(a).total_cmp(&valor(b)).then_with(|| a.2.cmp(&b.2)));
    lista.truncate(lim.quantos);
    lista
        .into_iter()
        .enumerate()
        .filter(|(i, (_, d, _))| !celular || *i < DE_LONGE_CELULAR || *d <= lim.perto)
        .map(|(_, (.., t))| t)
        .collect()
}

/// O que mudou num passo do rastreador.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct PassoDeZona {
    pub trocar_para: Option<String>,
    pub esquentar: Vec<String>,
    pub soltar: Vec<String>,
}

/// `createZoneTracker` do cliente anterior.
#[derive(Debug, Default)]
pub struct Rastreador {
    pub centro: Option<String>,
    /// Vizinhos quentes e desde quando estão longe.
    quentes: HashMap<String, Option<f64>>,
    pub celular: bool,
}

impl Rastreador {
    /// Os vizinhos quentes, o mais perto primeiro.
    pub fn quentes(&self, p: [f64; 2]) -> Vec<String> {
        let mut v: Vec<String> = self.quentes.keys().cloned().collect();
        v.sort_by(|a, b| {
            distancia(p, a)
                .total_cmp(&distancia(p, b))
                .then_with(|| a.cmp(b))
        });
        v
    }

    pub fn recomecar(&mut self, centro: Option<String>) -> Vec<String> {
        self.centro = centro;
        self.quentes.drain().map(|(t, _)| t).collect()
    }

    pub fn passo(
        &mut self,
        p: [f64; 2],
        v: [f64; 2],
        agora: f64,
        disponivel: &HashSet<String>,
    ) -> PassoDeZona {
        let mut saida = PassoDeZona::default();
        let lim = limites(self.celular);
        match &self.centro {
            None => self.centro = Some(do_ponto(p)),
            Some(c) => {
                if let Some(novo) = centro_com_histerese(p, c) {
                    // O que ficou para trás continua ali, agora como vizinho.
                    self.quentes.insert(c.clone(), None);
                    saida.trocar_para = Some(novo.clone());
                    self.quentes.remove(&novo);
                    self.centro = Some(novo);
                    self.quentes.retain(|t, _| {
                        let fica = distancia(p, t) <= lim.soltar;
                        if !fica {
                            saida.soltar.push(t.clone());
                        }
                        fica
                    });
                }
            }
        }
        let Some(centro) = self.centro.clone() else {
            return saida;
        };
        let queridos = escolher(p, v, &centro, self.celular, disponivel);
        self.quentes.retain(|t, fora| {
            if queridos.contains(t) || distancia(p, t) <= lim.soltar {
                *fora = None;
                return true;
            }
            let desde = *fora.get_or_insert(agora);
            let fica = agora - desde < SOLTA_APOS_S;
            if !fica {
                saida.soltar.push(t.clone());
            }
            fica
        });
        for t in &queridos {
            if self.quentes.contains_key(t) {
                continue;
            }
            if self.quentes.len() >= lim.quantos {
                // Abre vaga soltando o mais longe, se a troca valer a pena.
                let pior = self
                    .quentes
                    .keys()
                    .filter(|k| !queridos.contains(k))
                    .map(|k| (distancia(p, k), k.clone()))
                    .max_by(|a, b| a.0.total_cmp(&b.0));
                let Some((_, velho)) = pior.filter(|(d, _)| *d > distancia(p, t) + VANTAGEM) else {
                    continue;
                };
                self.quentes.remove(&velho);
                saida.soltar.push(velho);
            }
            self.quentes.insert(t.clone(), None);
            saida.esquentar.push(t.clone());
        }
        saida
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    const ELVEN: [f64; 2] = [46588.0, 60503.0];

    fn todos() -> HashSet<String> {
        vizinhos("21_19").into_iter().collect()
    }

    #[test]
    fn contas_de_tile() {
        assert_eq!(do_ponto(ELVEN), "21_19");
        assert_eq!(origem("21_19"), Some([32768.0, 32768.0]));
        assert_eq!(vizinhos("21_19").len(), 8);
        assert!((distancia(ELVEN, "21_20") - 5033.0).abs() < 1.0);
    }

    #[test]
    fn troca_so_512_para_dentro() {
        assert_eq!(centro_com_histerese([46588.0, 65600.0], "21_19"), None);
        assert_eq!(
            centro_com_histerese([46588.0, 66100.0], "21_19").as_deref(),
            Some("21_20")
        );
        // Canto: só o eixo fundo troca.
        assert_eq!(
            centro_com_histerese([65600.0, 66100.0], "21_19").as_deref(),
            Some("21_20")
        );
    }

    #[test]
    fn os_vizinhos_vem_de_longe_e_soltam_com_folga() {
        let mut r = Rastreador::default();
        // Bem no meio do mapa: os quatro lados já vêm.
        let meio = [49152.0, 49152.0];
        let mut p = r.passo(meio, [0.0, 0.0], 0.0, &todos());
        p.esquentar.sort();
        assert_eq!(p.esquentar, ["20_19", "21_18", "21_20", "22_19"]);
        // No canto oposto, 21_20 passa de 26 mil: só sai depois de 30 s.
        let so = HashSet::from(["21_20".to_owned()]);
        let mut r = Rastreador::default();
        r.passo(meio, [0.0; 2], 0.0, &so);
        let longe = [40000.0, 34000.0];
        assert!(r.passo(longe, [0.0; 2], 1.0, &so).soltar.is_empty());
        assert!(r.passo(longe, [0.0; 2], 30.0, &so).soltar.is_empty());
        assert_eq!(r.passo(longe, [0.0; 2], 31.5, &so).soltar, ["21_20"]);
    }

    #[test]
    fn andar_de_um_lado_para_o_outro_nao_troca_vizinhos() {
        let mut r = Rastreador::default();
        r.passo([49152.0, 49152.0], [0.0; 2], 0.0, &todos());
        let mut trocas = 0;
        for i in 1..400 {
            let lado = if (i / 10) % 2 == 0 { 1.0 } else { -1.0 };
            let v = [150.0 * lado, 90.0 * lado];
            let p = r.passo(
                [49152.0 + 900.0 * lado, 49152.0 + 600.0 * lado],
                v,
                f64::from(i),
                &todos(),
            );
            trocas += p.esquentar.len() + p.soltar.len();
        }
        assert_eq!(trocas, 0);
    }

    #[test]
    fn quem_ficou_para_tras_continua_quente() {
        let mut r = Rastreador::default();
        r.passo(ELVEN, [0.0, 120.0], 0.0, &todos());
        let mut mapas = todos();
        mapas.insert("21_19".into());
        let p = r.passo([46588.0, 66100.0], [0.0, 120.0], 1.0, &mapas);
        assert_eq!(p.trocar_para.as_deref(), Some("21_20"));
        assert!(!p.soltar.contains(&"21_19".to_owned()));
        assert_eq!(r.quentes([46588.0, 66100.0])[0], "21_19");
    }

    #[test]
    fn celular_traz_dois_e_sem_diagonal_longe_do_canto() {
        let e = escolher([64000.0, 56000.0], [0.0; 2], "21_19", true, &todos());
        assert_eq!(e, ["22_19", "21_20"]);
        let d = escolher([64000.0, 56000.0], [0.0; 2], "21_19", false, &todos());
        assert_eq!(d, ["22_19", "21_20", "22_20"]);
        // Perto do canto vem também a diagonal.
        let c = escolher([64000.0, 60503.0], [0.0; 2], "21_19", true, &todos());
        assert_eq!(c, ["22_19", "21_20", "22_20"]);
    }
}
