'use strict';
// community board, petition and map packets of BRProject, byte by byte from writeImpl/readImpl
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PacketWriter, PacketReader } = require('../src/l2io.js');
const area = require('../src/areas/community.js');

// STATIC_HEADER_BYTES of ShowBoard.java
const HEADERS = ['bypass _bbshome', 'bypass _bbsgetfav', 'bypass _bbsloc', 'bypass _bbsclan',
  'bypass _bbsmemo', 'bypass _maillist_0_1_0_', 'bypass _friendlist_0_', 'bypass _bbsgetfav_add'];

function ctx() {
  const sent = [];
  return { sent, state: {}, send: w => sent.push(w.build()) };
}

function read(table, key, bytes, c = ctx()) {
  const r = new PacketReader(bytes);
  const out = area[table][key](r, c);
  assert.equal(r.remaining(), 0, 'no byte left');
  return out;
}

function board(code) {
  const w = new PacketWriter().writeC(1);
  for (const h of HEADERS) w.writeS(h);
  return w.writeS(code).build();
}

test('ShowBoard: the three parts become one page', () => {
  const c = ctx();
  assert.equal(read('receive', 0x6e, board('101\u0008<html><body>Início '), c), null);
  assert.equal(read('receive', 0x6e, board('102\u0008página '), c), null);
  assert.deepEqual(read('receive', 0x6e, board('103\u0008ação</body></html>'), c),
    { op: 'board', html: '<html><body>Início página ação</body></html>' });
});

test('ShowBoard: empty 102/103 and the biggest page fit one message', () => {
  const c = ctx(), html = `<html>${'ã'.repeat(12262)}`;
  read('receive', 0x6e, board(`101\u0008${html}`), c);
  read('receive', 0x6e, board('102\u0008'), c);
  const out = read('receive', 0x6e, board('103\u0008'), c);
  assert.equal(out.html, html);
  assert.ok(Buffer.byteLength(JSON.stringify(out)) < 64 * 1024);
});

test('ShowBoard: a loose last part is ignored', () => {
  assert.equal(read('receive', 0x6e, board('103\u0008fim')), null);
});

test('ShowBoard: write form (1001) and its field values (1002)', () => {
  assert.deepEqual(read('receive', 0x6e, board('1001\u0008<html>formulário</html>')),
    { op: 'board', html: '<html>formulário</html>', form: true });
  const values = ['0', '0', 'Zé', 'Título', ' ', ''];
  assert.deepEqual(read('receive', 0x6e, board(`1002\u0008${values.map(v => `${v} \u0008`).join('')}`)),
    { op: 'boardFields', values });
});

test('ShowBoard: hidden board has no body', () => {
  assert.deepEqual(read('receive', 0x6e, new PacketWriter().writeC(0).build()), { op: 'boardClose' });
});

test('PetitionVote, maps, calculator, quest guide and mail', () => {
  const none = new PacketWriter().build();
  assert.deepEqual(read('receive', 0xf6, none), { op: 'petitionVote' });
  assert.deepEqual(read('receive', 0x9d, new PacketWriter().writeD(1665).writeD(2).build()),
    { op: 'showMiniMap', mapId: 1665, period: 2 });
  assert.deepEqual(read('receive', 0xde, new PacketWriter().writeS('town_map.Girã').writeD(120).writeD(-45).build()),
    { op: 'townMap', texture: 'town_map.Girã', x: 120, y: -45 });
  assert.deepEqual(read('receive', 0xdc, new PacketWriter().writeD(4393).build()), { op: 'calculator' , id: 4393 });
  assert.deepEqual(read('receiveEx', 0x19, none), { op: 'questInfo' });
  // the server already sends the NEW_MAIL system message
  assert.equal(read('receiveEx', 0x2d, none), null);
});

test('captured from the local BRProject server: map item, calculator item', () => {
  const body = hex => Buffer.from(hex, 'hex').subarray(1);
  assert.deepEqual(read('receive', 0x9d, body('9d8106000001000000')), { op: 'showMiniMap', mapId: 1665, period: 1 });
  assert.deepEqual(read('receive', 0xdc, body('dc29110000')), { op: 'calculator', id: 4393 });
});

// ---- browser -> server

function request(op, msg) {
  const c = ctx();
  area.requests[op]({ op, ...msg }, c);
  assert.equal(c.sent.length, 1);
  return c.sent[0];
}
const bytes = w => w.build();
const p = () => new PacketWriter();

test('requests: exact bytes of each readImpl', () => {
  assert.deepEqual(request('boardOpen', {}), bytes(p().writeC(0x57).writeD(0)));
  assert.deepEqual(request('boardWrite', { url: 'Mail', args: ['Send', '7', 'Zé', 'Título', 'Olá\nmundo'] }),
    bytes(p().writeC(0x22).writeS('Mail').writeS('Send').writeS('7').writeS('Zé').writeS('Título').writeS('Olá\nmundo')));
  assert.deepEqual(request('linkHtml', { link: 'common/augment_01.htm' }),
    bytes(p().writeC(0x20).writeS('common/augment_01.htm')));
  assert.deepEqual(request('petitionSend', { type: 3, content: 'Não consigo andar' }),
    bytes(p().writeC(0x7f).writeS('Não consigo andar').writeD(3)));
  assert.deepEqual(request('petitionCancel', {}), bytes(p().writeC(0x80)));
  assert.deepEqual(request('petitionFeedback', { rate: 4, feedback: 'ótimo' }),
    bytes(p().writeC(0xc8).writeD(0).writeD(4).writeS('ótimo')));
  assert.deepEqual(request('gmList', {}), bytes(p().writeC(0x81)));
  assert.deepEqual(request('showMiniMap', {}), bytes(p().writeC(0xcd)));
  assert.deepEqual(request('tutorialCmd', { command: 'QM1' }), bytes(p().writeC(0x7c).writeS('QM1')));
});

test('requests: bad input is refused and nothing is sent', () => {
  const bad = [
    ['boardWrite', { url: 'Mail', args: ['a'] }],
    ['boardWrite', { url: '', args: ['', '', '', '', ''] }],
    ['boardWrite', { url: 'Mail', args: ['', '', '', '', 'x'.repeat(4001)] }],
    ['linkHtml', { link: '../config.htm' }],
    ['linkHtml', { link: 'config.properties' }],
    ['petitionSend', { type: 0, content: 'x' }],
    ['petitionSend', { type: 10, content: 'x' }],
    ['petitionSend', { type: 1, content: '   ' }],
    ['petitionSend', { type: 1, content: 'x'.repeat(256) }],
    ['petitionFeedback', { rate: 5, feedback: '' }],
    ['petitionFeedback', { rate: 0, feedback: 'x'.repeat(256) }],
    ['tutorialCmd', { command: '' }],
  ];
  for (const [op, msg] of bad) {
    const c = ctx();
    assert.throws(() => area.requests[op]({ op, ...msg }, c), RangeError, `${op} ${JSON.stringify(msg).slice(0, 60)}`);
    assert.equal(c.sent.length, 0);
  }
});
