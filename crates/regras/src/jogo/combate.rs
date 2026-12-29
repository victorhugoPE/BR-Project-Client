//! Alvo, clique num ser, próximo alvo e saque (cliente anterior `app/combat.js`).
use super::{Aviso, Jogo};
use crate::corpo::{M, para_l2};
use contratos::cena::Tipo;
use rede::Pedido;

/// Autoral no cliente anterior (o original usa 200 e quase nunca trocava).
const RAIO_PROXIMO_ALVO: f64 = 900.0;
/// `PICKUP_RANGE` e `PET_PICKUP_RANGE` do cliente anterior.
const ALCANCE_DE_PEGAR: f64 = 200.0;

impl Jogo {
    pub(super) fn atacavel(&self, id: i32) -> bool {
        self.seres
            .ver(id)
            .is_some_and(|c| c.tipo == Tipo::Npc && c.atacavel == Some(true))
    }

    /// Primeiro toque seleciona; o segundo ataca (monstro) ou conversa. Item e cadáver: ação.
    pub fn clicar(&mut self, id: i32) {
        if self.observando() {
            return;
        }
        if self.quedas.iter().any(|q| q.id == id) {
            self.saidas.push(Pedido::Target { id });
            return;
        }
        let Some((tipo, morto)) = self.seres.ver(id).map(|c| (c.tipo, c.morto)) else {
            return;
        };
        if Some(id) == self.eu.id {
            return;
        }
        let pedido = if morto {
            Pedido::Target { id }
        } else if self.alvo != Some(id) {
            self.alvo = Some(id);
            Pedido::Target { id }
        } else if tipo == Tipo::Jogador || !self.atacavel(id) {
            Pedido::Talk { id }
        } else {
            Pedido::Attack { id }
        };
        self.saidas.push(pedido);
    }

    /// O atacável vivo mais perto que esteja além do alvo atual; no fim, volta ao primeiro.
    pub fn proximo_alvo(&mut self) {
        let Some(eu) = self.meu_corpo().map(|c| c.pos) else {
            return;
        };
        let alvo = self.alvo;
        let distancia = |id: i32| {
            let p = self.seres.ver(id)?.pos;
            let d = p.distance(eu) / M;
            (d < RAIO_PROXIMO_ALVO).then_some(d)
        };
        let atual = alvo.filter(|id| self.atacavel(*id)).and_then(distancia);
        let candidatos = self.seres.lista.iter().filter(|c| {
            !c.morto && Some(c.id) != alvo && c.tipo == Tipo::Npc && c.atacavel == Some(true)
        });
        let (mut primeiro, mut depois) = (None::<(f64, i32)>, None::<(f64, i32)>);
        for c in candidatos {
            let Some(d) = distancia(c.id) else { continue };
            if primeiro.is_none_or(|(m, _)| d < m) {
                primeiro = Some((d, c.id));
            }
            if atual.is_some_and(|a| d > a) && depois.is_none_or(|(m, _)| d < m) {
                depois = Some((d, c.id));
            }
        }
        match depois.or(primeiro) {
            Some((_, id)) => self.clicar(id),
            None => self.avisos.push(if atual.is_some() {
                Aviso::NenhumOutroAlvoPorPerto
            } else {
                Aviso::NenhumAlvoPorPerto
            }),
        }
    }

    /// Ação 18: o mascote pega o item mais perto dele, até 200 unidades.
    pub(super) fn mascote_pega(&mut self) {
        let mascote = self
            .mascotes()
            .iter()
            .rev()
            .find_map(|id| self.seres.ver(*id));
        let Some(onde) = mascote.map(|c| para_l2(c.pos)) else {
            self.avisos.push(Aviso::SemMascote);
            return;
        };
        if let Some(item_id) = self.item_perto_de(onde) {
            self.saidas.push(Pedido::PetPickup { item_id });
        }
    }

    fn item_perto_de(&self, onde: [i32; 3]) -> Option<i32> {
        self.quedas
            .iter()
            .map(|q| {
                let p = para_l2(q.pos.as_dvec3());
                (
                    f64::from(p[0] - onde[0]).hypot(f64::from(p[1] - onde[1])),
                    q.id,
                )
            })
            .filter(|(d, _)| *d <= ALCANCE_DE_PEGAR)
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map(|(_, id)| id)
    }

    /// Saqueia o alvo morto (tecla F).
    pub(super) fn saquear_alvo(&mut self) {
        if let Some(id) = self.alvo
            && self.seres.ver(id).is_some_and(|c| c.morto)
        {
            self.saidas.push(Pedido::Target { id });
        }
    }

    /// Pega o item mais perto, até 200 unidades.
    pub fn pegar_o_mais_perto(&mut self) {
        let Some(eu) = self.meu_corpo().map(|c| para_l2(c.pos)) else {
            return;
        };
        if let Some(id) = self.item_perto_de(eu) {
            self.saidas.push(Pedido::Target { id });
        }
    }

    /// Tira o alvo e avisa o servidor (Esc).
    pub fn cancelar_alvo(&mut self) {
        if self.alvo.take().is_some() {
            self.saidas.push(Pedido::CancelTarget);
        }
    }
}
