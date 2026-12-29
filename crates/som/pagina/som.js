// Lado da página do som: recebe os comandos do motor (`crates/som/src/comando.rs`) e toca com
// Web Audio, como o `audio.js` do cliente anterior. Começa mudo: só o primeiro `volumes` liga os canais.
const CANAIS = ['music', 'sfx', 'ambient', 'ui', 'voice'];
const CACHE_BYTES = { pc: 32 << 20, celular: 12 << 20 };
// 7 ms de Ogg Opus, para saber se o navegador decodifica.
const OPUS_PROVA = 'T2dnUwACAAAAAAAAAAAAAAAAAAAAAAIotXIBE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAAAAAAABAAAASZW+VAEuT3B1c1RhZ3MGAAAAZmZtcGVnAQAAABQAAABlbmNvZGVyPUxhdmMgbGlib3B1c09nZ1MABPgEAAAAAAAAAAAAAAIAAADbWnPVAgcGCAvmOyOrYAgIrLMOxg==';

const decodificar = (ctx, bytes) => new Promise((ok, erro) => ctx.decodeAudioData(bytes, ok, erro)?.then?.(ok, erro));

export function criarSom({ base = '/audio', buscar = (url) => fetch(url), celular = matchMedia('(pointer: coarse)').matches, alvo = window } = {}) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return { comando() {}, fechar() {} };
  const ctx = new Ctx();
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  const canais = Object.fromEntries(CANAIS.map((n) => {
    const g = ctx.createGain();
    g.connect(master);
    return [n, g];
  }));

  // -- destravar no primeiro toque ------------------------------------------
  const GESTOS = ['pointerdown', 'touchend', 'keydown'];
  const destravar = () => {
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (pendente) { pendente.play().catch(() => {}); pendente = null; }
    if (ctx.state === 'running') for (const g of GESTOS) alvo.removeEventListener(g, destravar);
  };
  let pendente = null;            // música recusada antes do gesto
  for (const g of GESTOS) alvo.addEventListener(g, destravar, { passive: true });

  // -- arquivos ----------------------------------------------------------------
  const cache = new Map();        // url -> { buffer, bytes }, o mais velho primeiro
  const baixando = new Map();
  const faltando = new Set();
  let bytes = 0;
  let manifesto = null, ios = null;
  let formatos = { sfx: 'ogg', voice: 'ogg', music: 'ogg' };

  async function lerJson(url) {
    const r = await buscar(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  const pronto = (async () => {
    manifesto = await lerJson(`${base}/manifest.json`);
    let vorbis = false, opus = false;
    vorbis = document.createElement('audio').canPlayType('audio/ogg; codecs="vorbis"') !== '';
    try {
      const b = Uint8Array.from(atob(OPUS_PROVA), (c) => c.charCodeAt(0)).buffer;
      opus = (await decodificar(ctx, b)).length > 0;
    } catch { /* sem Ogg Opus */ }
    formatos = { sfx: opus ? 'ogg' : 'ios', voice: vorbis ? 'ogg' : 'ios', music: vorbis ? 'ogg' : 'ios' };
    const i = manifesto.ios;
    if (i?.manifest && Object.values(formatos).includes('ios')) {
      ios = await lerJson(`${base}/${i.manifest}${i.v ? `?v=${i.v}` : ''}`);
    }
  })().catch((e) => console.warn('[som] sem manifesto, calado:', e.message));

  function urlDe(rel) {
    const tipo = rel.split('/', 1)[0];
    const v = formatos[tipo] === 'ios' ? ios?.files?.[rel] : null;
    if (v) return `${base}/ios/${rel.replace(/\.ogg$/, ios.kinds?.[tipo]?.ext || '.caf')}?v=${v}`;
    const h = manifesto?.hashes?.[rel];
    return h ? `${base}/${rel}?v=${h}` : `${base}/${rel}`;
  }

  function carregar(rel) {
    const url = urlDe(rel);
    const tem = cache.get(url);
    if (tem) {
      cache.delete(url);
      cache.set(url, tem);
      return Promise.resolve(tem.buffer);
    }
    if (faltando.has(url)) return Promise.resolve(null);
    if (!baixando.has(url)) {
      baixando.set(url, (async () => {
        try {
          const r = await buscar(url);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const buffer = await decodificar(ctx, await r.arrayBuffer());
          const n = buffer.length * buffer.numberOfChannels * 4;
          cache.set(url, { buffer, bytes: n });
          bytes += n;
          const limite = celular ? CACHE_BYTES.celular : CACHE_BYTES.pc;
          for (const [velho, e] of cache) {
            if (bytes <= limite || velho === url) break;
            cache.delete(velho);
            bytes -= e.bytes;
          }
          return buffer;
        } catch (e) {
          if (e.name !== 'AbortError') { faltando.add(url); console.warn(`[som] ${rel}: ${e.message}`); }
          return null;
        } finally {
          baixando.delete(url);
        }
      })());
    }
    return baixando.get(url);
  }

  const relDoSom = (som) => {
    const r = manifesto?.sfx?.[som];
    return r ? `sfx/${r}` : null;
  };

  // -- tocar -------------------------------------------------------------------
  function panner([x, y, z], alcance) {
    const p = ctx.createPanner();
    Object.assign(p, {
      panningModel: 'HRTF', distanceModel: 'linear', refDistance: 0, rolloffFactor: 1, maxDistance: alcance,
      coneInnerAngle: 90, coneOuterAngle: 240, coneOuterGain: 0.55,
    });
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z);
    return p;
  }

  function fonte(buffer, { ganho, canal, pos, alcance, tom = 1, loop = false }) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = loop;
    src.playbackRate.value = tom;
    const g = ctx.createGain();
    g.gain.value = ganho;
    const nos = [src, g];
    if (pos) nos.push(panner(pos, alcance));
    nos.reduce((a, b) => a.connect(b)).connect(canais[canal] || canais.sfx);
    const soltar = () => { for (const n of nos) n.disconnect(); };
    return { src, ganho: g, soltar };
  }

  const vivos = new Map();        // id -> { parado, src }
  const ambientes = new Map();    // chave -> { src, ganho, soltar } | null enquanto baixa

  async function tocar(c) {
    const h = { parado: false, src: null };
    if (c.id != null) vivos.set(c.id, h);
    await pronto;
    const rel = relDoSom(c.som);
    const buffer = rel && await carregar(rel);
    if (!buffer || h.parado || ctx.state !== 'running') { if (c.id != null) vivos.delete(c.id); return; }
    const f = fonte(buffer, c);
    f.src.onended = () => { f.soltar(); vivos.delete(c.id); };
    h.src = f.src;
    f.src.start();
  }

  async function ambiente(c) {
    if (ambientes.has(c.chave)) return;
    const vaga = {};
    ambientes.set(c.chave, vaga);
    await pronto;
    const rel = relDoSom(c.som);
    const buffer = rel && await carregar(rel);
    if (ambientes.get(c.chave) !== vaga) return;
    if (!buffer) { ambientes.delete(c.chave); return; }
    const f = fonte(buffer, { ...c, canal: 'ambient', loop: true });
    if (c.fade > 0) {
      f.ganho.gain.setValueAtTime(0, ctx.currentTime);
      f.ganho.gain.linearRampToValueAtTime(c.ganho, ctx.currentTime + c.fade);
    }
    f.src.start();
    ambientes.set(c.chave, f);
  }

  function pararAmbiente(chave, fade = 0) {
    const a = ambientes.get(chave);
    ambientes.delete(chave);
    if (!a?.src) return;
    const fim = ctx.currentTime + fade;
    a.ganho.gain.setValueAtTime(a.ganho.gain.value, ctx.currentTime);
    a.ganho.gain.linearRampToValueAtTime(0, fim);
    a.src.onended = a.soltar;
    a.src.stop(fim);
  }

  // -- música em streaming: dois <audio> alternados ------------------------
  const toca = [];
  let vez = 1, musica = null;

  async function trocarMusica(arquivo, fade) {
    const nome = arquivo && (arquivo.endsWith('.ogg') ? arquivo : `${arquivo}.ogg`);
    if (musica?.nome === nome) return;
    if (musica) {
      const m = musica;
      m.ganho.gain.setValueAtTime(m.ganho.gain.value, ctx.currentTime);
      m.ganho.gain.linearRampToValueAtTime(0, ctx.currentTime + fade);
      m.vaga.timer = setTimeout(() => { m.vaga.el.pause(); m.vaga.el.removeAttribute('src'); m.vaga.el.load(); }, fade * 1000 + 50);
      musica = null;
    }
    if (!nome) return;
    vez = (vez + 1) % 2;
    let vaga = toca[vez];
    if (!vaga) {
      const el = document.createElement('audio');
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      const ganho = ctx.createGain();
      ganho.gain.value = 0;
      ctx.createMediaElementSource(el).connect(ganho).connect(canais.music);
      vaga = toca[vez] = { el, ganho, timer: null };
    }
    clearTimeout(vaga.timer);
    musica = { nome, ganho: vaga.ganho, vaga };
    const esta = musica;
    await pronto;
    if (musica !== esta) return;
    vaga.el.loop = true;
    vaga.el.src = urlDe(`music/${nome}`);
    vaga.ganho.gain.cancelScheduledValues(ctx.currentTime);
    vaga.ganho.gain.setValueAtTime(0, ctx.currentTime);
    vaga.ganho.gain.linearRampToValueAtTime(1, ctx.currentTime + fade);
    vaga.el.play().catch((e) => { if (e.name === 'NotAllowedError') pendente = vaga.el; });
  }

  let falando = null;              // a fala do tutorial: uma por vez

  async function voz(nome, unica) {
    await pronto;
    const n = nome.toLowerCase();
    // As falas do tutorial (PlaySound tipo 2) ficam fora da pasta das mensagens, na variante "e".
    const rel = /^tutorial_voice_[0-9]{3}[a-z]?$/.test(n) ? `voice/${n}-e.ogg` : `voice/systemmsg/${n}.ogg`;
    const buffer = await carregar(rel);
    if (!buffer || ctx.state !== 'running') return;
    const f = fonte(buffer, { ganho: 1, canal: 'voice' });
    f.src.onended = f.soltar;
    if (unica) {
      try { falando?.stop(); } catch { /* já acabou */ }
      falando = f.src;
    }
    f.src.start();
  }

  function ouvinte({ pos, frente, cima }) {
    const l = ctx.listener;
    if (!l.positionX) { l.setPosition(...pos); l.setOrientation(...frente, ...cima); return; }
    const t = ctx.currentTime;
    for (const [p, v] of [['position', pos], ['forward', frente], ['up', cima]]) {
      ['X', 'Y', 'Z'].forEach((e, i) => l[p + e].setValueAtTime(v[i], t));
    }
  }

  const FAZER = {
    volumes: ({ volumes }) => {
      for (const [n, v] of Object.entries(volumes)) {
        (n === 'master' ? master : canais[n])?.gain.setTargetAtTime(v, ctx.currentTime, 0.02);
      }
    },
    ouvinte,
    tocar,
    parar: ({ id }) => {
      const h = vivos.get(id);
      if (!h) return;
      h.parado = true;
      try { h.src?.stop(); } catch { /* já acabou */ }
      vivos.delete(id);
    },
    musica: ({ arquivo, fade }) => trocarMusica(arquivo, fade),
    ambienteIniciar: ambiente,
    ambienteParar: ({ chave, fade }) => pararAmbiente(chave, fade),
    ambientePararTudo: () => { for (const k of [...ambientes.keys()]) pararAmbiente(k); },
    precarregar: async ({ sons }) => {
      await pronto;
      for (const s of sons) { const rel = relDoSom(s); if (rel) carregar(rel); }
    },
    voz: ({ nome, unica }) => voz(nome, unica),
  };

  return {
    comando(c) { FAZER[c.c]?.(c); },
    fechar() {
      for (const g of GESTOS) alvo.removeEventListener(g, destravar);
      for (const v of toca) v?.el.pause();
      return ctx.close();
    },
  };
}
