'use strict';
// world-fx area: bytes follow each BRProject writeImpl (serverpackets/*.java).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const { Areas } = require('../src/areas/index.js');
const area = require('../src/areas/world-fx.js');

function send(bytes) {
  const ws = new EventEmitter(), messages = [], errors = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.areas = new Areas(bridge, game);
  game.state = 'IN_GAME';
  game.on('parseError', e => errors.push(e));
  game._onPacket(bytes);
  assert.deepEqual(errors, []);
  return messages;
}

// Every handler must consume exactly the packet.
function read(bytes) {
  const r = new PacketReader(bytes);
  const op = r.readC();
  const handler = op === 0xfe ? area.receiveEx[r.readH()] : area.receive[op];
  const out = handler(r, {});
  assert.equal(r.remaining(), 0, 'bytes left over');
  return out;
}

const d = (w, ...values) => { for (const v of values) w.writeD(v); return w; };
const pk = (op, ...values) => d(new PacketWriter().writeC(op), ...values);
const both = (bytes, expected) => {
  assert.deepEqual(read(bytes), expected);
  assert.deepEqual(send(bytes), expected ? [expected] : []);
};

test('SunRise / SunSet: consumed, the clock already follows ClientSetTime', () => {
  both(pk(0x1c).build(), null);
  both(pk(0x1d).build(), null);
});

test('Earthquake', () => {
  both(pk(0xc4, -81000, 244000, -3500, 20, 10, 1).build(),
    { op: 'earthquake', x: -81000, y: 244000, z: -3500, intensity: 20, duration: 10 });
});

test('SpecialCamera and NormalCamera', () => {
  both(pk(0xc7, 268500, 1800, 180, -5, 3000, 10000, 12, -40, 1, 2, 3).build(), {
    op: 'specialCamera', id: 268500, dist: 1800, yaw: 180, pitch: -5, time: 3000, duration: 10000,
    turn: 12, rise: -40, widescreen: true, relative: true });
  both(pk(0xc7, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 1).build(), {
    op: 'specialCamera', id: 1, dist: 2, yaw: 3, pitch: 4, time: 5, duration: 6,
    turn: 7, rise: 8, widescreen: false, relative: false });
  both(pk(0xc8).build(), { op: 'normalCamera' });
});

test('CameraMode, EventTrigger, ShowXMasSeal', () => {
  both(pk(0xf1, 1).build(), { op: 'cameraMode', mode: 1 });
  both(pk(0xcf, 2418001).writeC(1).build(), { op: 'eventTrigger', id: 2418001, on: true });
  both(pk(0xcf, 2418002).writeC(0).build(), { op: 'eventTrigger', id: 2418002, on: false });
  both(pk(0xf2, 5561).build(), { op: 'xmasSeal', itemId: 5561 });
});

test('ExColosseumFenceInfo and ExPlayScene', () => {
  both(d(new PacketWriter().writeC(0xfe).writeH(0x09), 90001, 2, 11, -22, 33, 400, 600).build(),
    { op: 'fence', id: 90001, type: 2, x: 11, y: -22, z: 33, sizeX: 400, sizeY: 600 });
  both(new PacketWriter().writeC(0xfe).writeH(0x5b).build(), { op: 'playScene' });
});

function primitive(name, items) {
  const w = new PacketWriter().writeC(0xfe).writeH(0x24).writeS(name);
  d(w, 100, 200, 300, 2147483647, 2147483647, items.length);
  for (const [type, label, rgb, colored, ...pos] of items) d(w.writeC(type).writeS(label), ...rgb, colored, ...pos);
  return w.build();
}

test('ExServerPrimitive: points and lines, colours packed', () => {
  both(primitive('Área', [
    [1, 'ponto é', [255, 128, 1], 1, 10, 20, 30],
    [2, '', [0, 255, 0], 0, 1, 2, 3, 4, 5, 6],
  ]), { op: 'primitive', name: 'Área', points: [[10, 20, 30, 0xff8001]], lines: [[1, 2, 3, 4, 5, 6, 0x00ff00]] });
});

test('ExServerPrimitive: the white dummy point at z 16384 only clears the name', () => {
  both(primitive('FarmLimit', [[1, '', [255, 255, 255], 0, 100, 200, 16384]]),
    { op: 'primitive', name: 'FarmLimit', points: [], lines: [] });
});

test('ExServerPrimitive: item count is capped', () => {
  const items = Array.from({ length: 2100 }, (_, i) => [1, '', [1, 2, 3], 0, i, i, i]);
  assert.equal(read(primitive('cheio', items)).points.length, 1000);
});

// Captured on the local BRProject server (//geo pos and //sequence + //movie play).
const hex = h => Buffer.from(h, 'hex');
test('real packets: GM position drawing and SpecialCamera', () => {
  both(hex('fe240050004f0053000000b042feff702ffcff80c1ffffffffff7fffffff7f030000000150004f0053000000ff000000000000000000000001000000b042feff702ffcff50f4ffff02000000000000ff0000000000000000000000b042feff702ffcff50f4ffffb042feff7f2ffcff50f4ffff02000000000000ff0000000000000000000000bf42feff7f2ffcff50f4ffffb042feff7f2ffcff50f4ffff'), {
    op: 'primitive', name: 'POS', points: [[-114000, -250000, -2992, 0xff0000]],
    lines: [[-114000, -250000, -2992, -114000, -249985, -2992, 0x00ff00], [-113985, -249985, -2992, -114000, -249985, -2992, 0x00ff00]] });
  both(hex('c774e30010bc020000b40000000a000000e8030000b80b00001400000005000000010000000000000000000000'), {
    op: 'specialCamera', id: 268493684, dist: 700, yaw: 180, pitch: 10, time: 1000, duration: 3000,
    turn: 20, rise: 5, widescreen: true, relative: false });
});

test('the area sends no requests', () => {
  assert.deepEqual(Object.keys(area.requests), []);
});
