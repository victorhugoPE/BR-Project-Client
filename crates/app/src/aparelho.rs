//! Nível do celular (`device-profile.js` `classifyDeviceProfile`), para o teto de seres.

/// Sinais do aparelho; o que falta não conta.
#[derive(Debug, Clone, Default)]
pub struct Sinais {
    /// Nome da placa que o WebGPU informa.
    pub placa: String,
    /// `navigator.deviceMemory`, em GB.
    pub memoria: f64,
    pub nucleos: f64,
    pub iphone: bool,
}

fn numero_depois<'a>(texto: &'a str, marca: &str) -> Option<u32> {
    let resto: &'a str = texto.split_once(marca)?.1;
    let digitos: String = resto
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(char::is_ascii_digit)
        .collect();
    digitos.parse().ok()
}

/// Seres desenhados num celular: 70 (fraco), 80 (médio) ou 100 (forte).
#[must_use]
pub fn maximo_de_seres(s: &Sinais) -> usize {
    const FRACO: usize = 70;
    const MEDIO: usize = 80;
    const FORTE: usize = 100;
    if s.iphone {
        return MEDIO;
    }
    let placa = s.placa.to_ascii_lowercase();
    let adreno = numero_depois(&placa, "adreno");
    let mali = numero_depois(&placa, "mali-g");
    let fraca = adreno.is_some_and(|n| (300..650).contains(&n))
        || mali.is_some_and(|n| (30..=57).contains(&n));
    if fraca || (s.memoria > 0.0 && s.memoria <= 4.0) {
        return FRACO;
    }
    let forte = adreno.is_some_and(|n| n >= 650)
        || mali.is_some_and(|n| (71..=999).contains(&n))
        || placa.contains("apple gpu");
    if forte {
        return FORTE;
    }
    let mut pontos = 0;
    pontos += match s.nucleos as u32 {
        8.. => 2,
        6..8 => 1,
        1..=4 => -1,
        _ => 0,
    };
    pontos += match s.memoria {
        m if m >= 8.0 => 2,
        m if m >= 4.0 => 1,
        m if m > 0.0 && m <= 2.0 => -2,
        _ => 0,
    };
    match pontos {
        3.. => FORTE,
        ..=-1 => FRACO,
        _ => MEDIO,
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn s(placa: &str, memoria: f64, nucleos: f64) -> Sinais {
        Sinais {
            placa: placa.into(),
            memoria,
            nucleos,
            iphone: false,
        }
    }

    #[test]
    fn niveis_como_no_referencia() {
        assert_eq!(maximo_de_seres(&s("Adreno (TM) 619", 8.0, 8.0)), 70);
        assert_eq!(maximo_de_seres(&s("adreno-7xx", 4.0, 8.0)), 70);
        assert_eq!(maximo_de_seres(&s("Adreno (TM) 740", 8.0, 8.0)), 100);
        assert_eq!(maximo_de_seres(&s("", 8.0, 8.0)), 100);
        assert_eq!(maximo_de_seres(&s("", 0.0, 8.0)), 80);
        let iphone = Sinais {
            iphone: true,
            ..s("Apple GPU", 0.0, 6.0)
        };
        assert_eq!(maximo_de_seres(&iphone), 80);
    }
}
