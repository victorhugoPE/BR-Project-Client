//! Sons marcados nos quadros do gesto de uma magia (`AnimNotify_Sound`, `character.js`): grunhido,
//! golpe no ar, corda do arco, passos. O horário inteiro chega no começo da magia.
use super::Sons;
use crate::regras::audivel;
use contratos::som::Comando;
use glam::Vec3;

#[derive(Debug, Clone, PartialEq)]
pub struct Marcado {
    /// Segundos a partir de agora.
    pub em_s: f32,
    pub som: String,
    pub volume: f32,
    pub raio: f32,
    /// Chance de tocar, de 0 a 100.
    pub chance: i32,
}

#[derive(Debug)]
pub(super) struct Devido {
    quem: i32,
    em: f64,
    som: Marcado,
}

impl Sons {
    /// Uma magia começou: os sons do gesto anterior de `quem` dão lugar a estes.
    pub fn gesto(&mut self, quem: i32, sons: impl IntoIterator<Item = Marcado>, pos: Vec3) {
        self.gestos.retain(|d| d.quem != quem);
        let mut baixar: Vec<String> = Vec::new();
        for som in sons {
            let nome = som.som.to_lowercase();
            if audivel(self.ouvinte, pos, som.raio) && !baixar.contains(&nome) {
                baixar.push(nome);
            }
            self.gestos.push(Devido {
                quem,
                em: self.agora + f64::from(som.em_s),
                som,
            });
        }
        if !baixar.is_empty() {
            self.fila.push(Comando::Precarregar { sons: baixar });
        }
    }

    /// Toca o que venceu; `onde` diz os pés de quem ainda está no gesto (`None`: largou).
    pub fn gestos_devidos(&mut self, onde: impl Fn(i32) -> Option<Vec3>) {
        let agora = self.agora;
        let mut i = 0;
        while i < self.gestos.len() {
            let Some(pes) = onde(self.gestos[i].quem) else {
                self.gestos.remove(i);
                continue;
            };
            if self.gestos[i].em > agora {
                i += 1;
                continue;
            }
            let m = self.gestos.remove(i).som;
            if (self.sortear(100) as i32) < m.chance {
                self.tocar_em(&m.som, pes, m.volume, m.raio);
            }
        }
    }
}
