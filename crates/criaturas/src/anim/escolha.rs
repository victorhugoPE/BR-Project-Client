//! Qual clipe mostrar para cada gesto (cliente anterior `character.js`, `entities.js`).

/// Postura da arma, pelo `handness` do `weapongrp` (`stances.json`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Postura {
    #[default]
    Mao,
    UmaMao,
    DuasMaos,
    Dupla,
    Haste,
    Arco,
    DuplaMao,
}

impl Postura {
    #[must_use]
    pub fn de_handness(h: u8) -> Self {
        match h {
            1 | 6 => Self::UmaMao,
            2 => Self::DuasMaos,
            3 => Self::Dupla,
            4 => Self::Haste,
            5 => Self::Arco,
            7 => Self::DuplaMao,
            _ => Self::Mao,
        }
    }

    /// Aceita o token do cliente anterior (`hand`, `1hs`, `bow`...).
    #[must_use]
    pub fn de_nome(nome: &str) -> Self {
        (0..=7)
            .map(Self::de_handness)
            .find(|p| p.nome() == nome)
            .unwrap_or_default()
    }

    #[must_use]
    pub fn nome(self) -> &'static str {
        match self {
            Self::Mao => "hand",
            Self::UmaMao => "1hs",
            Self::DuasMaos => "2hs",
            Self::Dupla => "dual",
            Self::Haste => "pole",
            Self::Arco => "bow",
            Self::DuplaMao => "dualfist",
        }
    }
}

/// Índice do clipe lógico na postura (`_clip`): `attack` é o `atk01` do cliente; sem o
/// clipe da postura fica o sem sufixo.
#[must_use]
pub fn clipe_na_postura(nomes: &[String], logico: &str, postura: Postura) -> Option<usize> {
    let base = if logico == "attack" { "atk01" } else { logico };
    com_sufixo(nomes, base, postura).or_else(|| nomes.iter().position(|c| c == logico))
}

/// O original sorteia entre três golpes; falta o segundo ou o terceiro em algumas armas.
#[must_use]
pub fn clipe_do_ataque(nomes: &[String], qual: u8, postura: Postura) -> Option<usize> {
    let base = match qual % 3 {
        0 => "atk01",
        1 => "atk02",
        _ => "atk03",
    };
    com_sufixo(nomes, base, postura).or_else(|| clipe_na_postura(nomes, "attack", postura))
}

fn com_sufixo(nomes: &[String], base: &str, postura: Postura) -> Option<usize> {
    if !matches!(postura, Postura::Mao | Postura::DuplaMao) {
        // Roda a cada pose de cada jogador armado: compara sem montar o nome.
        let achar = |minusculo: bool| {
            nomes.iter().position(|c| {
                c.split_at_checked(base.len()).is_some_and(|(t, resto)| {
                    let igual = if minusculo {
                        t.bytes().eq(base.bytes().map(|b| b.to_ascii_lowercase()))
                    } else {
                        t == base
                    };
                    igual && resto.strip_prefix('_') == Some(postura.nome())
                })
            })
        };
        return achar(false).or_else(|| achar(true));
    }
    None
}

/// Índices dos clipes de um NPC por função (os nomes já vêm resolvidos de `arquivos`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ClipesDoNpc {
    pub parado: Option<usize>,
    pub andar: Option<usize>,
    pub correr: Option<usize>,
    pub atacar: Option<usize>,
    pub morrer: Option<usize>,
    pub guarda: Option<usize>,
    pub gestos: [Option<usize>; 3],
}

#[cfg(test)]
mod testes {
    use super::*;

    fn nomes(n: &[&str]) -> Vec<String> {
        n.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn postura_do_guerreiro() {
        let n = nomes(&[
            "attack",
            "atk01_1hs",
            "idle",
            "idle_1hs",
            "spatk01_1hs",
            "run",
        ]);
        let c = |l, p| clipe_na_postura(&n, l, p).map(|i| n[i].as_str());
        assert_eq!(c("attack", Postura::UmaMao), Some("atk01_1hs"));
        let tres = nomes(&["attack", "atk01_1hs", "atk03_1hs"]);
        let golpe = |q, p| clipe_do_ataque(&tres, q, p);
        assert_eq!(
            [0, 1, 2, 5].map(|q| golpe(q, Postura::UmaMao)),
            [Some(1), Some(1), Some(2), Some(2)]
        );
        assert_eq!(golpe(2, Postura::Mao), Some(0));
        assert_eq!(c("attack", Postura::Mao), Some("attack"));
        assert_eq!(c("attack", Postura::DuplaMao), Some("attack"));
        assert_eq!(c("idle", Postura::UmaMao), Some("idle_1hs"));
        assert_eq!(c("run", Postura::Arco), Some("run"));
        assert_eq!(c("spAtk01", Postura::UmaMao), Some("spatk01_1hs"));
        assert_eq!(Postura::de_handness(5).nome(), "bow");
        assert_eq!(Postura::de_nome("dualfist"), Postura::DuplaMao);
    }
}
