'use strict';
// earthquake, cinematic cameras, sunrise, triggers and drawn figures
// Contract: ./index.js

// Debug drawings (ExServerPrimitive) are capped so one packet cannot flood the page.
const MAX_PRIMITIVE_ITEMS = 1000;   // about 50 bytes each: must fit in one 64 KB message
// ExServerPrimitive.sendTo adds a white point at this height to an empty set.
const DUMMY_Z = 16384;

const loc = r => ({ x: r.readD(), y: r.readD(), z: r.readD() });
// The map clock already follows ClientSetTime; SunSet is also sent by //atmosphere
// without any time change, so syncing on these would fight the clock.
const sunTransition = () => null;

function primitive(r) {
  const name = r.readS();
  r.readD(); r.readD(); r.readD();   // position the player entered the world at
  r.readD(); r.readD();              // Integer.MAX_VALUE twice
  const count = r.readD();
  const points = [], lines = [];
  for (let i = 0; i < count; i++) {
    const type = r.readC(), label = r.readS();
    const rgb = ((r.readD() & 0xff) << 16) | ((r.readD() & 0xff) << 8) | (r.readD() & 0xff);
    r.readD();                       // name coloured: names are not drawn
    const from = [r.readD(), r.readD(), r.readD()];
    const to = type === 2 ? [r.readD(), r.readD(), r.readD()] : null;
    if (points.length + lines.length >= MAX_PRIMITIVE_ITEMS) continue;
    if (to) lines.push([...from, ...to, rgb]);
    else if (!(from[2] === DUMMY_Z && rgb === 0xffffff && !label)) points.push([...from, rgb]);
  }
  return { op: 'primitive', name, points, lines };
}

module.exports = {
  receive: {
    0x1c: sunTransition,
    0x1d: sunTransition,
    0xc4: r => {
      const quake = { op: 'earthquake', ...loc(r), intensity: r.readD(), duration: r.readD() };
      r.readD();                         // isNpc
      return quake;
    },
    0xc7: r => {
      const shot = { op: 'specialCamera' };
      for (const key of ['id', 'dist', 'yaw', 'pitch', 'time', 'duration', 'turn', 'rise']) shot[key] = r.readD();
      shot.widescreen = r.readD() === 1;
      shot.relative = r.readD() !== 0;   // yaw measured from the object's heading
      r.readD();                         // skipPath
      return shot;
    },
    0xc8: () => ({ op: 'normalCamera' }),
    0xcf: r => ({ op: 'eventTrigger', id: r.readD(), on: r.readC() === 1 }),
    0xf1: r => ({ op: 'cameraMode', mode: r.readD() }),
    0xf2: r => ({ op: 'xmasSeal', itemId: r.readD() }),
  },
  receiveEx: {
    0x09: r => ({ op: 'fence', id: r.readD(), type: r.readD(), ...loc(r), sizeX: r.readD(), sizeY: r.readD() }),
    0x24: primitive,
    0x5b: () => ({ op: 'playScene' }),
  },
  requests: {},
};
