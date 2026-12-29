//! Quem saiu da tela e por quê: o servidor tirou, ou a linha de visão escondeu. Uma linha por
//! minuto para o registro da página (dono, 25/12: "monstros aparecendo e sumindo").
use super::Jogo;
use contratos::cena::Tipo;
use std::collections::HashMap;
use std::fmt::Write as _;

const A_CADA_S: f64 = 60.0;
/// Quem volta antes disto piscou aos olhos do jogador.
const PISCOU_S: f64 = 30.0;
/// Até aqui (L2) dá para ver bem que sumiu.
const PERTO: f64 = 2000.0;
const EXEMPLOS: usize = 6;

#[derive(Debug, Default)]
pub(super) struct Sumicos {
    desde: Option<f64>,
    /// Vivos que o servidor tirou: quando e a que distância.
    tirados: HashMap<i32, (f64, f64)>,
    escondidos: HashMap<i32, f64>,
    tirou: u32,
    tirou_perto: u32,
    voltou: u32,
    escondeu: u32,
    piscou: u32,
    exemplos: String,
    quantos: usize,
}

impl Sumicos {
    fn exemplo(&mut self, texto: std::fmt::Arguments<'_>) {
        if self.quantos < EXEMPLOS {
            self.quantos += 1;
            // Escrever em String não falha.
            let _ = write!(self.exemplos, " [{texto}]");
        }
    }

    pub fn escondeu(&mut self, id: i32, distancia: f64, agora: f64) {
        self.escondeu += 1;
        self.escondidos.insert(id, agora);
        self.exemplo(format_args!("escondeu id={id} d={distancia:.0}"));
    }

    pub fn mostrou(&mut self, id: i32, agora: f64) {
        if let Some(t) = self.escondidos.remove(&id)
            && agora - t < PISCOU_S
        {
            self.piscou += 1;
            self.exemplo(format_args!("mostrou id={id} apos={:.1}s", agora - t));
        }
    }
}

impl Jogo {
    fn distancia_l2(&self, id: i32) -> Option<f64> {
        let eu = self.meu_corpo()?.pos;
        Some(self.seres.ver(id)?.pos.distance(eu) * 100.0)
    }

    pub(super) fn anotar_saida(&mut self, id: i32) {
        self.sumicos.escondidos.remove(&id);
        let vivo = self
            .seres
            .ver(id)
            .is_some_and(|c| c.tipo != Tipo::Eu && !c.morto);
        let Some(d) = self.distancia_l2(id).filter(|_| vivo) else {
            return;
        };
        let s = &mut self.sumicos;
        s.tirou += 1;
        if d < PERTO {
            s.tirou_perto += 1;
            s.exemplo(format_args!("servidor tirou id={id} d={d:.0}"));
        }
        s.tirados.insert(id, (self.agora, d));
    }

    pub(super) fn anotar_chegada(&mut self, id: i32) {
        let Some((quando, d)) = self.sumicos.tirados.remove(&id) else {
            return;
        };
        let fora = self.agora - quando;
        if fora < PISCOU_S {
            let agora = self.distancia_l2(id).unwrap_or(0.0);
            self.sumicos.voltou += 1;
            self.sumicos.exemplo(format_args!(
                "voltou id={id} fora={fora:.1}s d={d:.0}->{agora:.0}"
            ));
        }
    }

    /// A linha do último minuto, se alguém sumiu.
    pub fn relatorio_de_sumicos(&mut self) -> Option<String> {
        let desde = *self.sumicos.desde.get_or_insert(self.agora);
        if self.agora - desde < A_CADA_S {
            return None;
        }
        let agora = self.agora;
        let mut s = std::mem::take(&mut self.sumicos);
        s.tirados.retain(|_, (t, _)| agora - *t < PISCOU_S);
        self.sumicos = Sumicos {
            desde: Some(agora),
            tirados: s.tirados,
            escondidos: s.escondidos,
            ..Sumicos::default()
        };
        (s.tirou + s.escondeu + s.voltou > 0).then(|| {
            format!(
                "sumicos servidor={} perto={} voltaram={} escondidos={} piscaram={} seres={}{}",
                s.tirou,
                s.tirou_perto,
                s.voltou,
                s.escondeu,
                s.piscou,
                self.seres.lista.len(),
                s.exemplos
            )
        })
    }
}
