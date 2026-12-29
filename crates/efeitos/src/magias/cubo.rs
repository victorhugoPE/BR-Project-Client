//! O golpe do cúbico, como no cliente original (`ANCubics::NCubicSkillProcess`): a esfera pisca e,
//! quando o servidor vai aplicar o golpe, o efeito sai dela, não do dono.
use super::{Fase, Lancamento};
use crate::cena::Cena;
use crate::efeito::Lugar;
use crate::motor::Motor;
use crate::plano::{self, Plano};
use crate::voo::Voo;
use glam::Vec3;
use serde_json::json;

const CLARAO: &str = "s_u013_x";
/// `SetSizeScale` dos projéteis que saem da esfera.
const ESCALA_DO_PROJETIL: f32 = 0.6;
const BOLA_DO_DRENO: &str = "m_u003_b";

#[derive(Clone, Copy)]
enum Saida {
    Projetil(&'static str),
    /// Estouro na vítima e duas bolas voltando dela para o dono.
    Dreno,
    /// Classe na vítima e a altura em que nasce.
    NoAlvo(&'static str, Option<&'static str>),
}

/// Magia do cúbico: o id da esfera, a espera até sair e o que sai.
fn golpe(id: u32) -> Option<(u8, f64, Saida)> {
    use Saida::{Dreno, NoAlvo, Projetil};
    Some(match id {
        4049 => (1, 2.0, Projetil("m_u000_c")),
        4050 => (2, 1.8, Dreno),
        4051 => (3, 1.8, NoAlvo("m_u001_b", Some("feet"))),
        4052 => (4, 1.8, NoAlvo("m_u007_b", None)),
        4053..=4055 => (5, 1.8, NoAlvo("m_u018_b", None)),
        4164 => (6, 1.8, NoAlvo("m_u007_b", None)),
        4165 => (7, 2.0, Projetil("m_u037_d")),
        4166 => (8, 1.8, NoAlvo("s_u011_a", None)),
        5115 => (9, 1.8, NoAlvo("ph_hate_ta", Some("head"))),
        5116 => (9, 1.8, NoAlvo("m_u013_c", None)),
        _ => return None,
    })
}

#[derive(Debug, Clone)]
pub(crate) struct GolpeDoCubico {
    quem: i32,
    cubico: u8,
    alvo: i32,
    id: u32,
    nivel: u32,
    em: f64,
    clarao: Option<u32>,
}

impl Motor {
    fn esfera(&self, quem: i32, cubico: u8) -> Option<Vec3> {
        let dono = self.cubicos.iter().find(|d| d.quem == quem)?;
        dono.cubicos.iter().find(|c| c.id == cubico).map(|c| c.pos)
    }

    /// Verdadeiro se a magia é de uma esfera que o dono tem: o corpo dele não participa.
    pub(super) fn golpe_do_cubico(
        &mut self,
        cena: &dyn Cena,
        quem: i32,
        alvo: i32,
        id: u32,
        nivel: u32,
    ) -> bool {
        let Some((cubico, espera, _)) = golpe(id) else {
            return false;
        };
        let Some(pos) = self.esfera(quem, cubico) else {
            return false;
        };
        if cena.corpo(quem).is_none() {
            return false;
        }
        let clarao = self.montar(CLARAO, Lugar::Fixo, 1.0).map(|mut e| {
            (e.pos, e.dono) = (pos, Some(quem));
            self.por(e)
        });
        // A esfera recomeça: o golpe que ainda não saiu dela se perde.
        self.golpes_do_cubico
            .retain(|g| g.quem != quem || g.cubico != cubico);
        self.golpes_do_cubico.push(GolpeDoCubico {
            quem,
            cubico,
            alvo,
            id,
            nivel,
            em: self.agora + espera,
            clarao,
        });
        true
    }

    /// O golpe que venceu sem quadros (aba escondida) não sai.
    pub(super) fn descartar_golpes_do_cubico(&mut self) {
        let agora = self.agora;
        self.golpes_do_cubico.retain(|g| g.em > agora);
    }

    /// O clarão acompanha a esfera; na hora, o golpe sai.
    pub(crate) fn andar_golpes_do_cubico(&mut self, cena: &dyn Cena) {
        let mut i = 0;
        while i < self.golpes_do_cubico.len() {
            let g = &self.golpes_do_cubico[i];
            let (pos, clarao) = (self.esfera(g.quem, g.cubico), g.clarao);
            if let Some(pos) = pos
                && let Some(e) = clarao.and_then(|s| self.efeito(s))
            {
                e.pos = pos;
            }
            if self.agora < self.golpes_do_cubico[i].em {
                i += 1;
                continue;
            }
            let g = self.golpes_do_cubico.remove(i);
            if let Some(pos) = pos {
                self.sair_da_esfera(cena, &g, pos);
            }
        }
    }

    fn sair_da_esfera(&mut self, cena: &dyn Cena, g: &GolpeDoCubico, de: Vec3) {
        match golpe(g.id).map(|x| x.2) {
            Some(Saida::Projetil(classe)) => self.projetil_da_esfera(cena, g, classe, de),
            Some(Saida::Dreno) => self.dreno_da_esfera(cena, g),
            Some(Saida::NoAlvo(classe, at)) => {
                let efeito = json!({"cls": classe, "on": "target", "at": at, "fw": 1});
                self.nativo(cena, &efeito, g.quem, g.alvo, Fase::Solta);
            }
            None => {}
        }
    }

    fn projetil_da_esfera(&mut self, cena: &dyn Cena, g: &GolpeDoCubico, classe: &str, de: Vec3) {
        // O estouro é o que o plano do cliente dá à magia.
        let nativa = match plano::plano(&self.tabelas.nativo, Some(1), g.id, g.nivel) {
            Some(Plano::Legado(l)) => l.explosao,
            _ => Vec::new(),
        };
        self.serie = self.serie.wrapping_add(1);
        let numero = self.serie;
        self.lancamentos.push(Lancamento {
            numero,
            id: g.id,
            nivel: g.nivel,
            conjurador: g.quem,
            alvo: g.alvo,
            alvos: vec![g.alvo],
            explosao: Vec::new(),
            nativa,
            explodiu: false,
        });
        let (Some(vitima), Some(c)) = (cena.corpo(g.alvo), self.tabelas.classe(classe)) else {
            self.explodir(cena, numero, None);
            return;
        };
        let voo = Voo::novo(de, g.alvo, vitima.centro(), c.velocidade, c.aceleracao, 0.0);
        let Some(mut e) = self.montar(classe, Lugar::Voo(voo), ESCALA_DO_PROJETIL) else {
            self.explodir(cena, numero, None);
            return;
        };
        e.lancamento = Some(numero);
        e.dono = Some(g.quem);
        (e.pos, e.giro) = (voo.atual, voo.giro);
        self.por(e);
    }

    fn dreno_da_esfera(&mut self, cena: &dyn Cena, g: &GolpeDoCubico) {
        let estouro = json!({"cls": "m_u003_c", "on": "target"});
        self.nativo(cena, &estouro, g.quem, g.alvo, Fase::Solta);
        let (Some(vitima), Some(dono)) = (cena.corpo(g.alvo), cena.corpo(g.quem)) else {
            return;
        };
        let Some((vel, acel)) = plano::colocacao(&json!({"cls": BOLA_DO_DRENO}), false).dreno
        else {
            return;
        };
        let ida = dono.centro() - vitima.centro();
        let lado = Vec3::new(-ida.z, 0.0, ida.x).normalize_or_zero() * vitima.raio;
        for origem in [vitima.centro() + lado, vitima.centro() - lado] {
            let voo = Voo::novo(origem, g.quem, dono.centro(), Some(vel), Some(acel), 0.0);
            let Some(mut e) = self.montar(BOLA_DO_DRENO, Lugar::Voo(voo), 1.0) else {
                return;
            };
            e.dono = Some(g.quem);
            (e.pos, e.giro) = (voo.atual, voo.giro);
            self.por(e);
        }
    }
}

#[cfg(test)]
mod testes;
