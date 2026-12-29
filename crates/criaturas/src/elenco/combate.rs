//! O tempo do golpe e da magia que o servidor mandou.
use super::{Conjuracao, Elenco};
use crate::anim::conjuracao::{FaseDaTabela, Horario, fases_da_animacao, planejar};
use crate::anim::escolha::clipe_do_ataque;
use crate::anim::golpe::{PlanoDeGolpe, TipoDeAtaque, plano};
use crate::preparado::ModeloPreparado;

/// Mais lento que isto o monstro parece parado: antes do gesto ele espera em guarda.
const RITMO_MINIMO_DO_GESTO: f32 = 0.4;

/// Heroic Valor: o `social_atk` (`spAtk28`) não está no `pawnanim.json`; vem nos clipes do jogador.
fn gesto_fora_da_tabela(modelo: &ModeloPreparado, c: &Conjuracao) -> Option<Horario> {
    const VAGA: &str = "spAtk28";
    // Só serve para saber quantos quadros tem o clipe: ele toca inteiro no tempo da magia.
    const TAXA: f32 = 30.0;
    if fases_da_animacao(&c.animacao)? != [VAGA] {
        return None;
    }
    let i = modelo.nomes_dos_clipes.iter().position(|n| n == VAGA)?;
    let fase = FaseDaTabela {
        clipe: VAGA.to_owned(),
        quadros: (modelo.clipes.get(i)?.duracao * TAXA).round() as u32 + 1,
        taxa: TAXA,
        contato: None,
    };
    planejar(&c.animacao, c.estilo, c.hit_time_ms, c.taxa, &[Some(fase)])
}

/// Sem semente do relógio: só precisa variar.
fn sortear(estado: &mut u32) -> u8 {
    *estado = estado.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
    (*estado >> 24) as u8
}

impl Elenco {
    /// Ritmo do golpe para o contato cair no `hitDelay`. Vale até o próximo.
    pub fn golpear(&mut self, id: i32, hit_delay_ms: f32, tipo: TipoDeAtaque, ritmo_reserva: f32) {
        let Some(vivo) = self.seres.get_mut(&id) else {
            return;
        };
        let Some(corpo) = &vivo.corpo else { return };
        let modelo = &self.acervo.modelos[corpo.base];
        let clipe = match corpo.npc {
            Some(n) => n.atacar,
            None => {
                vivo.ataque = sortear(&mut self.sorteio) % 3;
                clipe_do_ataque(&modelo.nomes_dos_clipes, vivo.ataque, corpo.postura)
            }
        };
        let Some(clipe) = clipe else { return };
        let contato = self
            .tabela
            .as_ref()
            .filter(|_| corpo.npc.is_none())
            .and_then(|t| t.contato(&corpo.id_modelo, &modelo.nomes_dos_clipes[clipe]));
        vivo.atraso_s = 0.0;
        vivo.golpe = Some(plano(
            modelo.clipes[clipe].duracao,
            contato,
            ritmo_reserva,
            Some(hit_delay_ms),
            tipo,
        ));
    }

    /// O horário da magia ainda corre.
    pub fn no_gesto_da_magia(&self, id: i32) -> bool {
        self.seres.get(&id).is_some_and(|v| v.horario.is_some())
    }

    /// Conjuração quebrada ou cancelada: o corpo larga o gesto.
    pub fn largar_conjuracao(&mut self, id: i32) {
        if let Some(vivo) = self.seres.get_mut(&id) {
            vivo.horario = None;
            vivo.cauda = None;
        }
    }

    /// Jogador: horário das fases. NPC: o clipe de ataque encolhido ou esticado para acabar no
    /// `hitTime`, desde o começo da magia como no original.
    pub fn conjurar(&mut self, id: i32, c: &Conjuracao) {
        let Some(vivo) = self.seres.get_mut(&id) else {
            return;
        };
        let Some(corpo) = &vivo.corpo else { return };
        match corpo.npc {
            None => {
                let da_tabela = self.tabela.as_ref().and_then(|t| {
                    t.horario(
                        &corpo.id_modelo,
                        corpo.postura,
                        &c.animacao,
                        c.estilo,
                        c.hit_time_ms,
                        c.taxa,
                    )
                });
                vivo.horario =
                    da_tabela.or_else(|| gesto_fora_da_tabela(&self.acervo.modelos[corpo.base], c));
                if let (Some(t), Some(h)) = (&self.tabela, &vivo.horario) {
                    let sons = t.sons_do_gesto(&corpo.id_modelo, h);
                    if !sons.is_empty() {
                        self.sons_do_gesto.push((id, sons));
                    }
                }
            }
            Some(n) => {
                let nomes = &self.acervo.modelos[corpo.base].nomes_dos_clipes;
                vivo.sequencia = corpo.magias.get(&c.skill).copied().or_else(|| {
                    nomes
                        .iter()
                        .position(|x| x.eq_ignore_ascii_case(&c.animacao))
                });
                let Some(clipe) = vivo.sequencia.or(n.atacar) else {
                    return;
                };
                let dur = self.acervo.modelos[corpo.base].clipes[clipe].duracao;
                let hit = c.hit_time_ms as f32 / 1000.0;
                let ritmo = if hit > 0.0 {
                    (dur / hit).max(RITMO_MINIMO_DO_GESTO)
                } else {
                    1.0
                };
                vivo.atraso_s = (hit - dur / ritmo).max(0.0);
                vivo.golpe = Some(PlanoDeGolpe {
                    ritmo,
                    contato_ms: None,
                    fim_ms: dur / ritmo * 1000.0,
                    cauda: None,
                });
            }
        }
    }
}
