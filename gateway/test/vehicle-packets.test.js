'use strict';
// Boats (0x59..0x5D, 0x71..0x73, 0xBA), doors (0x4C/0x4D), StaticObject (0x99)
// and RelationChanged (0xCE) through the real decoder and bridge, plus the
// byte-exact C2S builders (server c2s RequestGetOnVehicle & co).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PacketWriter } = require('../src/l2io.js');
const { GameSession } = require('../src/gameclient.js');
const { Bridge } = require('../src/bridge.js');
const { buildPacket } = require('../src/request-registry.js');

function fixture() {
  const ws = new EventEmitter(), messages = [], errors = [];
  ws.readyState = 1; ws.send = raw => messages.push(JSON.parse(raw));
  const bridge = new Bridge(ws, {}, () => {}), game = new GameSession();
  game.crypt.decrypt = () => {};
  bridge.game = game; bridge.entered = true; bridge._wireGame(game, {}, true);
  game.state = 'IN_GAME';
  game.on('parseError', e => errors.push(e));
  const sent = [];
  game._send = buf => sent.push(Buffer.from(buf));
  return { game, bridge, messages, errors, sent };
}
function pkt(op, ...ds) { const w = new PacketWriter().writeC(op); ds.forEach(d => w.writeD(d)); return w.build(); }
function D(...ds) { const b = Buffer.alloc(ds.length * 4); ds.forEach((d, i) => b.writeInt32LE(d, i * 4)); return b; }

const S2C = [
  ['VehicleInfo 0x59', 0x59, [7, -100, 200, -300, 16384], { op: 'vehicleInfo', boatId: 7, x: -100, y: 200, z: -300, heading: 16384 }],
  ['VehicleDeparture 0x5A', 0x5a, [7, 200, 90, 1, 2, 3], { op: 'vehicleDeparture', boatId: 7, moveSpeed: 200, rotSpeed: 90, x: 1, y: 2, z: 3 }],
  ['VehicleCheckLocation 0x5B', 0x5b, [7, 4, 5, 6, 700], { op: 'vehicleCheck', boatId: 7, x: 4, y: 5, z: 6, heading: 700 }],
  ['GetOnVehicle 0x5C', 0x5c, [500, 7, -10, 20, 30], { op: 'vehicleGetOn', id: 500, boatId: 7, x: -10, y: 20, z: 30 }],
  ['GetOffVehicle 0x5D', 0x5d, [500, 7, 11, 12, 13], { op: 'vehicleGetOff', id: 500, boatId: 7, x: 11, y: 12, z: 13 }],
  ['MoveToLocationInVehicle 0x71', 0x71, [500, 7, 1, 2, 3, 4, 5, 6], { op: 'vehicleMove', id: 500, boatId: 7, tx: 1, ty: 2, tz: 3, x: 4, y: 5, z: 6 }],
  ['StopMoveToLocationInVehicle 0x72', 0x72, [500, 7, 1, 2, 3, 99], { op: 'vehicleStop', id: 500, boatId: 7, x: 1, y: 2, z: 3, heading: 99 }],
  ['ValidateLocationInVehicle 0x73', 0x73, [500, 7, 1, 2, 3, 99], { op: 'vehicleValidate', id: 500, boatId: 7, x: 1, y: 2, z: 3, heading: 99 }],
  ['VehicleStart 0xBA', 0xba, [7, 1], { op: 'vehicleStart', boatId: 7, runState: 1 }],
  ['DoorInfo 0x4C', 0x4c, [268500001, 23220001, 0, 0, 1, 3000, 4000, 1, 2],
    { op: 'doorInfo', objId: 268500001, doorId: 23220001, autoAttackable: 0, closed: true, curHp: 3000, maxHp: 4000, showHp: true, damage: 2 }],
  ['DoorStatusUpdate 0x4D', 0x4d, [268500001, 0, 6, 1, 23220001, 4000, 0],
    { op: 'doorStatus', objId: 268500001, doorId: 23220001, autoAttackable: 1, closed: false, curHp: 0, maxHp: 4000, damage: 6 }],
  ['StaticObject 0x99', 0x99, [15, 268500002], { op: 'staticObject', staticId: 15, objId: 268500002 }],
  ['RelationChanged 0xCE', 0xce, [500, 0x2180, 1, -5, 2], { op: 'relationChanged', id: 500, relation: 0x2180, autoAttackable: true, karma: -5, pvpFlag: 2 }],
];
for (const [name, op, ds, expected] of S2C) {
  test(`${name} decodes and reaches the browser`, () => {
    const f = fixture();
    f.game._onPacket(pkt(op, ...ds));
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.messages, [expected]);
  });
}

test('C2S GetOn 0x42 is 17 bytes: boat + relative xyz', () => {
  const f = fixture();
  f.game.getOnVehicle(7, -10, 20, 30);
  assert.equal(f.sent[0].length, 17);
  assert.deepEqual(f.sent[0], Buffer.concat([Buffer.from([0x42]), D(7, -10, 20, 30)]));
});
test('C2S GetOff 0x43 is 17 bytes: boat + world xyz', () => {
  const f = fixture();
  f.game.getOffVehicle(7, 100, 200, 300);
  assert.deepEqual(f.sent[0], Buffer.concat([Buffer.from([0x43]), D(7, 100, 200, 300)]));
});
test('C2S MoveInVehicle 0x5C is 29 bytes: boat + dest + origin', () => {
  const f = fixture();
  f.game.moveInVehicle(7, 1, 2, 3, 4, 5, 6);
  assert.equal(f.sent[0].length, 29);
  assert.deepEqual(f.sent[0], Buffer.concat([Buffer.from([0x5c]), D(7, 1, 2, 3, 4, 5, 6)]));
});
test('C2S CannotMoveAnymoreInVehicle 0x5D is 21 bytes', () => {
  const f = fixture();
  f.game.cannotMoveInVehicle(7, 1, 2, 3, 4);
  assert.equal(f.sent[0].length, 21);
  assert.deepEqual(f.sent[0], Buffer.concat([Buffer.from([0x5d]), D(7, 1, 2, 3, 4)]));
});
test('request-registry vehicle entries match the server layouts', () => {
  assert.deepEqual(buildPacket('RequestGetOnVehicle', { _boatId: 7, _x: -10, _y: 20, _z: 30 }),
    Buffer.concat([Buffer.from([0x42]), D(7, -10, 20, 30)]));
  assert.deepEqual(buildPacket('RequestGetOffVehicle', { _boatId: 7, _x: 1, _y: 2, _z: 3 }),
    Buffer.concat([Buffer.from([0x43]), D(7, 1, 2, 3)]));
  assert.equal(buildPacket('RequestMoveToLocationInVehicle', { _boatId: 7, _x: 1, _y: 2, _z: 3, _ox: 4, _oy: 5, _oz: 6 }).length, 29);
  assert.equal(buildPacket('RequestCannotMoveAnymoreInVehicle', { _boatId: 7, _x: 1, _y: 2, _z: 3, _heading: 4 }).length, 21);
});

test('validatePosition carries the boat id in the trailing D (21 bytes)', () => {
  const f = fixture();
  f.game.validatePosition(10, 20, 30, 400, 7);
  assert.equal(f.sent[0].length, 21);
  assert.deepEqual(f.sent[0], Buffer.concat([Buffer.from([0x48]), D(10, 20, 30, 400, 7)]));
});
test('bridge: boat-relative validatePosition passes the small-coordinate range check', () => {
  const f = fixture();
  assert.equal(f.bridge._validatePosition({ x: -120, y: 340, z: 10, heading: 100, boatId: 7 }), true);
  assert.deepEqual(f.sent[0], Buffer.concat([Buffer.from([0x48]), D(-120, 340, 10, 100, 7)]));
  assert.equal(f.bridge._validatePosition({ x: -120, y: 340, z: 10, heading: 100 }), false); // same call on foot: out of world
});
