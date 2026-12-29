// Ponte: as janelas só precisam do caminho do transcodificador (ícones KTX2 em canvas 2D).
export function ktx2TranscoderPath() {
  return new URL('../../vendor/addons/libs/basis/', import.meta.url).href;
}
