//! O que as tabelas de magia dizem do som: o que é tiro de alma e o que não tem gesto de corpo
//! (`soulshot.json` e `skillanim.json`, como `shotInfo` e `castStyleOf` do cliente anterior).
use crate::erro::ErroSom;
use serde_json::Value;

#[derive(Debug, Default)]
pub struct Magias {
    tiros: Value,
    anim: Value,
}

fn json(nome: &'static str, bytes: &[u8]) -> Result<Value, ErroSom> {
    serde_json::from_slice(bytes).map_err(|e| ErroSom::Json(nome, e))
}

impl Magias {
    pub fn carregar(tiros: &[u8], anim: &[u8]) -> Result<Self, ErroSom> {
        Ok(Self {
            tiros: json("soulshot.json", tiros)?,
            anim: json("skillanim.json", anim)?,
        })
    }

    #[must_use]
    pub fn e_tiro(&self, id: u32) -> bool {
        let linha = &self.tiros["shots"][id.to_string()];
        matches!(linha["kind"].as_str(), Some("soulshot" | "spiritshot")) && linha["grade"].is_u64()
    }

    /// Estilo 0: poção, erva, cúbico, pergaminho abençoado.
    #[must_use]
    pub fn sem_corpo(&self, id: u32, nivel: u32) -> bool {
        let base = &self.anim[id.to_string()];
        let tem = base["levels"]
            .as_array()
            .is_some_and(|l| l.iter().any(|v| v.as_u64() == Some(nivel.into())));
        let linha = self.anim.get(format!("{id}_{nivel}")).unwrap_or(base);
        tem && linha["style"].as_i64() == Some(0)
    }
}
