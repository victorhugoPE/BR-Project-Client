//! Ganchos dos efeitos de monstro: modelo pronto e troca de animação.
use crate::cena_fx::CenaFx;
use crate::npcs::Classe;
use contratos::cena::{Gesto, Tipo};
use criaturas::Criaturas;
use efeitos::Efeitos;
use regras::{Aparencia, Jogo};
use std::cell::RefCell;
use std::collections::HashMap;

#[derive(Default)]
struct Monstros {
    classes: HashMap<u32, Classe>,
    /// Quem já avisou que está pronto, e a animação em curso.
    vistos: HashMap<i32, &'static str>,
}

thread_local! {
    static MONSTROS: RefCell<Monstros> = RefCell::new(Monstros::default());
}

/// Tabela nova (ou placa nova): todos se apresentam de novo.
pub(super) fn tabela(classes: HashMap<u32, Classe>) {
    MONSTROS.set(Monstros {
        classes,
        vistos: HashMap::new(),
    });
}

fn animacao(gesto: Gesto) -> &'static str {
    match gesto {
        Gesto::Andando => "walk",
        Gesto::Correndo => "run",
        Gesto::Atacando => "attack",
        Gesto::Conjurando => "cast",
        Gesto::Morto => "die",
        _ => "idle",
    }
}

fn npc_id(jogo: &Jogo, id: i32) -> Option<u32> {
    match jogo.aparencia(id)? {
        Aparencia::Npc(n) => u32::try_from(n.npc_id?).ok(),
        _ => None,
    }
}

/// Uma vez por quadro.
pub(super) fn avancar(
    efeitos: &mut Efeitos,
    jogo: &Jogo,
    criaturas: &Criaturas,
    cena: &CenaFx<'_>,
) {
    MONSTROS.with_borrow_mut(|m| {
        if m.classes.is_empty() {
            return;
        }
        for s in jogo.seres() {
            // A marca de chão dos symbols (13018 a 13030) não tem animação e fica de fora: é uma cúpula
            // de 4,9 m que esconde quem está nela (foto de 28/12).
            if s.tipo != Tipo::Npc || criaturas.animacao(s.id).is_none() {
                continue;
            }
            let agora = animacao(s.gesto);
            let antes = m.vistos.insert(s.id, agora);
            if antes.is_none()
                && let Some(n) = npc_id(jogo, s.id)
                && let Some(c) = m.classes.get(&n)
            {
                efeitos.motor.npc_pronto(cena, s.id, n, &c.nome);
            }
            if antes != Some(agora) {
                efeitos.motor.npc_animou(cena, s.id, agora);
            }
        }
        m.vistos.retain(|&id, _| jogo.corpo(id).is_some());
    });
}
