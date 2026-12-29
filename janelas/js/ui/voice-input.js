// Voz → texto para o chat (mobile), via Web Speech API do navegador.
//
// Suporte: Chrome Android e Safari iOS 14.5+ (webkitSpeechRecognition).
// O navegador só libera o microfone em contexto seguro (HTTPS ou localhost),
// então o botão nem aparece fora disso. O áudio é processado pelo serviço de
// reconhecimento do próprio navegador (Google/Apple).

const Recognition = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null;

/** true quando dá para usar voz aqui (API presente + contexto seguro). */
export function voiceInputSupported(win = globalThis) {
  return !!((win.SpeechRecognition || win.webkitSpeechRecognition) && win.isSecureContext);
}

/**
 * Sessão de "segurar para falar".
 *   start()  — começa a ouvir (chame no pointerdown)
 *   stop()   — para e entrega o texto final (pointerup)
 *   cancel() — descarta (pointercancel / arrastou para fora)
 * Callbacks: onInterim(text) enquanto fala, onFinal(text) ao terminar
 * (texto vazio = nada reconhecido), onState('listening'|'idle'|'error', detail).
 */
export function createVoiceInput({ lang, onInterim, onFinal, onState } = {}) {
  const Ctor = Recognition();
  if (!Ctor) return null;
  let rec = null;
  let finalText = '';
  let interimText = '';
  let cancelled = false;
  let delivered = false;

  const deliver = () => {
    if (delivered) return;
    delivered = true;
    const text = `${finalText} ${interimText}`.replace(/\s+/g, ' ').trim();
    onState?.('idle');
    if (!cancelled) onFinal?.(text);
  };

  return {
    get listening() { return !!rec; },
    start() {
      if (rec) return;
      finalText = ''; interimText = ''; cancelled = false; delivered = false;
      rec = new Ctor();
      rec.lang = lang || globalThis.navigator?.language || 'pt-BR';
      rec.interimResults = true;
      rec.continuous = true;            // segue ouvindo enquanto o botão estiver pressionado
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalText += ` ${r[0].transcript}`;
          else interim += r[0].transcript;
        }
        interimText = interim;
        onInterim?.(`${finalText} ${interimText}`.replace(/\s+/g, ' ').trim());
      };
      rec.onerror = (ev) => { onState?.('error', ev?.error || 'error'); };
      rec.onend = () => { rec = null; deliver(); };
      try {
        rec.start();
        onState?.('listening');
      } catch (err) {
        rec = null;
        onState?.('error', err?.message || 'start-failed');
      }
    },
    stop() { if (rec) rec.stop(); },     // onend entrega o texto
    cancel() { cancelled = true; if (rec) rec.abort(); else deliver(); },
  };
}
