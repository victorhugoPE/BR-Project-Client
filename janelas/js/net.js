// M2 netcode: WebSocket client speaking the frozen JSON gateway contract.
//
// Wire format: one JSON object per message, discriminated by `op`.
//   client -> server: login{deviceId}, enterChar{slot},
//                     moveTo{x,y,z}, say{channel,text}
//   server -> client: auth_ok{chars[]},
//                     enterWorld{char{name,race,classId,x,y,z,heading}},
//                     addPlayer{id,name,race,classId,x,y,z,heading},
//                     addNpc{id,npcId,name,x,y,z,heading},
//                     move{id,tx,ty,tz}, remove{id}, chat{from,channel,text}
// Coordinates are L2 world units (~cm, Z-up); convert with coords.js.
//
// The gateway URL is configurable: ?ws=ws://host:port query param, or
// localStorage 'brpc.wsUrl'. Default depends on where the page is served:
// localhost/127.0.0.1 keeps the legacy ws://127.0.0.1:8090 (the real M2
// gateway); any other host (e.g. the public tunnel) uses a same-origin
// WebSocket at /ws (wss: for https pages, ws: for http).

export const DEFAULT_WS_URL = 'ws://127.0.0.1:8090';
// The gateway sends {op:'hb'} every 5 s. Once beats are flowing, this much
// silence means the link is dead (a dropped Wi-Fi may not close the socket for
// minutes): the client closes it and reports close{reason:'timeout'}.
export const SILENCE_LIMIT_MS = 15000;
const WATCHDOG_TICK_MS = 2000;

/** IPv4 privado (10/8, 172.16/12, 192.168/16): máquina na rede local. */
export function isLanHost(host) {
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(String(host || ''));
  if (!m) return false;
  const a = Number(m[1]), b = Number(m[2]);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function gatewayUrl() {
  const q = new URLSearchParams(location.search).get('ws');
  if (q) return q;
  const stored = localStorage.getItem('brpc.wsUrl');
  if (stored) return stored;
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
    return DEFAULT_WS_URL;
  // aberto por um IP da rede local (ex.: celular no mesmo Wi-Fi em
  // http://192.0.2.10:8083/): o gateway de desenvolvimento escuta na 8090
  // da mesma máquina; o servidor de assets não repassa /ws
  if (isLanHost(location.hostname)) return `ws://${location.hostname}:8090`;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

export function deviceId() {
  let id = localStorage.getItem('brpc.deviceId');
  if (!id) {
    id = (crypto.randomUUID && crypto.randomUUID())
      || Array.from(crypto.getRandomValues(new Uint8Array(16)),
        b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('brpc.deviceId', id);
  }
  return id;
}

export class NetClient {
  constructor() {
    this.ws = null;
    this.url = null;
    this.handlers = new Map();       // op -> Set<fn(msg)>; special ops: 'open', 'close', 'error'
    this.connected = false;
    this.log = [];            // raw message ring (verification/debug)
    this.logMax = 200;
    this.lastInboundAt = 0;
    this.beating = false;     // true after the first hb: the watchdog only runs then
    this.watchdog = null;
    this.onHandlerError = null; // optional (op, error): main.js sends it to the server log
    this.onInbound = null;    // optional (op) hook for the ?perf=1 capture; not on the normal path
  }

  _stopWatchdog() {
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
    this.beating = false;
  }

  _checkSilence() {
    if (!this.ws || !this.beating) return;
    // A hidden tab may be throttled or frozen: judge silence only while visible,
    // and give the link a fresh window when the tab comes back.
    if (typeof document !== 'undefined' && document.hidden) { this.lastInboundAt = Date.now(); return; }
    if (Date.now() - this.lastInboundAt <= SILENCE_LIMIT_MS) return;
    this.disconnect();
    this._emit('close', { reason: 'timeout' });
  }

  _log(dir, msg) {
    this.log.push({ dir, ...msg });
    if (this.log.length > this.logMax) this.log.shift();
  }

  on(op, fn) {
    if (!this.handlers.has(op)) this.handlers.set(op, new Set());
    this.handlers.get(op).add(fn);
  }

  off(op, fn) {
    const set = this.handlers.get(op);
    if (set) set.delete(fn);
  }

  _emit(op, msg) {
    const set = this.handlers.get(op);
    if (set && set.size > 0) {
      for (const fn of Array.from(set)) {
        try { fn(msg); } catch (e) {
          console.error(`net handler ${op}:`, e);
          this.onHandlerError?.(op, e);
        }
      }
    } else if (op !== 'open' && op !== 'close') {
      console.warn('net: unhandled op', op, msg);
    }
  }

  connect(url = gatewayUrl()) {
    this.disconnect();
    this.url = url;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.connected = true;
      this.lastInboundAt = Date.now();
      this.watchdog = setInterval(() => this._checkSilence(), WATCHDOG_TICK_MS);
      this._emit('open', {});
      // Se a tela de login oficial estiver presente no DOM, o main.js assume
      // o controle e decide quando enviar o 'login' após o clique do botão.
      const doc = typeof document !== 'undefined' ? document : null;
      if (doc?.getElementById('login-screen')) return;

      // Envia credenciais explícitas se preenchidas na interface (ex: root/root)
      // caso contrário, cai no deviceId para modo compatível.
      const acc = doc?.getElementById('account-input')?.value?.trim();
      const pass = doc?.getElementById('password-input')?.value?.trim();
      const payload = (acc && pass)
        ? { account: acc, password: pass, deviceId: deviceId() }
        : { deviceId: deviceId() };
      if (this.ws === ws) this.send('login', payload);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.connected = false;
      this.ws = null;
      this._stopWatchdog();
      this._emit('close', {});
    };
    ws.onerror = () => { if (this.ws === ws) this._emit('error', {}); };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastInboundAt = Date.now();
      let msg;
      try { msg = JSON.parse(ev.data); } catch { console.warn('net: bad JSON', ev.data); return; }
      if (msg && msg.op === 'hb') { this.beating = true; return; }
      if (this.onInbound) this.onInbound(msg?.op);
      if (msg && typeof msg.op === 'string') { this._log('in', msg); this._emit(msg.op, msg); }
      else console.warn('net: message without op', msg);
    };
  }

  disconnect() {
    const ws = this.ws;
    this.ws = null;
    this.connected = false;
    this._stopWatchdog();
    if (ws) {
      // Cancelling a connecting handshake also queues an error. Retire all
      // callbacks before close so it cannot report against a later socket.
      ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
      ws.close();
    }
  }

  send(op, fields = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    if (this.filter && !this.filter(op, fields)) return false;   // observer mode
    this._log('out', { op, ...fields });
    this.ws.send(JSON.stringify({ op, ...fields }));
    return true;
  }
}
