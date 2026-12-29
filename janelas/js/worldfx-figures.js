// Ponte: cercas e linhas do mundo (cerco, duelo) são desenho do motor.
export function fenceSegments() { return []; }
export function createFigures() {
  return new Proxy({}, { get: (_, p) => (p === 'then' ? undefined : () => {}) });
}
