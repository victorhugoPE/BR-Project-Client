// Ponte: o motor de áudio do cliente anterior não toca aqui. Os sons do mundo vêm do motor (`Sons`) e
// tocam no `som.js`; as janelas pedem os seus (cliques, vozes) ao mesmo tocador. Volumes e
// mudo são os da janela de opções do cliente anterior; o `volumes` do motor é ignorado.
import { criarSom } from './ponte/som.js';

export const AUDIO_PRIORITY = 3;
export const RADIUS_UNIT = 50;
export const DEFAULT_RADIUS = 80;

const CHAVE = 'brpc.audio';   // a mesma caixa do cliente anterior
const volumes = { master: 0.7, music: 0.35, sfx: 0.8, ambient: 0.45, ui: 0.6, voice: 0.8 };
try {
  const salvo = JSON.parse(localStorage.getItem(CHAVE) || '{}');
  for (const k of Object.keys(volumes)) {
    if (typeof salvo[k] === 'number') volumes[k] = Math.min(1, Math.max(0, salvo[k]));
  }
} catch { /* armazenamento bloqueado */ }

const FALA_DO_TUTORIAL = /^tutorial_voice_[0-9]{3}[a-z]?$/;
let fala = 0;
const som = criarSom();   // começa mudo até o primeiro `volumes`
const tocar = (ref, { volume = 255, bus = 'sfx' } = {}) => {
  if (ref) som.comando({ c: 'tocar', som: String(ref).toLowerCase(), pos: null, ganho: volume / 255, alcance: 0, canal: bus, tom: 1, id: null });
};

export const audio = {
  ready: true,
  volumes,
  nativeRandom: Math.random,
  nativePacketAudio: null,
  lastPacketSound: null,
  lastPlayedPacketSound: null,
  /** Comandos do motor (recado `sons`). */
  doMotor(comandos) {
    for (const c of comandos) if (c.c !== 'volumes') som.comando(c);
  },
  init: () => Promise.resolve(),
  resume() {},
  setVolume(bus, valor) {
    volumes[bus] = Math.min(1, Math.max(0, valor));
    som.comando({ c: 'volumes', volumes: { ...volumes } });
    try { localStorage.setItem(CHAVE, JSON.stringify(volumes)); } catch { /* ignora */ }
  },
  play2D: tocar,
  playOneOf(refs, posicao, opcoes) {
    const validos = posicao ? [] : (refs || []).filter(Boolean);
    if (validos.length) tocar(validos[(Math.random() * validos.length) | 0], opcoes);
  },
  playInterfaceVoice(nome) {
    if (nome) som.comando({ c: 'voz', nome: String(nome) });
  },
  // O pacote PlaySound do servidor, como o `native-packet-audio.js`: 0 é som (quest e afins),
  // 2 é a fala do tutorial (depois do atraso, em segundos inteiros; o pedido novo troca o
  // pendente). A música (1) o cliente anterior não toca.
  playPacketSound(pacote) {
    const nome = String(pacote?.sound ?? '');
    if (nome && pacote.soundType === 0) {
      tocar(nome, { bus: 'ui' });
    } else if (pacote?.soundType === 2 && FALA_DO_TUTORIAL.test(nome.toLowerCase())) {
      clearTimeout(fala);
      fala = setTimeout(() => som.comando({ c: 'voz', nome: nome.toLowerCase(), unica: true }),
        Math.trunc((pacote.delay | 0) / 1000) * 1000);
    } else return { status: 'unsupported', reason: 'packet-sound-type' };
    return { status: 'playing' };
  },
  packetAudioState: () => ({ ready: false, sources: 0, active: 0 }),
  // no mundo quem toca é o motor
  playAt() {},
  prefetch() {},
  setListener() {},
  updatePacketAudio() {},
  abortPending() {},
  music() {},
  stopMusic() {},
  ambientStop() {},
  ambientStopAll() {},
};
