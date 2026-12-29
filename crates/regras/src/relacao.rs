//! Ícones de cerco e guerra ao lado do nome (cliente anterior `relation-icons.js`, `RelationChanged`).
//! A cor do nome no cliente anterior é sempre a mesma (`#dcdcdc`): a relação só põe ícones.

pub const LIDER: i32 = 0x80;
pub const EM_CERCO: i32 = 0x200;
pub const ATACANTE: i32 = 0x400;
pub const ALIADO: i32 = 0x800;
pub const INIMIGO: i32 = 0x1000;
pub const GUERRA_MUTUA: i32 = 0x8000;
pub const GUERRA_DE_UM_LADO: i32 = 0x10000;

/// Camadas na ordem de desenho, com os nomes do atlas `pledge.json`.
#[must_use]
pub fn icones(relacao: i32) -> &'static [&'static str] {
    let tem = |b| relacao & b != 0;
    let (atacante, lider) = (tem(ATACANTE), tem(LIDER));
    if tem(ALIADO) || tem(INIMIGO) {
        if !tem(EM_CERCO) {
            return &[];
        }
        return match (tem(ALIADO), atacante, lider) {
            (true, true, true) => &["bluesword", "blueattleader"],
            (true, true, false) => &["bluesword"],
            (true, false, true) => &["blueshield", "blueleader"],
            (true, false, false) => &["blueshield"],
            (false, true, true) => &["redsword", "redattleader"],
            (false, true, false) => &["redsword"],
            (false, false, true) => &["redshield", "redleader"],
            (false, false, false) => &["redshield"],
        };
    }
    match (tem(GUERRA_DE_UM_LADO), tem(GUERRA_MUTUA)) {
        (true, true) => &["war_double"],
        (true, false) => &["war_single"],
        _ => &[],
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn cerco_e_guerra() {
        assert_eq!(icones(ALIADO), &[] as &[&str]);
        assert_eq!(
            icones(ALIADO | EM_CERCO | LIDER),
            &["blueshield", "blueleader"]
        );
        assert_eq!(icones(INIMIGO | EM_CERCO | ATACANTE), &["redsword"]);
        assert_eq!(icones(GUERRA_DE_UM_LADO), &["war_single"]);
        assert_eq!(icones(GUERRA_DE_UM_LADO | GUERRA_MUTUA), &["war_double"]);
        assert_eq!(icones(GUERRA_MUTUA), &[] as &[&str]);
    }
}
