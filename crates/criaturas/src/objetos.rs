//! O que não é ser mas se desenha como um: portas, portões, barcos e itens no chão. As regras
//! dizem onde cada um está; aqui viram instâncias dos mesmos lotes dos corpos.
use crate::corpo::{Acervo, ParteDoCorpo};
use crate::entrada::linear_de;
use contratos::modelo::{Alfa, Material, Modelo, No, Primitiva};
use glam::{Affine3A, Quat, Vec3};
use std::sync::Arc;

/// `spinRateRad(0)`: 0x83d70 unidades de giro por segundo.
pub const GIRO_DO_VOO_RAD_S: f32 = -(0x83d70 as f32) / 65536.0 * std::f32::consts::TAU;
/// Marcador de item sem malha: gira devagar (autoral no cliente anterior).
const GIRO_DO_MARCADOR_RAD_S: f32 = 1.6;
const ALTURA_DO_MARCADOR_M: f32 = 0.12;
pub const ALTURA_DO_NOME_DE_ITEM_M: f32 = 0.42;
/// Folga entre o topo da porta e a barra de vida.
const FOLGA_DA_BARRA_M: f32 = 0.4;

/// Um item no chão (`arquivos::drops::Largado`).
#[derive(Debug, Clone)]
pub struct ItemNoChao {
    /// `None`: sem malha, desenha o marcador.
    pub modelo: Option<Arc<Modelo>>,
    pub item_id: i32,
    /// `Largado::repouso`, unidades L2.
    pub repouso_uu: f32,
    /// `RegistroDeDrop::animacao` e `tipo`: dizem se e como gira no voo.
    pub animacao: i32,
    pub tipo: i32,
    /// Com a quantidade, como no cliente anterior (`Adena (46)`).
    pub nome: String,
}

impl ItemNoChao {
    /// Eixo do giro no voo, no espaço do item.
    #[must_use]
    pub fn eixo_do_giro(&self) -> Option<Vec3> {
        matches!(self.animacao, 1 | 2).then_some(if self.tipo == 2 { Vec3::X } else { Vec3::Z })
    }
}

#[derive(Debug)]
pub(crate) struct Item {
    pub dados: ItemNoChao,
    pub pos: Vec3,
    pub voando: bool,
    giro: f32,
    giro_do_marcador: f32,
}

#[derive(Debug)]
pub(crate) struct Objeto {
    pub partes: Vec<ParteDoCorpo>,
    pub matriz: Affine3A,
    pub visivel: bool,
    pub item: Option<Item>,
    /// `(vida, máxima)` quando o servidor manda mostrar.
    pub vida: Option<(i32, i32)>,
    /// Caixa no espaço do objeto.
    pub caixa: (Vec3, Vec3),
}

impl Objeto {
    pub fn novo(acervo: &mut Acervo, modelos: &[Arc<Modelo>]) -> Self {
        let (partes, caixa) = acervo.montar_objeto(modelos);
        Self {
            partes,
            matriz: Affine3A::IDENTITY,
            visivel: true,
            item: None,
            vida: None,
            caixa,
        }
    }

    pub fn item(acervo: &mut Acervo, dados: ItemNoChao, pos: Vec3) -> Self {
        let modelo = dados
            .modelo
            .clone()
            .unwrap_or_else(|| acervo.marcador(dados.item_id));
        let mut o = Self::novo(acervo, std::slice::from_ref(&modelo));
        o.item = Some(Item {
            dados,
            pos,
            voando: false,
            giro: 0.0,
            giro_do_marcador: 0.0,
        });
        o.avancar(0.0);
        o
    }

    /// Gira o item em voo (e o marcador) e refaz a matriz dele.
    pub fn avancar(&mut self, dt: f32) {
        let Some(i) = &mut self.item else {
            return;
        };
        let eixo = i.dados.eixo_do_giro();
        if i.voando && eixo.is_some() {
            i.giro += GIRO_DO_VOO_RAD_S * dt;
        } else {
            i.giro = 0.0;
        }
        i.giro_do_marcador += GIRO_DO_MARCADOR_RAD_S * dt;
        let corpo = Affine3A::from_rotation_translation(
            Quat::from_axis_angle(eixo.unwrap_or(Vec3::Z), i.giro),
            i.pos,
        );
        let dentro = if i.dados.modelo.is_some() {
            Affine3A::from_translation(Vec3::Y * i.dados.repouso_uu * 0.01)
        } else {
            Affine3A::from_rotation_translation(
                Quat::from_rotation_y(i.giro_do_marcador),
                Vec3::Y * ALTURA_DO_MARCADOR_M,
            )
        };
        self.matriz = corpo * dentro;
    }

    /// Esfera em volta do objeto na cena, para o corte.
    #[must_use]
    pub fn esfera(&self) -> (Vec3, f32) {
        let (min, max) = self.caixa;
        let escala = self.matriz.matrix3.x_axis.length();
        (
            self.matriz.transform_point3((min + max) * 0.5),
            (max - min).length() * 0.5 * escala.max(1.0),
        )
    }

    /// Onde fica a barra de vida de uma porta.
    #[must_use]
    pub fn ponto_da_barra(&self) -> Vec3 {
        let (min, max) = self.caixa;
        let (mut lo, mut hi) = (Vec3::splat(f32::MAX), Vec3::splat(f32::MIN));
        for i in 0..8u8 {
            let canto = Vec3::new(
                if i & 1 == 0 { min.x } else { max.x },
                if i & 2 == 0 { min.y } else { max.y },
                if i & 4 == 0 { min.z } else { max.z },
            );
            let p = self.matriz.transform_point3(canto);
            lo = lo.min(p);
            hi = hi.max(p);
        }
        Vec3::new(
            (lo.x + hi.x) * 0.5,
            hi.y + FOLGA_DA_BARRA_M,
            (lo.z + hi.z) * 0.5,
        )
    }
}

/// O octaedro do cliente anterior para item sem malha: amarelo (adena), azul (1000 a 1999) ou pardo.
pub(crate) fn marcador(item_id: i32) -> Modelo {
    let (cor, brilho, raio) = match item_id {
        57 => ([0xfa, 0xcc, 0x15], [0x5a, 0x4a, 0x10], 0.08),
        1000..2000 => ([0x38, 0xbd, 0xf8], [0x2a, 0x22, 0x10], 0.09),
        _ => ([0xd8, 0xc4, 0x8a], [0x2a, 0x22, 0x10], 0.09),
    };
    let mut p = Primitiva {
        material: Some(0),
        ..Primitiva::default()
    };
    for sx in [-1.0, 1.0] {
        for sy in [-1.0, 1.0] {
            for sz in [-1.0, 1.0] {
                let normal = Vec3::new(sx, sy, sz).normalize().to_array();
                let [x, mut y, mut z] = [
                    [sx * raio, 0.0, 0.0],
                    [0.0, sy * raio, 0.0],
                    [0.0, 0.0, sz * raio],
                ];
                // Todas as faces viradas para fora, senão metade acende pelo avesso.
                if sx * sy * sz < 0.0 {
                    std::mem::swap(&mut y, &mut z);
                }
                p.posicoes.extend([x, y, z]);
                p.normais.extend([normal; 3]);
            }
        }
    }
    let [r, g, b, _] = linear_de(cor);
    Modelo {
        materiais: vec![Material {
            nome: "marcador".into(),
            textura: None,
            alfa: Alfa::Opaco,
            dois_lados: true,
            cor: [r, g, b, 1.0],
            // `MeshLambertMaterial` com brilho próprio: sem o reflexo do sol.
            extras: serde_json::json!({ "fosco": true, "emissivo": linear_de(brilho) }),
        }],
        primitivas: vec![p],
        nos: vec![No {
            nome: "marcador".into(),
            pai: None,
            posicao: Vec3::ZERO,
            giro: Quat::IDENTITY,
            escala: Vec3::ONE,
            primitivas: vec![0],
            pele: None,
        }],
        ..Modelo::default()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn item_gira_so_voando_e_para_reto_no_chao() {
        let dados = ItemNoChao {
            modelo: None,
            item_id: 57,
            repouso_uu: 3.0,
            animacao: 1,
            tipo: 2,
            nome: "Adena".into(),
        };
        assert_eq!(dados.eixo_do_giro(), Some(Vec3::X));
        let mut acervo = Acervo::default();
        let mut o = Objeto::item(&mut acervo, dados, Vec3::X);
        assert_eq!(o.partes.len(), 1);
        let item = o.item.as_mut().unwrap();
        item.voando = true;
        o.avancar(0.1);
        assert!(o.item.as_ref().unwrap().giro < -4.0);
        o.item.as_mut().unwrap().voando = false;
        o.avancar(0.1);
        assert_eq!(o.item.as_ref().unwrap().giro, 0.0);
        assert!((o.matriz.translation.y - ALTURA_DO_MARCADOR_M).abs() < 1e-6);
        assert!(o.ponto_da_barra().y > 0.5);
    }

    #[test]
    fn faces_do_marcador_viradas_para_fora() {
        let m = marcador(57);
        for tri in m.primitivas[0].posicoes.chunks(3) {
            let [a, b, c] = [tri[0], tri[1], tri[2]].map(Vec3::from);
            assert!((b - a).cross(c - a).dot(a + b + c) > 0.0, "{tri:?}");
        }
    }
}
