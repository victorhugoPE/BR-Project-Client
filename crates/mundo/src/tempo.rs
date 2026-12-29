//! Qual desenho o tempo pede: o seco, leve, ou o que leva a conta da água (`molhado.wgsl`).
//!
//! Criar um pipeline para o moto g34 por 0,35 s (28/12). Quinze seguidos, quando a chuva é ligada no
//! meio do jogo, descompassam o navegador, e ele segue travando meio segundo por quase um minuto.
use crate::mundo::Mundo;
use placa::Placa;

/// Acima disto a chuva já estava caindo quando o jogador chegou: os pipelines saem todos de uma vez,
/// atrás da cortina.
const POUCO_MOLHADO: f32 = 0.1;
/// Quadros entre um pipeline e outro com o jogo na tela.
const ESPACO: u8 = 15;

#[derive(Debug, Default)]
pub(crate) struct Tempo {
    pub molhado: bool,
    quadros: u8,
    /// O céu fechado na luz gravada dos prédios; só o desenho molhado sabe usar.
    pub nos_predios: f32,
}

impl Tempo {
    /// Vez de criar mais um pipeline?
    fn vez(&mut self) -> bool {
        self.quadros = (self.quadros + 1) % ESPACO;
        self.quadros == 0
    }
}

impl Mundo {
    /// Troca de desenho quando o novo está todo pronto. Secando, o molhado serve até lá: sem água
    /// ele dá a mesma imagem (por isso a masmorra não troca nada).
    pub(crate) fn escolher_tempo(&mut self, placa: &Placa, passo: f32) {
        let pede =
            self.chuva.ceu_fechado() > 0.0 || self.chuva_atual > 0.0 || self.chuva.molhado > 0.0;
        if pede != self.tempo.molhado && !self.masmorra {
            let pressa = self.chuva.molhado > POUCO_MOLHADO;
            let falta = if pressa {
                while self.adiantar_tempo(placa, pede) {}
                false
            } else {
                !self.tempo.vez() || self.adiantar_tempo(placa, pede)
            };
            if !falta {
                self.tempo.molhado = pede;
                self.desenho_do_chao.molhado = pede;
                self.desenho_de_predios.molhado = pede;
                self.desenho_de_objetos.molhado = pede;
            }
        }
        let alvo = if self.tempo.molhado {
            self.chuva_atual
        } else {
            0.0
        };
        self.tempo.nos_predios += (alvo - self.tempo.nos_predios).clamp(-passo, passo);
    }

    /// Cria um pipeline do tempo pedido; `false` se não falta nenhum.
    fn adiantar_tempo(&mut self, placa: &Placa, molhado: bool) -> bool {
        let comum = &self.comum.layout;
        self.desenho_de_predios.garantir(placa, comum, molhado)
            || self.desenho_de_objetos.adiantar(placa, comum, molhado)
            || self.desenho_do_chao.adiantar(placa, comum, molhado)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod testes {
    use super::*;
    use crate::Nivel;
    use crate::entrada::Objetos;
    use placa::{Camera, Opcoes, Parte};

    fn objetos() -> Objetos {
        Objetos {
            lotes: Vec::new(),
            texturas: Default::default(),
        }
    }

    fn cena() -> (Placa, Mundo) {
        let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes { amostras: 4 })).unwrap();
        let mundo = Mundo::novo(&placa, Nivel::Celular);
        (placa, mundo)
    }

    fn quadro(placa: &Placa, mundo: &mut Mundo, tempo: f32) {
        let camera = Camera::olhando(glam::Vec3::Y, glam::Vec3::X, 1.1, 2.0, 0.1, tempo);
        mundo.preparar(placa, &camera);
    }

    #[test]
    fn o_desenho_seco_nao_leva_a_conta_da_chuva() {
        let seco = include_str!("seco.wgsl");
        for conta in ["g.chuva", "textureSample", "for ("] {
            assert!(
                !seco.contains(conta),
                "{conta} pesa em todo ponto do celular"
            );
        }
    }

    #[test]
    fn com_o_jogo_na_tela_um_pipeline_a_cada_tantos_quadros() {
        let mut t = Tempo::default();
        let vezes = (0..60).filter(|_| t.vez()).count();
        assert_eq!(vezes, 60 / usize::from(ESPACO));
    }

    #[test]
    #[ignore = "usa a placa de vídeo"]
    fn objetos_que_chegam_na_chuva_ja_saem_molhados() {
        let (placa, mut mundo) = cena();
        mundo.chuva(Some("forte"));
        quadro(&placa, &mut mundo, 1.0);
        assert!(mundo.desenho_de_objetos.molhado);
        mundo.adicionar_objetos(&placa, "20_22", &objetos());
        assert!(
            !mundo.adiantar_tempo(&placa, true),
            "faltou o desenho molhado"
        );
        assert_eq!(placa.erro(), None);
    }

    #[test]
    #[ignore = "usa a placa de vídeo"]
    fn ligar_a_chuva_no_jogo_espera_o_desenho_e_depois_molha() {
        let (placa, mut mundo) = cena();
        mundo.adicionar_objetos(&placa, "20_22", &objetos());
        quadro(&placa, &mut mundo, 0.0);
        mundo.chuva(Some("forte"));
        let mut esperou = 0;
        for i in 1..200u16 {
            quadro(&placa, &mut mundo, f32::from(i) * 0.05);
            if !mundo.tempo.molhado {
                esperou += 1;
                assert_eq!((mundo.chuva.molhado, mundo.tempo.nos_predios), (0.0, 0.0));
            }
        }
        assert!(esperou >= usize::from(ESPACO), "criou tudo de uma vez");
        assert!(mundo.tempo.molhado && mundo.chuva.molhado > 0.5);
        assert!((mundo.tempo.nos_predios - mundo.chuva_atual).abs() < 1e-3);
    }
}
