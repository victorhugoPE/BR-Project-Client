// Ponte: rosto da janela Personagem. O motor desenha no canvas; sem o saguão, um marcador.
import { avisarUmaVez } from '../ponte/aviso.js';
import { saguao, fichaDe } from '../ponte/saguao.js';

export class CharPortrait {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'cp-face';
    this.canvas.width = 240;
    this.canvas.height = 320;
    this._tela = null;
  }

  refresh(character, paperdoll) {
    if (saguao()) {
      if (!character?.modelId) return;
      this._tela ??= saguao().novaTela(this.canvas, 'retrato');
      this._tela.ativa(true);
      this._tela.mostrar(fichaDe(character.modelId, paperdoll || {}));
      return;
    }
    avisarUmaVez('retrato do personagem: marcador (falta no motor)');
    const c = this.canvas.getContext('2d');
    c.clearRect(0, 0, 240, 320);
    c.fillStyle = 'rgba(201,165,90,.35)';
    c.beginPath();
    c.arc(120, 128, 58, 0, Math.PI * 2);
    c.ellipse(120, 306, 100, 94, 0, Math.PI, Math.PI * 2);
    c.fill();
  }

  cancel() { this._tela?.ativa(false); }
}
