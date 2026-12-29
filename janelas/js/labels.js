// Ponte: rótulos 3D não existem na página (os nomes sobre as cabeças ficam para o motor).
export { Nameplates } from './nameplates.js';
export function makeLabel(text) {
  return { name: '', position: { x: 0, y: 0, z: 0 }, userData: { nameplate: { text } } };
}
