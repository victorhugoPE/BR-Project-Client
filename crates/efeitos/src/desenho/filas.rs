//! Filas de instâncias do quadro: ordenadas para virar poucos desenhos, sem alocar de novo.
use placa::{Placa, wgpu};
use std::ops::Range;

/// Modos de mistura.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum Modo {
    #[default]
    Opaco,
    Modulado,
    /// Cor já multiplicada pelo alfa.
    Alfa,
    Soma,
    /// Brighten: 1, 1 - fonte.
    Clareia,
    Escurece,
}

/// Sprite translúcido de um emissor do mapa (`translucida` em `tintas.wgsl`).
pub const ESTILO_LUZ_DO_MAPA: u32 = 8;

impl Modo {
    #[must_use]
    pub fn do_estilo(estilo: u32) -> Self {
        match estilo {
            0 => Self::Opaco,
            1 | 4 | 7 | ESTILO_LUZ_DO_MAPA => Self::Alfa,
            2 => Self::Modulado,
            5 => Self::Escurece,
            6 => Self::Clareia,
            _ => Self::Soma,
        }
    }
}

/// Quando desenhar, como o three ordena os transparentes do cliente anterior: `renderOrder`, o mais longe
/// antes e, no mesmo lugar, na ordem de criação (efeito, depois emissor). O modo de mistura não
/// entra: um escurecimento posto antes de um brilho fica por baixo dele.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct Ordem {
    /// 0: o anel do alvo (`renderOrder` -1); 1: o resto.
    pub camada: u8,
    pub longe: u32,
    pub serie: u32,
    pub emissor: u16,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct Chave {
    /// Preenchida pela fila (`Fila::ordem`).
    pub ordem: Ordem,
    pub modo: Modo,
    pub vetor: u16,
    /// Seção de malha (mais 1) e se tem duas faces; nas fitas, o vetor da segunda textura (mais
    /// 1); 0 no resto.
    pub malha: u32,
    pub duas_faces: bool,
}

impl Chave {
    fn mesmo_desenho(self, o: Self) -> bool {
        (
            self.ordem,
            self.modo,
            self.vetor,
            self.malha,
            self.duas_faces,
        ) == (o.ordem, o.modo, o.vetor, o.malha, o.duas_faces)
    }
}

pub struct Fila<T> {
    /// Vale para o que for posto daqui em diante.
    pub ordem: Ordem,
    itens: Vec<(Chave, u32, T)>,
    dados: Vec<T>,
    pub trechos: Vec<(Chave, Range<u32>)>,
    pub buffer: Option<wgpu::Buffer>,
}

impl<T> Default for Fila<T> {
    fn default() -> Self {
        Self {
            ordem: Ordem::default(),
            itens: Vec::new(),
            dados: Vec::new(),
            trechos: Vec::new(),
            buffer: None,
        }
    }
}

impl<T: bytemuck::Pod> Fila<T> {
    pub fn limpar(&mut self) {
        self.itens.clear();
    }

    pub fn por(&mut self, mut chave: Chave, item: T) {
        chave.ordem = self.ordem;
        self.itens.push((chave, self.itens.len() as u32, item));
    }

    /// Ordena, junta em trechos e devolve os dados contíguos. Não usa a placa.
    pub fn fechar(&mut self) -> &[T] {
        // A ordenação estável aloca a cada quadro; o número de entrada desempata igual.
        self.itens.sort_unstable_by_key(|i| (i.0, i.1));
        self.dados.clear();
        self.trechos.clear();
        for (chave, _, item) in &self.itens {
            let n = self.dados.len() as u32;
            self.dados.push(*item);
            match self.trechos.last_mut() {
                Some((c, r)) if c.mesmo_desenho(*chave) => r.end = n + 1,
                _ => self.trechos.push((*chave, n..n + 1)),
            }
        }
        &self.dados
    }

    pub fn subir(&mut self, placa: &Placa) {
        self.fechar();
        if self.dados.is_empty() {
            return;
        }
        let bytes: &[u8] = bytemuck::cast_slice(&self.dados);
        if self
            .buffer
            .as_ref()
            .is_none_or(|b| b.size() < bytes.len() as u64)
        {
            self.buffer = Some(placa.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("efeitos"),
                size: (bytes.len() as u64).next_power_of_two().max(4096),
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }));
        }
        if let Some(b) = &self.buffer {
            placa.queue.write_buffer(b, 0, bytes);
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn a_luz_do_mapa_mistura_por_alfa_e_a_das_magias_soma() {
        assert_eq!(Modo::do_estilo(ESTILO_LUZ_DO_MAPA), Modo::Alfa);
        assert_eq!(Modo::do_estilo(3), Modo::Soma);
    }

    #[test]
    fn desenha_na_ordem_dos_efeitos_e_dos_emissores_nao_na_do_modo() {
        let mut f = Fila::<u32>::default();
        let chave = |modo| Chave {
            modo,
            ..Default::default()
        };
        let em = |longe, emissor| Ordem {
            camada: 1,
            longe,
            serie: 1,
            emissor,
        };
        // Escurecimento no primeiro emissor, brilho no segundo, e um efeito mais longe.
        for (ordem, modo, v) in [
            (em(9, 1), Modo::Soma, 1),
            (em(9, 0), Modo::Escurece, 2),
            (em(9, 0), Modo::Escurece, 3),
            (em(2, 0), Modo::Soma, 4),
        ] {
            f.ordem = ordem;
            f.por(chave(modo), v);
        }
        assert_eq!(f.fechar(), [4, 2, 3, 1]);
        assert_eq!(f.trechos.len(), 3);
        assert_eq!(f.trechos[1].1, 1..3);
    }
}
