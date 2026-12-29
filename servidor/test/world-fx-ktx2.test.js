import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { createAssetServer } from '../src/world/server.js';

const IMMUTABLE = 'public, max-age=31536000, immutable';
const MANIFEST = JSON.stringify({ format: 'elbera-ktx2-fx-manifest', schema: 1, entries: {} });
let root; let server; let baseUrl;

function get(path, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get(`${baseUrl}${path}`, { headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'brpc-fx-'));
  const fx = join(root, 'assets', 'rebuild', 'full', 'ktx2-fx-v1');
  await mkdir(join(fx, 'fx', 'Pkg'), { recursive: true });
  await mkdir(join(root, 'editor', 'world'), { recursive: true });
  await writeFile(join(fx, 'fx', 'Pkg', 'tex.ktx2'), Buffer.from('KTX2-fixture'));
  await writeFile(join(fx, 'fx', 'Pkg', 'note.txt'), 'not a texture');
  await writeFile(join(fx, 'manifest.json'), MANIFEST);
  await writeFile(join(root, 'secret.ktx2'), 'outside');
  await writeFile(join(root, 'assets', 'secret.ktx2'), 'sibling');
  server = createAssetServer({ projectRoot: root, port: 0, host: '127.0.0.1', roots: { web: join(root, 'editor', 'world'), gamedata: join(root, 'assets', 'gamedata'), audio: join(root, 'assets', 'audio') }, assetVersionsTtlMs: 0 });
  await new Promise((resolve) => server.listen(resolve));
  baseUrl = `http://127.0.0.1:${server.server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

test('serves .ktx2 immutable only when requested with ?v=', async () => {
  const versioned = await get('/fx-ktx2/fx/Pkg/tex.ktx2?v=0123456789abcdef');
  assert.equal(versioned.status, 200);
  assert.equal(versioned.headers['cache-control'], IMMUTABLE);
  assert.equal(versioned.body.toString(), 'KTX2-fixture');
  const plain = await get('/fx-ktx2/fx/Pkg/tex.ktx2');
  assert.equal(plain.status, 200);
  assert.notEqual(plain.headers['cache-control'], IMMUTABLE);
});

test('rejects traversal and non-texture files', async () => {
  for (const path of ['/fx-ktx2/../secret.ktx2', '/fx-ktx2/%2e%2e/secret.ktx2', '/fx-ktx2/fx/../../../secret.ktx2',
    '/fx-ktx2/..%2fsecret.ktx2', '/fx-ktx2/fx/Pkg/note.txt', '/fx-ktx2/fx/Pkg/missing.ktx2', '/fx-ktx2/']) {
    const res = await get(path);
    assert.ok([400, 403, 404].includes(res.status), `${path} -> ${res.status}`);
    assert.doesNotMatch(res.body.toString(), /outside|sibling|not a texture/, path);
  }
});

test('manifest revalidates by ETag (304) and is immutable as ?v=', async () => {
  const first = await get('/fx-ktx2/manifest.json');
  assert.equal(first.status, 200);
  assert.equal(first.headers['cache-control'], 'no-cache');
  assert.ok(first.headers.etag);
  assert.equal(JSON.parse(first.body).format, 'elbera-ktx2-fx-manifest');
  const again = await get('/fx-ktx2/manifest.json', { 'If-None-Match': first.headers.etag });
  assert.equal(again.status, 304);
  const versioned = await get('/fx-ktx2/manifest.json?v=0123456789abcdef');
  assert.equal(versioned.headers['cache-control'], IMMUTABLE);
});

test('/asset-versions.json lists the fx manifest hash', async () => {
  const map = JSON.parse((await get('/asset-versions.json')).body);
  assert.match(map['/fx-ktx2/manifest.json'], /^[a-f0-9]{16}$/);
});

test('BRPC_FX_KTX2_ROOT outside PROJECT_ROOT/assets is rejected, inside is accepted', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'brpc-fx-outside-'));
  try {
    assert.throws(() => createAssetServer({ projectRoot: root, fxKtx2Root: outside }), /BRPC_FX_KTX2_ROOT must resolve inside/);
    assert.throws(() => createAssetServer({ projectRoot: root, fxKtx2Root: join(root, 'assets', 'missing') }), /BRPC_FX_KTX2_ROOT/);
    assert.throws(() => createAssetServer({ projectRoot: root, fxKtx2Root: root }), /BRPC_FX_KTX2_ROOT/);
    const ok = createAssetServer({ projectRoot: root, fxKtx2Root: join(root, 'assets', 'rebuild', 'full', 'ktx2-fx-v1') });
    assert.ok(ok.roots.fxKtx2.endsWith('ktx2-fx-v1'));
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});
