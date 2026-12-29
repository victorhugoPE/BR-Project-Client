//! Cor do nome dos jogadores (`User::GetNameColor`): PK, PvP e a cor que o servidor deu.
use super::Jogo;

const ROXO: [u8; 3] = [255, 0, 255];
const BRANCO: i32 = 0x00FF_FFFF;
/// Metade do ciclo de quem está saindo do PvP.
const PISCA_S: f64 = 0.5;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct Cores {
    pub karma: i32,
    /// 1: em PvP; 2: os últimos segundos.
    pub pvp: i32,
    pub nome: Option<i32>,
    pub titulo: Option<i32>,
}

impl Cores {
    /// Campos ausentes na mensagem não mudam nada.
    pub fn juntar(&mut self, karma: Option<i32>, pvp: Option<i32>) {
        self.karma = karma.unwrap_or(self.karma);
        self.pvp = pvp.unwrap_or(self.pvp);
    }
}

fn rgb(cor: i32) -> [u8; 3] {
    let [_, r, g, b] = cor.to_be_bytes();
    [r, g, b]
}

fn cor(c: &Cores, pisca: bool) -> Option<[u8; 3]> {
    if c.karma > 0 {
        let k = c.karma.min(255);
        let resto = 255 - (k / 16 + 100).max(k);
        let resto = u8::try_from(resto).unwrap_or(0);
        return Some([255, resto, resto]);
    }
    if c.pvp == 1 || (c.pvp == 2 && pisca) {
        return Some(ROXO);
    }
    // Nome branco é o de sempre.
    c.nome.filter(|n| *n != BRANCO).map(rgb)
}

impl Jogo {
    pub(super) fn cores_de(&mut self, id: i32) -> &mut Cores {
        self.estados.cores.entry(id).or_default()
    }

    /// `None`: a cor de sempre.
    #[must_use]
    pub fn cor_do_nome(&self, id: i32) -> Option<[u8; 3]> {
        let pisca = (self.agora / PISCA_S).rem_euclid(2.0) < 1.0;
        cor(self.estados.cores.get(&id)?, pisca)
    }

    #[must_use]
    pub fn cor_do_titulo(&self, id: i32) -> Option<[u8; 3]> {
        self.estados.cores.get(&id)?.titulo.map(rgb)
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn a_regra_do_original() {
        let com = |karma, pvp, nome| Cores {
            karma,
            pvp,
            nome,
            titulo: None,
        };
        assert_eq!(cor(&com(0, 0, None), false), None);
        assert_eq!(cor(&com(1, 0, None), false), Some([255, 155, 155]));
        assert_eq!(cor(&com(200, 1, None), false), Some([255, 55, 55]));
        assert_eq!(cor(&com(90_000, 0, None), false), Some([255, 0, 0]));
        assert_eq!(cor(&com(0, 1, Some(0x0000_FF00)), false), Some(ROXO));
        let saindo = com(0, 2, Some(0x0000_FF00));
        assert_eq!(cor(&saindo, true), Some(ROXO));
        assert_eq!(cor(&saindo, false), Some([0, 255, 0]));
        assert_eq!(cor(&com(0, 0, Some(BRANCO)), false), None);
    }

    #[test]
    fn subtitulo_branco_do_servidor_fica_branco() {
        let mut j = Jogo::novo();
        j.cores_de(7).titulo = Some(BRANCO);
        assert_eq!(j.cor_do_titulo(7), Some([255, 255, 255]));
        assert_eq!(j.cor_do_titulo(8), None);
    }
}
