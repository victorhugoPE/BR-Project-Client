//! Cercas de duelo e de evento (`worldfx-figures.js`): linhas de um ponto de largura, cor
//! `0xc9a55a`. Paradas; o servidor manda um objeto por 24 unidades de altura no mesmo lugar.
use glam::Vec3;

/// O pacote não traz a altura; 48 deixa uma cerca só visível.
const CAMADA: i32 = 24;
const ALTURA_MINIMA: i32 = 48;
const PASSO_DOS_POSTES: f64 = 100.0;
const MAXIMO_POR_LADO: f64 = 40.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cerca {
    /// 1: colunas nos cantos; 2: postes e travessas.
    pub tipo: i32,
    /// Centro, em unidades L2.
    pub lugar: [i32; 3],
    pub tamanho: [i32; 2],
}

/// Pontas dos segmentos, na cena (metros).
#[must_use]
pub fn segmentos(c: &Cerca, camadas: usize) -> Vec<[Vec3; 2]> {
    if c.tipo != 1 && c.tipo != 2 {
        return Vec::new();
    }
    let [x, y, z] = c.lugar.map(f64::from);
    let [meio_x, meio_y] = c.tamanho.map(|t| f64::from(t) / 2.0);
    let topo = z + f64::from(ALTURA_MINIMA.max(CAMADA * camadas as i32));
    let cantos = [
        [x - meio_x, y - meio_y],
        [x + meio_x, y - meio_y],
        [x + meio_x, y + meio_y],
        [x - meio_x, y + meio_y],
    ];
    let cena = |p: [f64; 2], h: f64| Vec3::new(p[0] as f32, h as f32, -p[1] as f32) * 0.01;
    let mut saida = Vec::new();
    for (i, a) in cantos.iter().enumerate() {
        let b = cantos[(i + 1) % 4];
        let postes = if c.tipo == 2 {
            let lado = (b[0] - a[0]).hypot(b[1] - a[1]);
            (lado / PASSO_DOS_POSTES)
                .round()
                .clamp(1.0, MAXIMO_POR_LADO)
        } else {
            1.0
        };
        for p in 0..postes as u32 {
            let t = f64::from(p) / postes;
            let q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
            saida.push([cena(q, z), cena(q, topo)]);
        }
        if c.tipo == 2 {
            for h in [topo, (z + topo) / 2.0] {
                saida.push([cena(*a, h), cena(b, h)]);
            }
        }
    }
    saida
}

/// Uma cerca por lugar, com os objetos que a formam.
#[derive(Debug, Default)]
pub struct Cercas {
    lugares: Vec<(Cerca, Vec<i32>)>,
    segmentos: Vec<[Vec3; 2]>,
}

impl Cercas {
    pub fn por(&mut self, id: i32, cerca: Cerca) {
        self.tirar(id);
        let mesmo = |c: &Cerca| c.lugar == cerca.lugar && c.tamanho == cerca.tamanho;
        match self.lugares.iter_mut().find(|l| mesmo(&l.0)) {
            Some(l) => {
                l.0 = cerca;
                l.1.push(id);
            }
            None => self.lugares.push((cerca, vec![id])),
        }
        self.refazer();
    }

    pub fn tirar(&mut self, id: i32) {
        let Some(i) = self.lugares.iter().position(|l| l.1.contains(&id)) else {
            return;
        };
        self.lugares[i].1.retain(|&o| o != id);
        if self.lugares[i].1.is_empty() {
            self.lugares.remove(i);
        }
        self.refazer();
    }

    fn refazer(&mut self) {
        self.segmentos = self
            .lugares
            .iter()
            .flat_map(|(c, ids)| segmentos(c, ids.len()))
            .collect();
    }

    #[must_use]
    pub fn segmentos(&self) -> &[[Vec3; 2]] {
        &self.segmentos
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    const DUELO: Cerca = Cerca {
        tipo: 2,
        lugar: [1000, 2000, -300],
        tamanho: [200, 100],
    };

    #[test]
    fn colunas_nos_cantos_ou_postes_e_travessas() {
        let colunas = segmentos(&Cerca { tipo: 1, ..DUELO }, 1);
        assert_eq!(colunas.len(), 4);
        assert_eq!(colunas[0][0], Vec3::new(9.0, -3.0, -19.5));
        assert_eq!(colunas[0][1], Vec3::new(9.0, -2.52, -19.5));
        // Lados de 200 e 100: 2 e 1 postes, e duas travessas por lado.
        assert_eq!(segmentos(&DUELO, 1).len(), 6 + 8);
        assert!(segmentos(&Cerca { tipo: 0, ..DUELO }, 1).is_empty());
    }

    #[test]
    fn um_lugar_um_desenho_mais_alto_a_cada_objeto() {
        let mut c = Cercas::default();
        for id in [1, 2, 3] {
            c.por(id, DUELO);
        }
        assert_eq!(c.segmentos().len(), 14);
        assert_eq!(c.segmentos()[0][1].y, -2.28);
        for id in [1, 2, 3] {
            c.tirar(id);
        }
        assert!(c.segmentos().is_empty());
    }
}
