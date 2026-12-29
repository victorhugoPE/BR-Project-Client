//! Vagas de ossos no buffer compartilhado: blocos contíguos, com reaproveitamento.

#[derive(Debug, Default)]
pub struct Arena {
    fim: u32,
    livres: Vec<(u32, u32)>,
}

impl Arena {
    /// `reservado` vagas no começo nunca são dadas (a identidade dos modelos rígidos).
    #[must_use]
    pub fn nova(reservado: u32) -> Self {
        Self {
            fim: reservado,
            livres: Vec::new(),
        }
    }

    pub fn pedir(&mut self, n: u32) -> u32 {
        if let Some(i) = self.livres.iter().position(|&(_, t)| t >= n) {
            let (inicio, t) = self.livres[i];
            if t == n {
                self.livres.remove(i);
            } else {
                self.livres[i] = (inicio + n, t - n);
            }
            return inicio;
        }
        let inicio = self.fim;
        self.fim += n;
        inicio
    }

    pub fn devolver(&mut self, inicio: u32, n: u32) {
        if n == 0 {
            return;
        }
        let i = self.livres.partition_point(|&(a, _)| a < inicio);
        self.livres.insert(i, (inicio, n));
        // Junta vizinhos para os blocos não encolherem com o tempo.
        let mut i = i.saturating_sub(1);
        while i + 1 < self.livres.len() {
            let (a, ta) = self.livres[i];
            let (b, tb) = self.livres[i + 1];
            if a + ta == b {
                self.livres[i] = (a, ta + tb);
                self.livres.remove(i + 1);
            } else {
                i += 1;
            }
        }
        if let Some(&(a, t)) = self.livres.last()
            && a + t == self.fim
        {
            self.fim = a;
            self.livres.pop();
        }
    }

    /// Vagas em uso ou no meio do buffer.
    #[must_use]
    pub fn tamanho(&self) -> u32 {
        self.fim
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn reaproveita_e_junta() {
        let mut a = Arena::nova(1);
        let (x, y, z) = (a.pedir(10), a.pedir(10), a.pedir(5));
        assert_eq!((x, y, z), (1, 11, 21));
        a.devolver(x, 10);
        a.devolver(y, 10);
        assert_eq!(a.pedir(20), 1);
        a.devolver(1, 20);
        a.devolver(z, 5);
        assert_eq!(a.tamanho(), 1);
    }
}
