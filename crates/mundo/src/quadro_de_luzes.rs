//! A lista única de luzes do quadro: lâmpadas e chamas dos mapas mais as que quem usa o mundo
//! manda (magias). O que sai daqui é o que todos os shaders leem.
use crate::ambiente::lampadas::{self, noite};
use crate::ambiente::{rampas, suave};
use crate::globais::{Globais, LUZES};
use crate::luz::LuzesLocais;
use crate::mundo::{Mundo, Nivel};
use glam::Vec3;
use placa::{Candidata, Escolha, LUZES_NO_CELULAR, LuzPontual, MARCA_DE_MAGIA};

/// De dia a magia só clareia de leve.
const MAGIA_DE_DIA: f32 = 0.3;

/// De dia a magia só reflete de leve no corpo dos seres: inteira, o monstro ficava azul (dono,
/// 28/12). O chão e o resto do mundo a levam como sempre.
const MAGIA_NO_CORPO_DE_DIA: f32 = 0.08;

/// Quanto da luz de uma magia chega ao corpo dos seres a esta hora; na masmorra não há dia.
fn no_corpo(hora: f32, masmorra: bool) -> f32 {
    if masmorra {
        return 1.0;
    }
    // Pelo sol, como as lâmpadas: às 20h do jogo ainda é dia claro.
    let escuro = suave(0.02, -0.16, rampas::sol(hora).y);
    MAGIA_NO_CORPO_DE_DIA + (1.0 - MAGIA_NO_CORPO_DE_DIA) * escuro
}

#[derive(Debug, Default)]
pub(crate) struct LuzesDoQuadro {
    escolha: Escolha,
    candidatas: Vec<Candidata>,
    moveis: Vec<Candidata>,
    /// As escolhidas como chegam aos seres, e a primeira vaga delas na lista do quadro.
    corpos: Vec<LuzPontual>,
    ocupadas: usize,
}

impl LuzesDoQuadro {
    /// Um quadro da escolha, com a versão dos seres junto.
    fn escolher(&mut self, olho: Vec3, limite: usize, dt: f32, no_corpo: f32) {
        self.escolha.escolher(&self.candidatas, olho, limite, dt);
        let fator = |id: u64| {
            if id & MARCA_DE_MAGIA == 0 {
                1.0
            } else {
                no_corpo
            }
        };
        self.escolha.dosadas(olho, fator, &mut self.corpos);
    }

    /// Põe na lista dos seres as cores deles.
    pub(crate) fn para_os_seres(&self, locais: &mut LuzesLocais) {
        locais.trocar(self.ocupadas, &self.corpos);
    }
}

impl Mundo {
    /// Luzes que andam (magias), valendo até a próxima chamada; a força de noite, o mundo dosa
    /// pela hora.
    pub fn luzes_moveis(&mut self, luzes: &[Candidata]) {
        self.luzes.moveis.clear();
        self.luzes.moveis.extend_from_slice(luzes);
    }

    /// As luzes escolhidas no último quadro, para quem desenha os seres.
    #[must_use]
    pub fn luzes_do_quadro(&self) -> &[LuzPontual] {
        self.luzes.escolha.luzes()
    }

    pub(crate) fn acender(&mut self, olho: Vec3, tempo: f32, dt: f32, g: &mut Globais) {
        let l = &mut self.luzes;
        l.candidatas.clear();
        let escuro = MAGIA_DE_DIA + (1.0 - MAGIA_DE_DIA) * noite(self.hora);
        if !self.masmorra {
            let chamas = self.mapas.values().flat_map(|m| &m.chamas);
            lampadas::candidatas_de_chamas(chamas, olho, escuro, tempo, &mut l.candidatas);
            let lampioes = self.mapas.values().flat_map(|m| {
                let do_mapa = m.lampioes.iter().filter(|l| !m.postes.ja_tem(l));
                do_mapa.chain(&m.postes.luzes)
            });
            let lampioes = lampioes.filter(|_| self.clima.lampadas);
            lampadas::candidatas(lampioes, olho, self.hora, &mut l.candidatas);
        }
        let forca = if self.masmorra { 1.0 } else { escuro };
        l.candidatas.extend(l.moveis.iter().map(|c| {
            let mut c = *c;
            c.luz.cor *= forca;
            c
        }));
        let limite = match self.nivel {
            Nivel::Celular => LUZES_NO_CELULAR,
            Nivel::Computador => LUZES,
        };
        // Numa masmorra a tocha e os braseiros já ocupam o começo da lista.
        let ocupadas = g.lampada_pos.iter().take_while(|p| p[3] > 0.0).count();
        // Relógio parado (fotos): as luzes entram mesmo assim.
        let dt = if dt > 0.0 { dt } else { 0.1 };
        l.ocupadas = ocupadas;
        l.escolher(olho, limite, dt, no_corpo(self.hora, self.masmorra));
        for (i, luz) in (ocupadas..LUZES).zip(l.escolha.luzes()) {
            g.lampada_pos[i] = luz.posicao.extend(luz.alcance).to_array();
            g.lampada_cor[i] = luz.cor.extend(luz.queda).to_array();
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn quadro(hora: f32, masmorra: bool) -> (Globais, LuzesLocais) {
        let luz = |id, x| Candidata {
            id,
            luz: LuzPontual {
                posicao: Vec3::X * x,
                cor: Vec3::new(0.6, 1.7, 4.2),
                alcance: 10.0,
                queda: 1.3,
            },
            peso: 1.0,
        };
        // Uma magia e uma lâmpada.
        let mut l = LuzesDoQuadro {
            candidatas: vec![luz(MARCA_DE_MAGIA | 1, 1.0), luz(2, 3.0)],
            ..LuzesDoQuadro::default()
        };
        l.escolher(Vec3::ZERO, 8, 0.1, no_corpo(hora, masmorra));
        let mut g = Globais::default();
        for (i, c) in l.escolha.luzes().iter().enumerate() {
            g.lampada_pos[i] = c.posicao.extend(c.alcance).to_array();
            g.lampada_cor[i] = c.cor.extend(c.queda).to_array();
        }
        let mut locais = LuzesLocais::de(&g, masmorra);
        l.para_os_seres(&mut locais);
        (g, locais)
    }

    /// Quanto do azul que está no chão chega ao corpo, na luz que está em `x`.
    fn chega(q: &(Globais, LuzesLocais), x: f32) -> f32 {
        let i = q.0.lampada_pos.iter().position(|p| p[0] == x);
        let corpo = q.1.pontos().iter().find(|p| p.posicao.x == x);
        corpo.map_or(0.0, |c| c.cor.z) / i.map_or(f32::NAN, |i| q.0.lampada_cor[i][2])
    }

    #[test]
    fn de_dia_a_magia_so_reflete_de_leve_no_corpo_e_segue_inteira_no_chao() {
        let dia = quadro(12.0, false);
        assert!(
            (0.03..=0.15).contains(&chega(&dia, 1.0)),
            "{}",
            chega(&dia, 1.0)
        );
        assert_eq!(chega(&dia, 3.0), 1.0, "lâmpada não muda");
        // O chão continua com o que tinha.
        assert_eq!(dia.0.lampada_cor, quadro(2.0, false).0.lampada_cor);
        for (hora, masmorra) in [(2.0, false), (12.0, true)] {
            assert_eq!(
                chega(&quadro(hora, masmorra), 1.0),
                1.0,
                "{hora} {masmorra}"
            );
        }
    }
}
