// Brilho de "ativado" dos atalhos — L2_SkillTime.ToggleEffect do Interlude.
//
// O original client desenha esta animação (13 quadros de 32x32, 9 quadros/s) sobre
// o slot cujo item está em uso automático (soulshot, e potion quando o servidor
// a liga) ou cuja skill de alternar está ligada. A tira KTX2 vem de
// tools/ui/build_toggle_effect.py; aqui ela vira um sprite CSS (variável
// --l2-toggle-fx em :root) que o style.css anima por cima de .l2-toggle-active.
// Uma única decodificação; depois é só CSS, sem custo por quadro em JS.

import { loadKtx2Canvas } from './ktx2-rgba.js';

const META_URL = '/ui/native/l2_skilltime/toggle.json';
let installing = null;

/** Carrega a tira uma vez e publica --l2-toggle-fx / --l2-toggle-fx-time. */
export function installToggleFx({ fetchImpl = fetch.bind(globalThis), root = document.documentElement } = {}) {
  if (installing) return installing;
  installing = fetchImpl(META_URL)
    .then(r => {
      if (!r.ok) throw new Error(`${META_URL}: ${r.status}`);
      return r.json();
    })
    .then(async meta => {
      const canvas = await loadKtx2Canvas(meta.image, { fetchImpl });
      root.style.setProperty('--l2-toggle-fx', `url(${canvas.toDataURL()})`);
      root.style.setProperty('--l2-toggle-fx-time', `${(meta.frames / meta.fps).toFixed(3)}s`);
      root.classList.add('l2-toggle-fx-ready');
      return true;
    })
    .catch(error => {
      console.warn('[toggle-fx] ToggleEffect indisponível:', error.message);
      return false;
    });
  return installing;
}
