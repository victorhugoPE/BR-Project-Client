//! Janelas e lampiões: no original o material é auto-iluminado pelo alfa da própria textura
//! (`Shader` com `SelfIllumination` = `Diffuse`), sempre; de noite o vidro fica aceso porque o
//! resto escurece. A lista de nomes sai de `ferramentas/extrair_luzes.py --texturas`.
use std::collections::HashSet;
use std::sync::OnceLock;

/// Corte do alfa impossível que marca o vidro no vértice (65535 em milésimos).
pub const MARCA: f32 = 65.535;

/// `textura` pode vir com pasta e extensão.
#[must_use]
pub fn e_vitral(textura: &str) -> bool {
    static NOMES: OnceLock<HashSet<&'static str>> = OnceLock::new();
    let nomes = NOMES.get_or_init(|| include_str!("vitrais.txt").lines().collect());
    let base = textura.rsplit('/').next().unwrap_or(textura);
    let sem = base
        .strip_suffix(".png")
        .or_else(|| base.strip_suffix(".ktx2"))
        .unwrap_or(base);
    nomes.contains(sem.to_ascii_lowercase().as_str())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn reconhece_as_janelas_de_giran() {
        assert!(e_vitral("Giran_wall01c_win"));
        assert!(e_vitral("props/textures/Giran_wall01c_win.png"));
        assert!(!e_vitral("Giran_floor"));
    }
}
