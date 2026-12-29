//! Leitores dos formatos do cliente anterior para estruturas simples. Todos conferem o que leem:
//! arquivo estragado vira `Erro::Formato`, nunca pânico.
pub mod bspfloor;
pub mod cena;
pub mod decos;
pub mod epk1;
pub mod geodados;
pub mod gltf;
pub mod luzes;
pub mod terreno;
pub mod zstd;
