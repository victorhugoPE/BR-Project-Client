// Ponte: ajustes de imagem da janela de opções vão ao motor como `Opcao`.
export function updateShaderParams(params) {
  for (const [chave, valor] of Object.entries(params || {})) window.__ponte?.opcao(`shader.${chave}`, valor);
}
export function createSkyMaterial() { return null; }
