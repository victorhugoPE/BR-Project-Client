use crate::{Camera, Placa, Recepcao, VistaDaLuz};

/// Ordem do desenho dentro da passagem principal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Fase {
    /// Grava profundidade, sem recorte: vai primeiro, a placa do celular descarta o que fica atrás.
    Opaco,
    /// Folhas, cercas: `discard` no shader (e cobertura por alfa com MSAA).
    Recortado,
    /// Não grava profundidade; a parte ordena o que é seu de trás para a frente.
    Transparente,
}

impl Fase {
    pub const ORDEM: [Self; 3] = [Self::Opaco, Self::Recortado, Self::Transparente];
}

/// Uma parte do jogo que entra no quadro (mundo, criaturas, efeitos...).
pub trait Parte {
    /// Antes da passagem: escrever buffers, cortar o que está fora da tela.
    fn preparar(&mut self, _placa: &Placa, _camera: &Camera) {}

    /// Os mapas de sombra (ou os vazios): refaça o seu grupo quando `geracao` mudar.
    fn receber_sombra(&mut self, _placa: &Placa, _recepcao: &Recepcao) {}

    /// Muda quando muda o que é parado e faz sombra: o mapa guardado é refeito.
    fn revisao_parada(&self) -> u64 {
        0
    }

    /// Grava na profundidade o que faz sombra, da vista da luz.
    fn projetar(
        &mut self,
        _placa: &Placa,
        _vista: &VistaDaLuz<'_>,
        _passe: &mut wgpu::RenderPass<'_>,
    ) {
    }

    /// Chamada uma vez por fase. O grupo 0 (câmera) já está ligado; use os grupos 1 a 3.
    fn desenhar(&self, fase: Fase, passe: &mut wgpu::RenderPass<'_>);

    /// Por cima de tudo, em valores de tela (o que no cliente anterior é texto da página), com pipelines de
    /// `Placa::pipeline_sobre`. Chamada uma vez, da última parte da lista para a primeira: a
    /// primeira fica por cima.
    fn sobre(&self, _passe: &mut wgpu::RenderPass<'_>) {}
}
