// Ponte: vitrine do personagem no inventário. O motor desenha no canvas e trata giro e pinça.
import { avisarUmaVez } from '../ponte/aviso.js';
import { saguao, fichaDe } from '../ponte/saguao.js';

export class CharacterShowcaseViewport {
  constructor(container) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'sc-character-canvas';
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:auto;touch-action:none;';
    container.appendChild(this.canvas);
    // como a vitrine do cliente anterior: o contêiner em volta capturaria o dedo e o motor não veria o arrasto
    this.canvas.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
    this._tela = saguao()?.novaTela(this.canvas, 'vitrine') ?? null;
  }

  syncFromPlayer(character, paperdoll) {
    if (character?.modelId) this._tela?.mostrar(fichaDe(character.modelId, paperdoll || {}));
  }

  setZoom() {}
  start() {
    if (!this._tela) avisarUmaVez('vitrine do personagem no inventário: marcador (falta no motor)');
    this._tela?.ativa(true);
  }
  stop() { this._tela?.ativa(false); }
  destroy() { this._tela?.fechar(); this.canvas.remove(); }
}
