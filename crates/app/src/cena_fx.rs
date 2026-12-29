//! O que os efeitos perguntam ao jogo: onde está cada ser, o chão e quem está atrás de parede.
use contratos::cena::{Gesto, Tipo};
use contratos::medidas::L2_PARA_M;
use criaturas::Criaturas;
use efeitos::{Cena, Corpo};
use glam::{Quat, Vec3};
use regras::{Aparencia, Cenario, Jogo};
use std::collections::HashSet;

pub struct CenaFx<'a> {
    pub jogo: &'a Jogo,
    pub cenario: &'a dyn Cenario,
    /// Os corpos desenhados, donos dos ossos.
    pub criaturas: &'a Criaturas,
    /// Quem atacou por último de arco (`attackType` `BOW`): monstro não tem tabela de item.
    pub arqueiros: &'a HashSet<i32>,
}

/// `handness` do cliente anterior (`efeitos::Corpo::arma`) pelo tipo da arma (`itemtypes.json`).
fn empunhadura(tipo: Option<&str>) -> u8 {
    match tipo {
        Some("BOW") => 5,
        Some("POLE") => 4,
        Some("DUAL") => 3,
        Some("BIGSWORD" | "BIGBLUNT") => 2,
        Some("FIST" | "DUALFIST") => 7,
        _ => 1,
    }
}

/// Mão direita e escudo.
fn equipamento(jogo: &Jogo, id: i32) -> (u8, bool) {
    let item = |p: &Option<rede::mensagem::Paperdoll>, nome: &str| {
        p.as_ref()
            .and_then(|p| p.get(nome))
            .and_then(serde_json::Value::as_i64)
            .and_then(|v| i32::try_from(v).ok())
            .filter(|v| *v > 0)
    };
    let p = match jogo.aparencia(id) {
        Some(Aparencia::Eu(p)) => &p.paperdoll,
        Some(Aparencia::Jogador(p)) => &p.paperdoll,
        _ => return (0, false),
    };
    let arma = item(p, "rhand").map_or(0, |i| empunhadura(jogo.tipo_de_arma(i)));
    (arma, item(p, "lhand").is_some())
}

impl Cena for CenaFx<'_> {
    fn corpo(&self, id: i32) -> Option<Corpo> {
        let c = self.jogo.corpo(id)?;
        let (mut arma, escudo) = equipamento(self.jogo, id);
        if self.arqueiros.contains(&id) {
            arma = empunhadura(Some("BOW"));
        }
        Some(Corpo {
            pes: c.visto().as_vec3(),
            giro: c.giro_visto() as f32,
            raio: c.raio as f32 * L2_PARA_M,
            altura: c.meia_altura as f32 * L2_PARA_M,
            morto: c.morto || c.gesto == Gesto::Morto,
            npc: c.tipo == Tipo::Npc,
            arma,
            escudo,
        })
    }

    fn ritmo_de_conjuracao(&self, id: i32) -> f32 {
        self.jogo.corpo(id).map_or(1.0, |c| c.ritmo as f32)
    }

    fn osso(&self, id: i32, nome: &str) -> Option<(Vec3, Quat)> {
        let (_, giro, pos) = self
            .criaturas
            .matriz_do_osso(id, nome)?
            .to_scale_rotation_translation();
        Some((pos, giro))
    }

    fn chao(&self, x: f32, z: f32, y: f32) -> Option<f32> {
        self.jogo
            .altura_do_chao(self.cenario, f64::from(x), f64::from(y), f64::from(z))
            .map(|h| h as f32)
    }

    fn escondido(&self, id: i32) -> bool {
        self.jogo.corpo(id).is_some_and(|c| c.escondido)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;

    #[test]
    fn arco_na_mao_vale_cinco_e_so_com_a_tabela_de_itens() {
        let mut j = Jogo::novo();
        j.receber_recebida(
            &rede::interpretar(
                r#"{"op":"enterWorld","char":{"id":1,"name":"a","x":0,"y":0,"z":0,
                    "paperdoll":{"rhand":14,"lhand":0}}}"#,
            ),
            0.0,
        );
        assert_eq!(equipamento(&j, 1), (1, false));
        j.carregar_armas("{}", r#"{"weapon":{"14":"BOW"}}"#)
            .unwrap();
        assert_eq!(equipamento(&j, 1), (5, false));
    }
}
