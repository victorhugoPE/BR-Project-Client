'use strict';
// Character creation hardening (server CharacterCreate rules): name template,
// fail-code mapping, 7-char cap and the silent-drop timeout.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { GameSession } = require('../src/gameclient.js');
const { Bridge, validateCreateChar, CREATE_FAIL_REASONS } = require('../src/bridge.js');

const good = (over = {}) => ({ name: 'Hero', sex: 0, classId: 0, hairStyle: 0, hairColor: 0, face: 0, ...over });

test('name: 2..16 ASCII alphanumerics only', () => {
  assert.equal(validateCreateChar(good({ name: 'A' })), 'invalid_name');
  assert.equal(validateCreateChar(good({ name: 'Ab' })), null);
  assert.equal(validateCreateChar(good({ name: 'a1b2c3' })), null);
  assert.equal(validateCreateChar(good({ name: 'A'.repeat(16) })), null);
  assert.equal(validateCreateChar(good({ name: 'A'.repeat(17) })), 'invalid_name');
  assert.equal(validateCreateChar(good({ name: 'José' })), 'invalid_name');
  assert.equal(validateCreateChar(good({ name: 'Bad Name' })), 'invalid_name');
  assert.equal(validateCreateChar(good({ name: 42 })), 'invalid_name');
});

test('appearance and class validation', () => {
  assert.equal(validateCreateChar(good({ sex: 2 })), 'invalid_sex');
  assert.equal(validateCreateChar(good({ classId: 1 })), 'invalid_classId'); // 1st profession
  for (const c of [0, 10, 18, 25, 31, 38, 44, 49, 53]) assert.equal(validateCreateChar(good({ classId: c })), null);
  assert.equal(validateCreateChar(good({ sex: 0, hairStyle: 5 })), 'invalid_hairStyle');
  assert.equal(validateCreateChar(good({ sex: 1, hairStyle: 6 })), null);
  assert.equal(validateCreateChar(good({ sex: 1, hairStyle: 7 })), 'invalid_hairStyle');
  assert.equal(validateCreateChar(good({ hairColor: 4 })), 'invalid_hairColor');
  assert.equal(validateCreateChar(good({ face: 3 })), 'invalid_face');
});

test('fail-code mapping is exactly the server set', () => {
  assert.deepEqual(CREATE_FAIL_REASONS, {
    0: 'creation_failed', 1: 'too_many_characters', 2: 'name_already_exists', 3: '16_eng_chars',
  });
});

function fixture(config = {}) {
  const ws = new EventEmitter(), messages = [];
  ws.readyState = 1; ws.send = (raw) => messages.push(JSON.parse(raw)); ws.close = () => {};
  const bridge = new Bridge(ws, config, () => {});
  const game = new GameSession();
  game.state = 'AUTHED';
  const sent = [];
  game.createCharacter = (o) => sent.push(o);
  game.close = () => {};
  bridge.game = game;
  bridge._wireGame(game, {}, true);
  const create = (over) => bridge._onMessage(JSON.stringify({ op: 'createChar', ...good(), ...over }));
  const last = () => messages.filter((m) => m.op.startsWith('charCreate')).pop();
  return { bridge, game, messages, sent, create, last };
}

test('fail packets map to reason strings; unknown codes fall back with code kept', async () => {
  const f = fixture();
  for (const [code, reason] of [[0, 'creation_failed'], [1, 'too_many_characters'], [2, 'name_already_exists'], [3, '16_eng_chars'], [9, 'creation_failed']]) {
    await f.create();
    f.game.emit('charCreateFail', code);
    assert.deepEqual(f.last(), { op: 'charCreateFail', reason, code });
    assert.equal(f.bridge.pendingCreate, null);
  }
  f.bridge._shutdown();
});

test('7 characters already listed: rejected without sending to the server', async () => {
  const f = fixture();
  f.bridge.chars = Array.from({ length: 7 }, (_, i) => ({ slot: i }));
  await f.create();
  assert.deepEqual(f.last(), { op: 'charCreateFail', reason: 'too_many_characters' });
  assert.equal(f.sent.length, 0);
  assert.equal(f.bridge.pendingCreate, null);
  f.bridge.chars.pop(); // 6 listed: allowed
  await f.create();
  assert.equal(f.sent.length, 1);
  f.bridge._shutdown();
});

test('second create while one is pending is rejected', async () => {
  const f = fixture();
  await f.create();
  await f.create({ name: 'Other' });
  assert.deepEqual(f.last(), { op: 'charCreateFail', reason: 'create_in_progress' });
  assert.equal(f.sent.length, 1);
  f.bridge._shutdown();
});

test('timeout: silent drop reports charCreateFail timeout and frees the slot', async () => {
  const f = fixture({ createTimeoutMs: 30 });
  await f.create();
  assert.equal(f.bridge.pendingCreate, 'Hero');
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(f.last(), { op: 'charCreateFail', reason: 'timeout' });
  assert.equal(f.bridge.pendingCreate, null);
  await f.create(); // can retry
  assert.equal(f.sent.length, 2);
  f.bridge._shutdown();
});

test('timer is cleared on Ok, Fail and disconnect (no late timeout)', async () => {
  const f = fixture({ createTimeoutMs: 30 });
  await f.create(); f.game.emit('charCreateOk');
  await f.create(); f.game.emit('charCreateFail', 2);
  await f.create(); f.bridge._shutdown();
  assert.equal(f.bridge.pendingCreateTimer, null);
  const before = f.messages.length;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(f.messages.length, before);
  assert.equal(f.messages.some((m) => m.reason === 'timeout'), false);
});
