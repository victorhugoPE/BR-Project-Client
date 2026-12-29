//! Tronos (cliente anterior `app/player-state.js`): sentar mira o trono ao alcance, e quem o servidor
//! senta aparece nele. O servidor nunca move o corpo para lá: levantar devolve ao lugar.
use super::Jogo;
use crate::corpo::{l2, para_l2};
use rede::Pedido;
use rede::mensagem::{Cadeira, ObjetoEstatico};
use std::collections::{BTreeMap, HashMap};

/// Unidades L2 (`Npc.INTERACTION_DISTANCE`).
const ALCANCE_DO_TRONO: f64 = 150.0;
/// Quanto se espera pelo corpo de quem ainda não apareceu (cliente anterior: 30 tentativas de 0,5 s).
const ESPERA_S: f64 = 15.0;

#[derive(Debug, Default)]
pub(super) struct Tronos {
    /// staticId -> (objId, posição L2).
    tronos: BTreeMap<i32, (i32, [i32; 3])>,
    /// id -> (posição L2, até quando esperar).
    esperando: HashMap<i32, ([i32; 3], f64)>,
}

impl Tronos {
    pub fn limpar(&mut self) {
        self.tronos.clear();
        self.esperando.clear();
    }

    pub fn esquecer(&mut self, id: i32) {
        self.esperando.remove(&id);
    }

    pub fn objeto(&mut self, o: &ObjetoEstatico) {
        if let Some(x) = o.x {
            self.tronos.insert(o.static_id, (o.obj_id, [x, o.y, o.z]));
        }
    }

    pub fn sentar(&mut self, c: &Cadeira, agora: f64) {
        if let Some(x) = c.x {
            self.esperando
                .insert(c.id, ([x, c.y, c.z], agora + ESPERA_S));
        }
    }
}

impl Jogo {
    /// Antes de sentar: o servidor tira o trono do alvo atual.
    pub(super) fn mirar_trono(&mut self) {
        let Some(eu) = self
            .meu_corpo()
            .filter(|c| !c.sentado)
            .map(|c| para_l2(c.pos))
        else {
            return;
        };
        let perto = self.tronos.tronos.values().find(|(_, p)| {
            let d = [0, 1, 2].map(|i| f64::from(p[i] - eu[i]));
            d[0].hypot(d[1]).hypot(d[2]) <= ALCANCE_DO_TRONO
        });
        if let Some(&(id, _)) = perto {
            self.saidas.push(Pedido::Target { id });
        }
    }

    pub(super) fn passo_dos_tronos(&mut self) {
        let agora = self.agora;
        let seres = &mut self.seres;
        self.tronos.esperando.retain(|id, (p, ate)| {
            let Some(c) = seres.mudar(*id) else {
                return agora < *ate;
            };
            c.antes_da_cadeira.get_or_insert(c.pos);
            c.pos = l2(p[0], p[1], p[2]);
            false
        });
    }

    /// `changeWait` de quem levantou.
    pub(super) fn sair_do_trono(&mut self, id: i32) {
        self.tronos.esquecer(id);
        if let Some(c) = self.seres.mudar(id)
            && let Some(p) = c.antes_da_cadeira.take()
        {
            c.pos = p;
        }
    }

    /// Morreu ou foi levado: o trono ficou para trás.
    pub(super) fn largar_trono(&mut self, id: i32) {
        self.tronos.esquecer(id);
        if let Some(c) = self.seres.mudar(id) {
            c.antes_da_cadeira = None;
        }
    }
}
