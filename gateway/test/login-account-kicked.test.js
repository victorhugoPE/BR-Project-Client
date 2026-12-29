'use strict';

// BrProject's login server answers a banned account with AccountKicked (0x02)
// instead of LoginFail.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { frame } = require('../src/l2io.js');

test('AccountKicked (0x02) is a definitive rejection reported as account blocked', async () => {
  const full = path.join(__dirname, '..', 'src', 'loginclient.js');
  const requireLocal = createRequire(full);
  const socket = Object.assign(new EventEmitter(), {
    write() {}, destroy() {}, end() {}, setNoDelay() {}, setTimeout() {},
  });
  const overrides = {
    net: { connect: () => socket },
    './crypt.js': { LoginCrypt: class { decrypt() { return true; } } },
    './governor.js': { gatedConnect: (work) => work() },
  };
  const context = {
    module: { exports: {} }, Buffer, setTimeout, clearTimeout,
    require: (name) => (Object.hasOwn(overrides, name) ? overrides[name] : requireLocal(name)),
  };
  vm.runInNewContext(fs.readFileSync(full, 'utf8'), context, { filename: full });
  const pending = context.module.exports.login('h', 1, 'hero', 'pass', 1);
  socket.emit('data', frame(Buffer.from([0x02, 0x20, 0, 0, 0])));
  await assert.rejects(pending, (error) => {
    assert.equal(error.loginFailCode, 4);
    assert.match(error.message, /AccountKicked reason=32/);
    return true;
  });
});
