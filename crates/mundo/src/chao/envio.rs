//! O chão preparado subindo à placa em passos pequenos: nenhum passo copia mais de [`PASSO`].
use super::desenho::{ChaoNaPlaca, DesenhoDoChao, Modo};
use super::preparo::{Camadas, ChaoPreparado};
use crate::textura::{Pilha, linhas};
use placa::Placa;
use std::collections::VecDeque;

/// Bytes por passo.
const PASSO: usize = 1 << 20;

enum Passo {
    Textura {
        qual: usize,
        camada: usize,
        nivel: u32,
        linha: u32,
        linhas: u32,
    },
    Vertices(usize),
    Indices(usize),
    Pipeline(Modo),
}

pub struct ChaoEmEnvio {
    pronto: ChaoNaPlaca,
    camadas: [Camadas; 3],
    vertices: Vec<u8>,
    indices: Vec<u8>,
    passos: VecDeque<Passo>,
}

fn passos_de_textura(qual: usize, c: &Camadas, saida: &mut VecDeque<Passo>) {
    for camada in 0..c.camadas.len() {
        for nivel in 0..c.molde.niveis {
            let (por_linha, total) = linhas(
                c.molde.formato,
                (c.molde.largura >> nivel).max(1),
                (c.molde.altura >> nivel).max(1),
            );
            let de_cada = (PASSO as u32 / por_linha).max(1);
            for linha in (0..total).step_by(de_cada as usize) {
                saida.push_back(Passo::Textura {
                    qual,
                    camada,
                    nivel,
                    linha,
                    linhas: de_cada.min(total - linha),
                });
            }
        }
    }
}

impl ChaoEmEnvio {
    /// Cria as texturas e os buffers, ainda vazios.
    #[must_use]
    pub fn novo(placa: &Placa, desenho: &mut DesenhoDoChao, p: ChaoPreparado) -> Self {
        let camadas = [p.difusas, p.pesos, p.longe];
        let pilhas = camadas
            .each_ref()
            .map(|c| Pilha::nova(&placa.device, c.molde, c.camadas.len() as u32));
        let vertices = bytemuck::cast_slice(&p.geometria.vertices).to_vec();
        let indices: Vec<u8> = bytemuck::cast_slice(&p.geometria.indices).to_vec();
        let pronto = ChaoNaPlaca::novo(
            placa,
            desenho,
            p.superficie,
            p.geometria,
            (p.ordem, p.conjunto_de, &p.conjuntos),
            &p.azulejo,
            (p.tem_assado, p.tem_misturas),
            pilhas,
        );
        let mut passos = VecDeque::new();
        for (qual, c) in camadas.iter().enumerate() {
            passos_de_textura(qual, c, &mut passos);
        }
        passos.extend((0..vertices.len()).step_by(PASSO).map(Passo::Vertices));
        passos.extend((0..indices.len()).step_by(PASSO).map(Passo::Indices));
        // Todos os modos que este mapa pode desenhar: nada compila quando aparece na tela.
        passos.extend(
            pronto
                .modos_usados(desenho.piso)
                .into_iter()
                .map(Passo::Pipeline),
        );
        Self {
            pronto,
            camadas,
            vertices,
            indices,
            passos,
        }
    }

    /// Faz um passo; devolve os bytes, ou `None` se já subiu tudo.
    pub fn avancar(
        &mut self,
        placa: &Placa,
        desenho: &mut DesenhoDoChao,
        comum: &wgpu::BindGroupLayout,
    ) -> Option<usize> {
        match self.passos.pop_front()? {
            Passo::Textura {
                qual,
                camada,
                nivel,
                linha,
                linhas: quantas,
            } => {
                let c = &self.camadas[qual];
                let dados = c.camadas.get(camada)?.get(nivel as usize);
                Some(dados.map_or(0, |d| {
                    self.pronto.pilhas()[qual].enviar_faixa(
                        &placa.queue,
                        camada as u32,
                        nivel,
                        d,
                        linha,
                        quantas,
                    )
                }))
            }
            Passo::Vertices(i) => {
                let fim = (i + PASSO).min(self.vertices.len());
                self.pronto
                    .gravar_vertices(&placa.queue, i, &self.vertices[i..fim]);
                Some(fim - i)
            }
            Passo::Indices(i) => {
                let fim = (i + PASSO).min(self.indices.len());
                self.pronto
                    .gravar_indices(&placa.queue, i, &self.indices[i..fim]);
                Some(fim - i)
            }
            Passo::Pipeline(modo) => {
                desenho.garantir(placa, comum, modo, desenho.molhado);
                // Conta como um passo cheio: um por quadro.
                Some(PASSO)
            }
        }
    }

    #[must_use]
    pub fn acabou(&self) -> bool {
        self.passos.is_empty()
    }

    #[must_use]
    pub fn terminar(self) -> ChaoNaPlaca {
        self.pronto
    }
}
