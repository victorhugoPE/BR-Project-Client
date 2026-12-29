// Marcador do jogador compartilhado entre o mapa grande e o radar.
// Só em memória: some ao recarregar a página.
let marker = null;
const listeners = new Set();

function emit() { for (const fn of [...listeners]) { try { fn(marker); } catch {} } }

/** Marcador atual {x, y, name} (coordenadas L2) ou null. */
export function getMarker() { return marker; }

/** Define o marcador; coordenadas inválidas limpam. */
export function setMarker({ x, y, name = '' } = {}) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) { clearMarker(); return; }
  marker = Object.freeze({ x, y, name: String(name || '') });
  emit();
}

export function clearMarker() {
  if (!marker) return;
  marker = null;
  emit();
}

/** Registra um ouvinte; devolve a função que cancela. */
export function onMarkerChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
