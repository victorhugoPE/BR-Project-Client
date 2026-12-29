//! A placa de vídeo pode cair no meio da carga: enviar dados nessa hora não pode derrubar o motor.
#![allow(clippy::unwrap_used)]
use placa::{Opcoes, Placa, wgpu};

#[test]
fn enviar_dados_com_a_placa_caida_nao_entra_em_panico() {
    let placa = pollster::block_on(Placa::abrir_sem_tela(Opcoes::default())).unwrap();
    placa.destruir();
    for tamanho in [0usize, 3, 4, 1021] {
        placa.buffer_com("queda", &vec![7; tamanho], wgpu::BufferUsages::VERTEX);
    }
}
