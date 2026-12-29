//! A borda da visão do servidor. O BRProject reparte o mundo em quadrados de 2048 (L2) e mostra
//! os do quadrado do jogador e os oito em volta: cruzar a linha apaga de uma vez tudo o que ficou
//! do outro lado, a partir de 20 m, e voltar manda tudo de novo. Quem caça indo e vindo perto da
//! linha via grupos de monstros piscando (medido no jogo do dono, 25/12: 6 voltaram em 3,8 s).
//!
//! O monstro vivo que sai assim fica na tela, parado e sem poder ser escolhido, até o servidor
//! mandá-lo de novo ou ser certo que não está mais lá.
use super::Jogo;
use crate::corpo::{Corpo, M};
use contratos::cena::Tipo;

const QUADRADO: f64 = 2048.0;
/// Mais perto que isto, o servidor tirou por outro motivo (morreu, foi embora).
const LONGE: f64 = 1800.0;
/// O servidor já deveria tê-lo mandado há este tempo: não está mais lá.
const DEVERIA_TER_VOLTADO_S: f64 = 2.0;
/// A posição do servidor e a da tela diferem um pouco: folga dos dois lados da linha.
const FOLGA: f64 = 250.0;
const MAXIMO_S: f64 = 60.0;
const DISTANCIA_MAXIMA: f64 = 6000.0;

#[derive(Debug, Clone, Copy)]
pub struct Fantasma {
    desde: f64,
    /// Desde quando o servidor o mostraria, se ainda existisse.
    a_vista: Option<f64>,
}

/// O servidor mostra `alvo` a quem está em `eu` (um eixo), com folga?
fn mostra(eu: f64, alvo: f64) -> bool {
    let q = |v: f64| (v / QUADRADO).floor();
    [-FOLGA, FOLGA]
        .iter()
        .all(|f| (q(eu + f) - q(alvo)).abs() <= 1.0)
}

impl Jogo {
    /// O servidor tirou `id`: verdadeiro se foi só a borda, e ele continua na tela.
    pub(super) fn segurar_na_borda(&mut self, id: i32) -> bool {
        let Some(eu) = self.meu_corpo().map(|c| c.pos) else {
            return false;
        };
        let agora = self.agora;
        let Some(c) = self.seres.mudar(id) else {
            return false;
        };
        let d = (c.pos.x - eu.x).hypot(c.pos.z - eu.z) / M;
        if c.tipo != Tipo::Npc
            || c.atacavel != Some(true)
            || c.morto
            || !(LONGE..DISTANCIA_MAXIMA).contains(&d)
        {
            return false;
        }
        c.fantasma = Some(Fantasma {
            desde: agora,
            a_vista: None,
        });
        c.perseguindo = None;
        true
    }

    /// Tira os que passaram do prazo, já não existem ou ficaram longe.
    pub(super) fn conferir_a_borda(&mut self) {
        let Some(eu) = self.meu_corpo().map(|c| c.pos) else {
            return;
        };
        let agora = self.agora;
        let acabou = |c: &mut Corpo| {
            let Some(f) = &mut c.fantasma else {
                return false;
            };
            if mostra(eu.x / M, c.pos.x / M) && mostra(-eu.z / M, -c.pos.z / M) {
                f.a_vista.get_or_insert(agora);
            } else {
                f.a_vista = None;
            }
            f.a_vista.is_some_and(|t| agora - t > DEVERIA_TER_VOLTADO_S)
                || agora - f.desde > MAXIMO_S
                || (c.pos.x - eu.x).hypot(c.pos.z - eu.z) / M > DISTANCIA_MAXIMA
        };
        let fora: Vec<i32> = self
            .seres
            .lista
            .iter_mut()
            .filter_map(|c| acabou(c).then_some(c.id))
            .collect();
        for id in fora {
            self.seres.tirar(id);
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::SemCena;

    fn chega(j: &mut Jogo, texto: &str, agora: f64) {
        j.receber_recebida(&rede::interpretar(texto), agora);
    }

    fn jogo(x: i32) -> Jogo {
        let mut j = Jogo::novo();
        let entrar = format!(
            r#"{{"op":"enterWorld","char":{{"id":1,"name":"eu","x":{x},"y":60500,"z":-3540}}}}"#
        );
        chega(&mut j, &entrar, 0.0);
        chega(&mut j, &npc(50_000), 0.0);
        j.passo(0.016, 0.0, &SemCena);
        assert!(j.corpo(2).is_some());
        j
    }

    fn npc(x: i32) -> String {
        format!(
            r#"{{"op":"addNpc","id":2,"npcId":20003,"isAttackable":1,"x":{x},"y":60500,"z":-3540}}"#
        )
    }

    const TIRAR: &str = r#"{"op":"remove","id":2}"#;

    /// Eu no quadrado 22, ele no 24: fora da visão do servidor.
    #[test]
    fn quem_saiu_pela_linha_fica_e_volta_sem_piscar() {
        let mut j = jogo(47_000);
        chega(&mut j, TIRAR, 1.0);
        for t in 1..40 {
            j.passo(0.1, 1.0 + f64::from(t) * 0.1, &SemCena);
            assert!(j.corpo(2).is_some(), "sumiu em {t}");
        }
        chega(&mut j, &npc(50_010), 5.0);
        for t in 0..100 {
            j.passo(0.1, 5.0 + f64::from(t) * 0.1, &SemCena);
        }
        assert!(j.corpo(2).is_some_and(|c| c.fantasma.is_none()));
    }

    #[test]
    fn quem_o_servidor_mostraria_e_nao_mandou_sai() {
        // Quadrados 23 e 24, a 2300: tirado por outro motivo.
        let mut j = jogo(47_700);
        chega(&mut j, TIRAR, 1.0);
        j.passo(0.1, 1.1, &SemCena);
        assert!(j.corpo(2).is_some());
        j.passo(0.1, 3.5, &SemCena);
        assert!(j.corpo(2).is_none());
    }

    #[test]
    fn perto_morto_ou_vencido_sai_na_hora() {
        let mut j = jogo(49_500);
        chega(&mut j, TIRAR, 1.0);
        assert!(j.corpo(2).is_none(), "perto");
        let mut j = jogo(47_000);
        chega(&mut j, r#"{"op":"die","id":2}"#, 1.0);
        chega(&mut j, TIRAR, 1.5);
        assert!(j.corpo(2).is_none(), "morto");
        let mut j = jogo(47_000);
        chega(&mut j, TIRAR, 1.0);
        j.passo(0.1, 62.0, &SemCena);
        assert!(j.corpo(2).is_none(), "um minuto");
    }
}
