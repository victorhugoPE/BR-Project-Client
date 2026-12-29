//! Opções da janela do cliente anterior (`ui/optionwnd.js`, `optionDefaults`) recebidas em `ParaMotor::Opcao`.
//! `fov` e `do_jogo.camInvert` são das regras; `audio*`, do som. Quem não tem desenho ainda fica
//! guardado aqui, com o padrão do cliente anterior, para quem for ligar. Situação de cada chave:
//! `verificacao/padroes.json`.
//!
//! As opções que o cliente anterior mostra e nunca lê (`showSelfName`, `triplanarTerrain`...) são ignoradas
//! de propósito: obedecer deixaria o jogo diferente.
use contratos::pagina::ParaMotor;
use mundo::{Detalhe, Mundo};
use placa::{Quadro, Tom};
use serde_json::Value;
use std::cell::RefCell;

const SERES_NO_LITE: usize = 45;
const SERES_NO_AVANCADO: usize = 100;

/// Passada final do computador; os campos são os de `placa::Pos`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Passada {
    pub brilho: bool,
    pub limiar: f32,
    pub joelho: f32,
    pub forca: f32,
    pub fxaa: bool,
    pub limiar_fxaa: f32,
    pub pontilhado: bool,
    pub vinheta: bool,
    pub vinheta_forca: f32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Atmosfera {
    pub ligada: bool,
    /// A hora vem do servidor (`atmoMode`).
    pub do_servidor: bool,
    pub hora: f32,
    /// Horas de jogo por hora real; 0 é pausado.
    pub velocidade: f32,
    pub lampadas: bool,
    pub sons_da_noite: bool,
    pub estrelas_e_lua: bool,
    pub nevoa_por_hora: bool,
    pub chuva: bool,
    pub intensidade_da_chuva: String,
    pub ceu: String,
    pub nuvens: String,
    pub nevoa: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Opcoes {
    /// `None`: o padrão do aparelho (o cliente anterior desliga no celular).
    passada_ligada: Option<bool>,
    sombras: Option<bool>,
    pub grama: bool,
    /// Só no jogo novo: `do_jogo.raiosDeSol` desliga.
    raios_de_sol: bool,
    pub numeros_de_dano: bool,
    tom: Tom,
    passada: Passada,
    pub atmosfera: Atmosfera,
    /// `do_jogo.nivel`: Lite, Médio ou Avançado; antes de chegar vale o jogo de sempre.
    nivel: Option<Detalhe>,
    /// `?sombra=passagem|passos`: como a sombra do cenário acompanha o sol no celular.
    tique: placa::Tique,
}

impl Default for Opcoes {
    fn default() -> Self {
        Self {
            passada_ligada: None,
            sombras: None,
            grama: true,
            raios_de_sol: true,
            numeros_de_dano: true,
            tom: Tom::default(),
            passada: Passada {
                brilho: true,
                limiar: 0.55,
                joelho: 0.50,
                forca: 1.0,
                fxaa: true,
                limiar_fxaa: 0.031,
                pontilhado: true,
                vinheta: false,
                vinheta_forca: 0.25,
            },
            atmosfera: Atmosfera {
                ligada: true,
                do_servidor: false,
                hora: 12.0,
                velocidade: 6.0,
                lampadas: true,
                sons_da_noite: true,
                estrelas_e_lua: true,
                nevoa_por_hora: true,
                chuva: false,
                intensidade_da_chuva: "moderada".into(),
                ceu: "dinamico".into(),
                nuvens: "auto".into(),
                nevoa: "auto".into(),
            },
            nivel: None,
            tique: placa::Tique::Padrao,
        }
    }
}

// A janela manda número de controle deslizante e de escolha ora como número, ora como texto.
fn numero(v: &Value, em: &mut f32) {
    let lido = v.as_f64().or_else(|| v.as_str()?.parse().ok());
    if let Some(n) = lido.filter(|n| n.is_finite()) {
        *em = n as f32;
    }
}

fn booleano(v: &Value, em: &mut bool) {
    if let Some(b) = v.as_bool() {
        *em = b;
    }
}

fn texto(v: &Value, em: &mut String) {
    if let Some(t) = v.as_str() {
        t.clone_into(em);
    }
}

impl Opcoes {
    /// Guarda uma opção. Chave de outro dono ou sem efeito no cliente anterior não muda nada.
    pub fn definir(&mut self, chave: &str, valor: &Value) {
        let a = &mut self.atmosfera;
        match chave {
            "shadows" => self.sombras = valor.as_bool().or(self.sombras),
            "postProcessEnabled" => {
                self.passada_ligada = valor.as_bool().or(self.passada_ligada);
            }
            "do_jogo.raiosDeSol" => booleano(valor, &mut self.raios_de_sol),
            "do_jogo.nivel" => {
                self.nivel = match valor.as_str() {
                    Some("lite") => Some(Detalhe::Lite),
                    Some("medio") => Some(Detalhe::Medio),
                    Some("avancado") => Some(Detalhe::Avancado),
                    _ => None,
                }
            }
            "do_jogo.sombra" => {
                self.tique = match valor.as_str() {
                    Some("passagem") => placa::Tique::Passagem,
                    Some("passos") => placa::Tique::Passos,
                    _ => placa::Tique::Padrao,
                }
            }
            "grassFoliage" => booleano(valor, &mut self.grama),
            "damageFloats" => booleano(valor, &mut self.numeros_de_dano),
            "acesTonemap" => booleano(valor, &mut self.tom.aces),
            "exposure" => numero(valor, &mut self.tom.exposicao),
            "contrast" => numero(valor, &mut self.tom.contraste),
            "saturation" => numero(valor, &mut self.tom.saturacao),
            "bloomShader" => booleano(valor, &mut self.passada.brilho),
            "bloomThreshold" => numero(valor, &mut self.passada.limiar),
            "bloomKnee" => numero(valor, &mut self.passada.joelho),
            "bloomIntensity" => numero(valor, &mut self.passada.forca),
            "fxaaShader" => booleano(valor, &mut self.passada.fxaa),
            "fxaaThreshold" => numero(valor, &mut self.passada.limiar_fxaa),
            "ditherShader" => booleano(valor, &mut self.passada.pontilhado),
            "vignette" => booleano(valor, &mut self.passada.vinheta),
            "vignetteDarkness" => numero(valor, &mut self.passada.vinheta_forca),
            "atmoEnabled" => booleano(valor, &mut a.ligada),
            "atmoMode" => a.do_servidor = valor.as_str() == Some("server"),
            "atmoHour" => numero(valor, &mut a.hora),
            "atmoSpeed" => numero(valor, &mut a.velocidade),
            "atmoNightLights" => booleano(valor, &mut a.lampadas),
            "atmoNightSounds" => booleano(valor, &mut a.sons_da_noite),
            "atmoStarsMoon" => booleano(valor, &mut a.estrelas_e_lua),
            "atmoFog" => booleano(valor, &mut a.nevoa_por_hora),
            "atmoRain" => booleano(valor, &mut a.chuva),
            "atmoRainMode" => texto(valor, &mut a.intensidade_da_chuva),
            "atmoSky" => texto(valor, &mut a.ceu),
            "atmoClouds" => texto(valor, &mut a.nuvens),
            "atmoFogMode" => texto(valor, &mut a.nevoa),
            "atmoPreset" => self.predefinicao(valor.as_str().unwrap_or_default()),
            _ => {}
        }
    }

    /// cliente anterior `atmosphere.js`, `ATMO_PRESETS`.
    fn predefinicao(&mut self, nome: &str) {
        let (hora, chuva, intensidade) = match nome {
            "dia" => (Some(12.0), false, None),
            "tarde" => (Some(19.5), false, None),
            "noite" => (Some(1.0), false, None),
            "chuva" => (None, true, Some("moderada")),
            "garoa" => (None, true, Some("garoa")),
            "seco" => (None, false, None),
            _ => return,
        };
        let a = &mut self.atmosfera;
        if let Some(h) = hora {
            (a.hora, a.ligada, a.do_servidor) = (h, true, false);
        }
        a.chuva = chuva;
        if let Some(i) = intensidade {
            i.clone_into(&mut a.intensidade_da_chuva);
        }
    }

    fn passada_ligada(&self, celular: bool) -> bool {
        self.passada_ligada.unwrap_or(!celular)
    }

    /// Sombra do sol em tempo real.
    #[must_use]
    pub fn sombras(&self) -> bool {
        self.sombras.unwrap_or(true)
    }

    #[must_use]
    pub fn nivel(&self, celular: bool) -> Detalhe {
        let aparelho = if celular {
            mundo::Nivel::Celular
        } else {
            mundo::Nivel::Computador
        };
        self.nivel.unwrap_or(aparelho.de_sempre())
    }

    fn qualidade_da_sombra(&self, celular: bool) -> placa::Qualidade {
        match (self.sombras(), self.nivel(celular)) {
            (false, _) => placa::Qualidade::Desligada,
            (true, Detalhe::Avancado) => placa::Qualidade::Alta,
            (true, Detalhe::Medio) => placa::Qualidade::Simples,
            (true, Detalhe::Lite) => placa::Qualidade::Leve,
        }
    }

    /// Quantos seres desenhar no celular, a partir do que o aparelho aguenta.
    #[must_use]
    pub fn maximo_de_seres(&self, do_aparelho: usize) -> usize {
        match self.nivel(true) {
            Detalhe::Lite => do_aparelho.min(SERES_NO_LITE),
            Detalhe::Medio => do_aparelho,
            Detalhe::Avancado => do_aparelho.max(SERES_NO_AVANCADO),
        }
    }

    /// A curva ACES só vale com a passada final ligada, como no cliente anterior.
    #[must_use]
    pub fn tom(&self, celular: bool) -> Tom {
        Tom {
            aces: self.tom.aces && self.passada_ligada(celular),
            ..self.tom
        }
    }

    /// Só o celular sem passada final mistura em valores de tela, como o canvas do cliente anterior.
    #[must_use]
    pub fn escreve_srgb(&self, celular: bool) -> bool {
        celular && self.passada(celular).is_none()
    }

    fn passagem_da_sombra(&self, celular: bool) -> bool {
        !celular || self.tique == placa::Tique::Passagem
    }

    #[must_use]
    pub fn passada(&self, celular: bool) -> Option<Passada> {
        let mut p = self.passada_ligada(celular).then_some(self.passada)?;
        if !celular && self.nivel(false) == Detalhe::Lite {
            // As cores ficam; saem as 14 leituras por ponto de brilho e FXAA (o MSAA continua).
            (p.brilho, p.fxaa) = (false, false);
        }
        Some(p)
    }

    /// Para `Mundo::chuva`: a intensidade pedida, se chove.
    #[must_use]
    pub fn chuva(&self) -> Option<&str> {
        let a = &self.atmosfera;
        (a.ligada && a.chuva).then_some(a.intensidade_da_chuva.as_str())
    }
}

thread_local! {
    static ATUAIS: RefCell<Opcoes> = RefCell::default();
}

/// O que manda no relógio do jogo.
#[must_use]
pub fn relogio() -> crate::relogio::Ajuste {
    ATUAIS.with_borrow(|o| crate::relogio::Ajuste {
        ligada: o.atmosfera.ligada,
        do_servidor: o.atmosfera.do_servidor,
        hora: o.atmosfera.hora,
        velocidade: o.atmosfera.velocidade,
    })
}

/// A placa deve gravar em valores de tela (`Placa::escrevendo_srgb`): o celular sem passada
/// final. Quando isto deixa de bater com `Placa::saida_srgb`, a placa tem de ser refeita.
#[must_use]
pub fn pede_srgb(celular: bool) -> bool {
    ATUAIS.with_borrow(|o| o.escreve_srgb(celular))
}

/// Os shaders têm de saber misturar dois mapas de sombra (`Placa::com_passagem_da_sombra`): o
/// computador sempre; o celular só no teste `?sombra=passagem`, porque custa uma leitura por ponto.
#[must_use]
pub fn pede_passagem_da_sombra(celular: bool) -> bool {
    ATUAIS.with_borrow(|o| o.passagem_da_sombra(celular))
}

/// Opção "números de dano".
#[must_use]
pub fn numeros_de_dano() -> bool {
    ATUAIS.with_borrow(|o| o.numeros_de_dano)
}

/// Cada recado da página passa por aqui.
pub fn receber(r: &ParaMotor) {
    if let ParaMotor::Opcao { chave, valor } = r {
        ATUAIS.with_borrow_mut(|o| o.definir(chave, valor));
    }
}

#[must_use]
pub fn atuais() -> Opcoes {
    ATUAIS.with_borrow(Clone::clone)
}

/// O modo do tempo agora: `Some(true)` garoa, `Some(false)` chuva.
#[must_use]
pub fn garoa() -> Option<bool> {
    ATUAIS.with_borrow(|o| o.chuva().map(|m| m == "garoa"))
}

/// Uma vez por quadro, antes de desenhar. A hora (`atmosfera`) é do relógio do jogo.
pub fn aplicar(quadro: &mut Quadro, mundo: &mut Mundo, celular: bool) {
    ATUAIS.with_borrow(|o| {
        quadro.tom = o.tom(celular);
        // Com a placa em `escrevendo_srgb` o quadro não roda a passada, mesmo pedida aqui.
        quadro.pos = o.passada(celular).map(|p| placa::Pos {
            brilho: p.brilho,
            limiar: p.limiar,
            joelho: p.joelho,
            forca: p.forca,
            fxaa: p.fxaa,
            limiar_fxaa: p.limiar_fxaa,
            pontilhado: p.pontilhado,
            vinheta: if p.vinheta { p.vinheta_forca } else { 0.0 },
        });
        let a = &o.atmosfera;
        mundo.chuva(o.chuva());
        mundo.modo_de_neblina(&a.nevoa);
        mundo.neblina_por_hora(a.nevoa_por_hora);
        mundo.nuvens(&a.nuvens);
        mundo.lampadas_da_noite(a.ligada && a.lampadas);
        mundo.estrelas_e_lua(a.estrelas_e_lua);
        mundo.mostrar_grama(o.grama);
        mundo.raios_de_sol(o.raios_de_sol);
        // Nível pelo aparelho; a hora, a chuva e o jogador o mundo já sabe.
        mundo.detalhe = o.nivel(celular);
        quadro.tique = o.tique;
        quadro.sombra = mundo.sombra(o.qualidade_da_sombra(celular));
        // Fase da lua: um dia de jogo são 4 horas reais.
        #[cfg(target_arch = "wasm32")]
        mundo.dia_de_jogo(js_sys::Date::now() / 14_400_000.0);
    });
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    fn com(pares: &[(&str, Value)]) -> Opcoes {
        let mut o = Opcoes::default();
        for (chave, valor) in pares {
            o.definir(chave, valor);
        }
        o
    }

    #[test]
    fn padroes_por_aparelho() {
        let o = Opcoes::default();
        assert!(o.sombras());
        assert!(o.passada(false).is_some() && o.passada(true).is_none());
        assert!(!o.tom(false).aces && o.grama && o.numeros_de_dano);
        assert_eq!(o.chuva(), None);
    }

    #[test]
    fn a_passagem_da_sombra_no_celular_e_so_teste() {
        let o = Opcoes::default();
        assert!(o.passagem_da_sombra(false) && !o.passagem_da_sombra(true));
        let o = com(&[("do_jogo.sombra", json!("passagem"))]);
        assert!(o.passagem_da_sombra(true) && o.tique == placa::Tique::Passagem);
        let o = com(&[("do_jogo.sombra", json!("passos"))]);
        assert!(!o.passagem_da_sombra(true) && o.tique == placa::Tique::Passos);
    }

    #[test]
    fn so_o_celular_sem_passada_grava_em_valores_de_tela() {
        let padrao = Opcoes::default();
        assert!(padrao.escreve_srgb(true) && !padrao.escreve_srgb(false));
        let com_passada = com(&[("postProcessEnabled", json!(true))]);
        assert!(!com_passada.escreve_srgb(true));
        let sem_passada = com(&[("postProcessEnabled", json!(false))]);
        assert!(!sem_passada.escreve_srgb(false));
    }

    #[test]
    fn a_escolha_do_jogador_vale_no_lugar_do_padrao() {
        let o = com(&[
            ("shadows", json!(true)),
            ("postProcessEnabled", json!(true)),
        ]);
        assert!(o.sombras() && o.passada(true).is_some());
    }

    #[test]
    fn curva_so_com_a_passada_ligada() {
        let pares = [("acesTonemap", json!(true)), ("exposure", json!("1.2"))];
        let o = com(&pares);
        assert!(o.tom(false).aces && !o.tom(true).aces);
        assert!((o.tom(false).exposicao - 1.2).abs() < 1e-6);
    }

    #[test]
    fn chuva_e_predefinicoes() {
        let o = com(&[("atmoRain", json!(true))]);
        assert_eq!(o.chuva(), Some("moderada"));
        // Garoa e depois chuva: um modo não herda o outro.
        let o = com(&[
            ("atmoPreset", json!("garoa")),
            ("atmoPreset", json!("chuva")),
        ]);
        assert_eq!(o.chuva(), Some("moderada"));
        let o = com(&[("atmoRain", json!(true)), ("atmoEnabled", json!(false))]);
        assert_eq!(o.chuva(), None);
        let o = com(&[("atmoPreset", json!("noite"))]);
        assert!((o.atmosfera.hora - 1.0).abs() < 1e-6 && o.chuva().is_none());
    }

    #[test]
    fn sem_efeito_no_referencia_nao_muda_nada() {
        let mortas = [
            "triplanarTerrain",
            "showSelfName",
            "showMobNames",
            "showDropNames",
            "groundDecals",
            "skillFx",
            "hideSkillSpam",
        ];
        for chave in mortas {
            assert_eq!(com(&[(chave, json!(false))]), Opcoes::default(), "{chave}");
        }
    }

    #[test]
    fn so_o_recado_de_opcao_e_guardado() {
        receber(&ParaMotor::Desconectar);
        receber(&ParaMotor::Opcao {
            chave: "grassFoliage".into(),
            valor: json!(false),
        });
        assert!(!atuais().grama);
    }

    #[test]
    fn o_relogio_segue_a_janela() {
        assert_eq!(relogio(), crate::relogio::Ajuste::default());
        for (chave, valor) in [("atmoHour", json!(21)), ("atmoSpeed", json!(0))] {
            receber(&ParaMotor::Opcao {
                chave: chave.into(),
                valor,
            });
        }
        let a = relogio();
        assert_eq!((a.hora, a.velocidade), (21.0, 0.0));
    }

    #[test]
    fn sem_nivel_e_o_jogo_de_sempre_e_cada_nivel_alivia() {
        use placa::Qualidade;
        let o = com(&[]);
        assert_eq!(
            (o.nivel(true), o.nivel(false)),
            (Detalhe::Medio, Detalhe::Avancado)
        );
        assert_eq!(o.qualidade_da_sombra(false), Qualidade::Alta);
        assert!(o.passada(false).is_some_and(|p| p.brilho && p.fxaa));
        assert_eq!(o.qualidade_da_sombra(true), Qualidade::Simples);
        assert_eq!(o.maximo_de_seres(70), 70);
        let lite = com(&[("do_jogo.nivel", json!("lite"))]);
        assert_eq!(lite.qualidade_da_sombra(true), Qualidade::Leve);
        assert_eq!(lite.qualidade_da_sombra(false), Qualidade::Leve);
        assert!(lite.passada(false).is_some_and(|p| !p.brilho && !p.fxaa));
        assert_eq!(lite.maximo_de_seres(70), SERES_NO_LITE);
        let alto = com(&[("do_jogo.nivel", json!("avancado"))]);
        assert_eq!(alto.qualidade_da_sombra(true), Qualidade::Alta);
        assert_eq!(alto.maximo_de_seres(80), SERES_NO_AVANCADO);
        let sem = com(&[
            ("do_jogo.nivel", json!("avancado")),
            ("shadows", json!(false)),
        ]);
        assert_eq!(sem.qualidade_da_sombra(true), Qualidade::Desligada);
    }
}
