import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createAssetServer } from '../src/world/server.js';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function start() {
  const root = await mkdtemp(join(tmpdir(), 'brpc-pkg-'));
  const pkg = join(root, 'assets', 'rebuild', 'full', 'ktx2-runtime-chunks-scene-v10-astc');
  await mkdir(join(pkg, 'chunks'), { recursive: true });
  await mkdir(join(root, 'assets', 'world'), { recursive: true });
  await mkdir(join(root, 'editor', 'world'), { recursive: true });
  await writeFile(join(root, 'editor', 'world', 'index.html'), '<title>x</title>');
  const bytes = Buffer.from([9, 8, 7, 6, 5]);
  const file = `sha256-${digest(bytes)}.chunk`;
  await writeFile(join(pkg, 'chunks', file), bytes);
  await writeFile(join(pkg, 'key.json'), JSON.stringify({ kid: 'abcd', alg: 'AES-256-GCM', k: 'c2VjcmV0' }));
  await writeFile(join(pkg, 'manifest.json'), JSON.stringify({
    schema: 1, format: 'elbera-ktx2-runtime-alias-chunks-raw', codec: 'identity', profile: 'astc', package_id: 'v10-astc-x',
    chunks: [{ index: 0, file, bytes: bytes.length, sha256: digest(bytes) }], runtime_assets: [],
  }));
  await writeFile(join(root, 'assets', 'world', 'scene-index.astc.json'), '{"tiles":{}}');
  const app = createAssetServer({ host: '127.0.0.1', port: 0, projectRoot: root,
    roots: { world: join(root, 'assets', 'world'), web: join(root, 'editor', 'world') } });
  await new Promise(resolve => app.listen(resolve));
  return { app, base: `http://127.0.0.1:${app.server.address().port}`, file, bytes };
}

test('serves v10 package manifest, chunk, key and scene index per profile', async () => {
  const f = await start();
  try {
    const manifest = await (await fetch(`${f.base}/ktx2-pkg/astc/manifest.json`)).json();
    assert.equal(manifest.package_id, 'v10-astc-x');
    const chunk = await fetch(`${f.base}/ktx2-pkg/astc/chunks/${f.file}`);
    assert.deepEqual([...new Uint8Array(await chunk.arrayBuffer())], [...f.bytes]);
    const key = await fetch(`${f.base}/ktx2-pkg/astc/key`, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
    assert.equal(key.status, 200);
    assert.match(key.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await key.json(), { kid: 'abcd', k: 'c2VjcmV0' });
    assert.equal((await fetch(`${f.base}/ktx2-pkg/astc/key`)).status, 200);   // no header (curl, Node): allowed
    assert.deepEqual(await (await fetch(`${f.base}/scene-index.astc.json`)).json(), { tiles: {} });
  } finally { await new Promise(resolve => f.app.server.close(resolve)); }
});

test('key refuses cross-site requests and bad profiles / names are 404', async () => {
  const f = await start();
  try {
    for (const site of ['cross-site', 'same-site', 'none']) {
      assert.equal((await fetch(`${f.base}/ktx2-pkg/astc/key`, { headers: { 'Sec-Fetch-Site': site } })).status, 403);
    }
    assert.equal((await fetch(`${f.base}/ktx2-pkg/etc1s/manifest.json`)).status, 404);
    assert.equal((await fetch(`${f.base}/ktx2-pkg/..%2f/key`)).status, 404);
    assert.equal((await fetch(`${f.base}/ktx2-pkg/bc7/manifest.json`)).status, 404);   // profile without package
    assert.equal((await fetch(`${f.base}/ktx2-pkg/astc/chunks/manifest.json`)).status, 404);
    assert.equal((await fetch(`${f.base}/ktx2-pkg/astc/chunks/../key.json`)).status, 404);
    assert.equal((await fetch(`${f.base}/ktx2-pkg/astc/chunks/sha256-${'0'.repeat(64)}.chunk`)).status, 404);
    assert.equal((await fetch(`${f.base}/ktx2-pkg/astc/key.json`)).status, 404);
    assert.equal((await fetch(`${f.base}/scene-index.zzz.json`)).status, 404);
    assert.equal((await fetch(`${f.base}/ktx2-native/astc/${'a'.repeat(64)}.ktx2`)).status === 200, false);
  } finally { await new Promise(resolve => f.app.server.close(resolve)); }
});

test('map package: own dir, immutable chunks, same key rules, no scene index', async () => {
  const root = await mkdtemp(join(tmpdir(), 'brpc-map-'));
  const pkg = join(root, 'pkg');
  await mkdir(join(pkg, 'chunks'), { recursive: true });
  await mkdir(join(root, 'assets', 'world'), { recursive: true });
  await writeFile(join(root, 'assets', 'world', 'scene-index.map.json'), '{}');
  const file = `sha256-${digest('m')}.chunk`;
  await writeFile(join(pkg, 'chunks', file), 'm');
  await writeFile(join(pkg, 'key.json'), JSON.stringify({ kid: 'abcd', k: 'c2VjcmV0' }));
  await writeFile(join(pkg, 'manifest.json'), JSON.stringify({ format: 'elbera-worldmap-chunks', package_id: 'v10-map-x', chunks: [] }));
  const app = createAssetServer({ host: '127.0.0.1', port: 0, projectRoot: root, mapPkgRoot: pkg,
    roots: { world: join(root, 'assets', 'world'), web: root } });
  await new Promise(resolve => app.listen(resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    assert.equal((await (await fetch(`${base}/ktx2-pkg/map/manifest.json`)).json()).package_id, 'v10-map-x');
    const chunk = await fetch(`${base}/ktx2-pkg/map/chunks/${file}`);
    assert.equal(await chunk.text(), 'm');
    assert.match(chunk.headers.get('cache-control'), /immutable/);
    const key = await fetch(`${base}/ktx2-pkg/map/key`, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
    assert.match(key.headers.get('cache-control'), /no-store/);
    assert.equal((await fetch(`${base}/ktx2-pkg/map/key`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await fetch(`${base}/ktx2-pkg/map/chunks/key.json`)).status, 404);
    assert.equal((await fetch(`${base}/ktx2-pkg/map/chunks/sha256-abc.chunk`)).status, 404);
    assert.equal((await fetch(`${base}/scene-index.map.json`)).status, 404);
  } finally { await new Promise(resolve => app.server.close(resolve)); }
});
