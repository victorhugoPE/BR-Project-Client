// ScreenMessage — HUD de mensagens cinematográficas e de alerta central na tela
//
// Baseado no pacote canônico ExShowScreenMessage (0xfe:0x38):
//   - Posições (Top, Middle, Bottom)
//   - Tipografia dourada/âmbar com glow cinematográfico
//   - Fade in / Fade out configurável via CSS

export class ScreenMessageHUD {
  constructor(parent = document.body) {
    this.parent = parent;
    const el = document.createElement('div');
    el.id = 'l2-screen-msg-hud';
    el.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;pointer-events:none;' +
      'z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;';
    this.el = el;
    parent.appendChild(el);

    // Top banner container
    this.topBox = document.createElement('div');
    this.topBox.style.cssText = 'position:absolute;top:15%;left:50%;transform:translateX(-50%);' +
      'display:flex;flex-direction:column;align-items:center;gap:6px;width:80%;max-width:800px;text-align:center;';
    el.appendChild(this.topBox);

    // Middle banner container
    this.midBox = document.createElement('div');
    this.midBox.style.cssText = 'position:absolute;top:38%;left:50%;transform:translate(-50%, -50%);' +
      'display:flex;flex-direction:column;align-items:center;gap:8px;width:90%;max-width:900px;text-align:center;';
    el.appendChild(this.midBox);
  }

  /**
   * Exibe mensagem na tela com temporizador canônico. Uma por vez, como no original
   * (ResetAllMessage): a nova troca o texto da que está na tela, e texto vazio limpa.
   * O servidor atualiza contagens 10x por segundo com mensagens repetidas.
   * @param {object} o
   *   text {string} Texto da mensagem
   *   time {number} Duração em ms (default: 3500)
   *   position {number} 1..3 Top, 4..6 Middle (default: 5)
   *   size {number} 0 pequeno, 1 grande
   */
  show({ text = '', time = 3500, position = 5, size = 1 } = {}) {
    clearTimeout(this._timer);
    if (!text) { this._hide(); return; }
    if (!this.msgEl) {
      this.msgEl = document.createElement('div');
      this.msgEl.style.cssText = 'font-family:-apple-system,"Segoe UI",sans-serif;' +
        'font-weight:700;letter-spacing:0.04em;color:#fde047;' +
        'text-shadow:0 0 12px rgba(250,204,21,0.8), 0 2px 4px rgba(0,0,0,0.9);' +
        'padding:8px 24px;border-radius:6px;background:rgba(8,11,16,0.6);' +
        'border:1px solid rgba(250,204,21,0.3);backdrop-filter:blur(4px);' +
        'opacity:0;transform:scale(0.92);transition:opacity 0.3s ease, transform 0.3s ease;';
    }
    const msgEl = this.msgEl;
    msgEl.style.fontSize = size === 1 ? '22px' : '15px';
    msgEl.textContent = text;
    const targetBox = (position <= 3) ? this.topBox : this.midBox;
    if (msgEl.parentNode !== targetBox) targetBox.appendChild(msgEl);

    // Fade in
    requestAnimationFrame(() => {
      if (this.msgEl !== msgEl) return;   // cleared meanwhile
      msgEl.style.opacity = '1';
      msgEl.style.transform = 'scale(1)';
    });
    this._timer = setTimeout(() => this._hide(), Math.max(1500, time));
  }

  // Fade out and remove
  _hide() {
    const msgEl = this.msgEl;
    if (!msgEl) return;
    this.msgEl = null;
    msgEl.style.opacity = '0';
    msgEl.style.transform = 'scale(0.95)';
    setTimeout(() => msgEl.remove(), 350);
  }
}
