//! `npcname.json`, `nameplate.json` e `skillanim.json`, como o cliente anterior os lê.
use criaturas::{AjusteDoNome, Conjuracao};
use serde_json::Value;

/// Cor de título que o servidor de arquivos omite (`DEFAULT_NICK_COLOR`).
const TITULO_PADRAO: [u8; 3] = [0xa9, 0xe8, 0x9c];

#[derive(Debug, Default)]
pub struct Tabelas {
    nomes: Value,
    placas: Value,
    magias: Value,
    pub monstros: arquivos::seres::monstros::Monstros,
}

#[derive(Debug, Default, PartialEq)]
pub struct FichaDeNpc {
    pub nome: String,
    pub titulo: Option<String>,
    pub cor_do_titulo: Option<[u8; 3]>,
    pub ajuste: AjusteDoNome,
}

/// O texto são os bytes do `.dat`, um número ARGB gravado do byte baixo para o alto.
fn cor(texto: &str) -> Option<[u8; 3]> {
    let c = |i: usize| u8::from_str_radix(texto.get(i..i + 2)?, 16).ok();
    Some([c(4)?, c(2)?, c(0)?])
}

impl Tabelas {
    pub fn carregar(&mut self, nomes: &[u8], placas: &[u8], magias: &[u8]) {
        let ler = |nome: &str, b: &[u8]| {
            serde_json::from_slice(b).unwrap_or_else(|e| {
                log::warn!("{nome}: {e}");
                Value::Null
            })
        };
        self.nomes = ler("npcname.json", nomes);
        self.placas = ler("nameplate.json", placas);
        self.magias = ler("skillanim.json", magias);
    }

    #[must_use]
    pub fn npc(&self, npc: u32) -> FichaDeNpc {
        let id = npc.to_string();
        let linha = &self.nomes[&id];
        let mut f = FichaDeNpc::default();
        match linha {
            Value::String(n) => {
                f.nome.clone_from(n);
                f.cor_do_titulo = Some(TITULO_PADRAO);
            }
            Value::Array(l) => {
                let texto = |i: usize| l.get(i).and_then(Value::as_str).unwrap_or_default();
                texto(0).clone_into(&mut f.nome);
                f.cor_do_titulo = cor(texto(1));
                f.titulo = Some(texto(2).to_owned()).filter(|t| !t.is_empty());
            }
            _ => {}
        }
        let p = &self.placas["npcs"][&id];
        let numero = |c: &str, padrao: f32| p[c].as_f64().map_or(padrao, |v| v as f32);
        if p.is_object() {
            f.ajuste = AjusteDoNome {
                deslocamento: numero("o", 0.0),
                deslocamento_morto: numero("d", 0.0),
                escala_da_malha: Some(numero("s", 1.0)).filter(|s| *s > 0.0).unwrap_or(1.0),
            };
        }
        f
    }

    /// Animação de uma magia de jogador; `None` sem animação conhecida.
    #[must_use]
    pub fn magia(&self, skill: i32, nivel: u32, hit_time_ms: u32, taxa: f32) -> Option<Conjuracao> {
        // Como no som: a linha do nível, se houver, vale mais que a da magia.
        let do_nivel = self.magias.get(format!("{skill}_{nivel}"));
        let linha = do_nivel.unwrap_or(&self.magias[skill.to_string()]);
        Some(Conjuracao {
            skill: skill.unsigned_abs(),
            animacao: linha["anim"].as_str()?.to_owned(),
            estilo: linha["style"].as_i64().unwrap_or(0) as i32,
            hit_time_ms,
            taxa,
        })
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn o_gesto_e_o_do_nivel_da_magia() {
        let mut t = Tabelas::default();
        t.carregar(
            b"{}",
            b"{}",
            br#"{"77":{"anim":"D","style":0},"77_2":{"anim":"E","style":1}}"#,
        );
        let gesto = |nivel| t.magia(77, nivel, 500, 1.0).map(|c| (c.animacao, c.estilo));
        assert_eq!(gesto(2), Some(("E".into(), 1)));
        assert_eq!(gesto(1), Some(("D".into(), 0)));
        assert_eq!(gesto(9), Some(("D".into(), 0)));
    }
}
