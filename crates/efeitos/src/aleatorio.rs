//! Sorteio das partículas: xorshift, sem dependência e repetível nos testes.
#[derive(Debug, Clone, Copy)]
pub struct Sorteio(u32);

impl Sorteio {
    #[must_use]
    pub fn novo(semente: u32) -> Self {
        Self(semente.wrapping_mul(0x9E37_79B9) | 1)
    }

    /// Em [0, 1).
    pub fn um(&mut self) -> f32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        (x >> 8) as f32 / 16_777_216.0
    }

    /// `FRange::GetRand`.
    pub fn faixa(&mut self, f: [f32; 2]) -> f32 {
        f[0] + (f[1] - f[0]) * self.um()
    }

    pub fn inteiro(&mut self, n: u32) -> u32 {
        ((self.um() * n as f32) as u32).min(n.saturating_sub(1))
    }
}
