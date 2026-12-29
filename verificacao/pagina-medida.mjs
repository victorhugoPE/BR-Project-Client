// Código que roda DENTRO da página medida. Cada função é enviada como texto.

/** Antes de qualquer código da página: sem som, e anota quadros, recados do motor e erros. */
export function preparar() {
  const m = window.__medida = { quadros: [], motor: [], erros: [], placa: null };
  const tocar = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { this.muted = true; return tocar.call(this); };
  for (const nome of ['AudioContext', 'webkitAudioContext']) {
    const Base = window[nome];
    if (!Base) continue;
    window[nome] = class extends Base {
      constructor(...a) { super(...a); this.suspend(); }
      resume() { return Promise.resolve(); }
    };
  }
  // O motor desenha numa tarefa separada: os números dele chegam como recados (contratos::pagina).
  const Trabalhador = window.Worker;
  window.Worker = class extends Trabalhador {
    constructor(...a) {
      super(...a);
      this.addEventListener('message', e => {
        let d = e.data;
        if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
        if (d?.tipo === 'quadros') m.motor.push(d);
        else if (d?.tipo === 'erro') m.erros.push(String(d.mensagem));
        else if (d?.tipo === 'pronto') m.placa = d;
      });
    }
  };
  addEventListener('error', e => m.erros.push(String(e.message)));
  addEventListener('unhandledrejection', e => m.erros.push(String(e.reason)));
  let antes = 0;
  const quadro = agora => {
    if (antes) m.quadros.push(agora - antes);
    antes = agora;
    requestAnimationFrame(quadro);
  };
  requestAnimationFrame(quadro);
}

/** Faixa com a contagem regressiva; vira "terminado" sozinha. */
export function contagem({ segundos, nome }) {
  document.getElementById('teste-aviso')?.remove();
  clearInterval(window.__avisoT);
  const d = document.createElement('div');
  d.id = 'teste-aviso';
  d.style.cssText = 'position:fixed;top:4px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;'
    + 'background:#b45309;color:#fff;font:bold 15px sans-serif;padding:6px 10px;border-radius:6px';
  document.body.append(d);
  const fim = Date.now() + segundos * 1000;
  const passo = () => {
    const r = Math.max(0, Math.ceil((fim - Date.now()) / 1000));
    if (r > 0) d.textContent = `EM TESTE: ${nome} - faltam ${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')} - nao toque`;
    else { d.textContent = 'TESTE TERMINADO'; d.style.background = '#15803d'; clearInterval(window.__avisoT); }
  };
  passo();
  window.__avisoT = setInterval(passo, 1000);
}
