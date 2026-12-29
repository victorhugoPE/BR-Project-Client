'use strict';
// Server packets and browser requests grouped by subject, one file per area.
//
// An area exports:
//   receive   { opcode: (r, ctx) => message | [messages] | null }   server -> browser
//   receiveEx { sub:    (r, ctx) => ... }                            same, for 0xFE + H sub
//   requests  { op:     (msg, ctx) => void }                         browser -> server
// `r` is the PacketReader after the opcode; a message is the JSON sent to the page ({ op, ... }).
// Messages read before enterWorld wait and are sent right after it, in order.
// `ctx`: { bridge, game, state, send(writer), emit(message), log(text), selfId }
//   state is an empty object per area and per game session.
// Browser data is never trusted: use int()/text(), which throw on bad input (the request is dropped).

const NAMES = [
  'confirms',
  'pets',
  'forge',
  'player-state',
  'world-fx',
  'friends',
  'party-extra',
  'clan-extra',
  'castles',
  'stadium',
  'shop-extra',
  'community',
  'gm-tools',
  'fishing',
];

// EnterWorld sends a few dozen packets before UserInfo; this only stops a runaway.
const MAX_QUEUED = 500;

function int(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`integer out of ${min}..${max}`);
  return value;
}

function text(value, maxLength) {
  if (typeof value !== 'string' || value.length > maxLength || value.includes('\0')) throw new RangeError('bad text');
  return value;
}

function collect(kind, areas) {
  const table = new Map();
  for (const area of areas) {
    for (const [key, handler] of Object.entries(area[kind] || {})) {
      const id = kind === 'requests' ? key : Number(key);
      if (table.has(id)) throw new Error(`${kind} ${key} is in ${table.get(id).area} and ${area.name}`);
      table.set(id, { area: area.name, handler });
    }
  }
  return table;
}

const areas = NAMES.map(name => ({ name, ...require(`./${name}.js`) }));
const tables = {
  receive: collect('receive', areas),
  receiveEx: collect('receiveEx', areas),
  requests: collect('requests', areas),
};

class Areas {
  constructor(bridge, game) {
    this.queue = [];
    this.bridge = bridge;
    this.contexts = new Map(NAMES.map(name => [name, {
      bridge, game, state: {},
      get selfId() { return bridge.selfId; },
      send: writer => game._send(writer.build()),
      emit: message => this.emit(message),
      log: line => bridge.log(`${name}: ${line}`),
    }]));
  }

  emit(message) {
    if (this.bridge.entered) this.bridge.send(message);
    else if (this.queue.length < MAX_QUEUED) this.queue.push(message);
  }

  flush() {
    for (const message of this.queue.splice(0)) this.bridge.send(message);
  }

  /** @returns {boolean} false when no area reads this packet. A handler returns `false`,
   *  without reading, to leave a shared opcode to gameclient. */
  receive(kind, id, reader) {
    const entry = tables[kind].get(id);
    if (!entry) return false;
    const out = entry.handler(reader, this.contexts.get(entry.area));
    if (out === false) return false;
    for (const message of Array.isArray(out) ? out : [out]) if (message) this.emit(message);
    return true;
  }

  /** @returns {boolean} false when no area knows this browser op */
  request(msg) {
    const entry = tables.requests.get(msg.op);
    if (!entry) return false;
    entry.handler(msg, this.contexts.get(entry.area));
    return true;
  }
}

module.exports = { Areas, tables, int, text };
