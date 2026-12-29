import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createAssetServer } from '../src/world/server.js';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'brpc-raw-server-'));
  const assetsRoot = join(root, 'assets');
  const web = join(root, 'editor', 'world');
  const raw = join(assetsRoot, 'raw');
  const globalChunks = join(raw, 'chunks');
  const dion = join(assetsRoot, 'dion-raw');
  const dionChunks = join(dion, 'chunks');
  await Promise.all([mkdir(web, { recursive: true }), mkdir(globalChunks, { recursive: true }), mkdir(dionChunks, { recursive: true })]);
  await writeFile(join(web, 'index.html'), '<title>raw</title>');
  const globalBytes = Buffer.from([1, 2, 3, 4]);
  const dionBytes = Buffer.from([5, 6, 7]);
  const globalFile = `sha256-${digest(globalBytes)}.chunk`;
  const dionFile = `sha256-${digest(dionBytes)}.chunk`;
  await writeFile(join(globalChunks, globalFile), globalBytes);
  await writeFile(join(dionChunks, dionFile), dionBytes);
  const makeManifest = (file, bytes, source, path) => ({
    schema: 1,
    format: 'elbera-ktx2-runtime-alias-chunks-raw',
    codec: 'identity',
    grouping: 'scene',
    chunk_count: 1,
    raw_bytes_total: bytes.length,
    selected_asset_count: 1,
    selected_asset_bytes: bytes.length,
    chunks: [{ index: 0, file, bytes: bytes.length, sha256: digest(bytes), raw_bytes: bytes.length, raw_sha256: digest(bytes) }],
    assets: [{ path, bytes: bytes.length, sha256: digest(bytes), texture_profile: 'etc1s', segments: [{ chunk_index: 0, offset: 0, length: bytes.length }] }],
    runtime_assets: [{ source, ktx2: `/ktx2/${path}`, ktx2_bytes: bytes.length, ktx2_sha256: digest(bytes), texture_profile: 'etc1s', chunk_segments: [{ chunk_index: 0, offset: 0, length: bytes.length }] }],
  });
  await writeFile(join(raw, 'manifest.json'), JSON.stringify(makeManifest(globalFile, globalBytes, '/scenes/1_1/a.png', 'a.ktx2')));
  await writeFile(join(dion, 'manifest.json'), JSON.stringify(makeManifest(dionFile, dionBytes, '/scenes/2_2/b.png', 'b.ktx2')));
  return { root, raw, dion, globalFile, dionFile, globalBytes, dionBytes };
}

test('defaults to v9-2m package and preserves explicit raw chunk root overrides', async () => {
  const f = await fixture();
  const v3 = join(f.root, 'assets', 'rebuild', 'full', 'ktx2-runtime-chunks-scene-v9-2m');
  await mkdir(join(v3, 'chunks'), { recursive: true });
  const bytes = Buffer.from([9, 8, 7, 6]);
  const file = `sha256-${digest(bytes)}.chunk`;
  const source = '/scenes/20_22/bsp/brick.png';
  await writeFile(join(v3, 'chunks', file), bytes);
  await writeFile(join(v3, 'manifest.json'), JSON.stringify({
    schema: 1,
    format: 'elbera-ktx2-runtime-alias-chunks-raw',
    codec: 'identity',
    source_alias_manifest: 'fixture+bsp-gltf-pixel-identity-v3',
    chunk_count: 1,
    raw_bytes_total: bytes.length,
    selected_asset_count: 1,
    selected_asset_bytes: bytes.length,
    runtime_asset_count: 1,
    unresolved: [],
    ambiguous: [],
    unresolved_count: 0,
    ambiguous_count: 0,
    chunks: [{ index: 0, file, bytes: bytes.length, sha256: digest(bytes), raw_bytes: bytes.length, raw_sha256: digest(bytes) }],
    assets: [{ path: 'bsp/brick.ktx2', bytes: bytes.length, sha256: digest(bytes), texture_profile: 'etc1s', segments: [{ chunk_index: 0, offset: 0, length: bytes.length }] }],
    runtime_assets: [{ source, ktx2: '/ktx2/bsp/brick.ktx2', ktx2_bytes: bytes.length, ktx2_sha256: digest(bytes), texture_profile: 'etc1s', chunk_segments: [{ chunk_index: 0, offset: 0, length: bytes.length }] }],
    texture_profiles: { etc1s: { count: 1, bytes: bytes.length } },
  }));

  const defaultApp = createAssetServer({ host: '127.0.0.1', port: 0, projectRoot: f.root });
  await new Promise(resolve => defaultApp.listen(resolve));
  try {
    const base = `http://127.0.0.1:${defaultApp.server.address().port}`;
    const manifest = await (await fetch(`${base}/ktx2-chunks/manifest.json`)).json();
    assert.equal(manifest.source_alias_manifest, 'fixture+bsp-gltf-pixel-identity-v3');
    assert.equal(manifest.runtime_assets[0].source, source);
    assert.deepEqual([...new Uint8Array(await (await fetch(`${base}/ktx2-chunks/chunks/${file}`)).arrayBuffer())], [...bytes]);
  } finally {
    await new Promise(resolve => defaultApp.close(resolve));
  }

  const explicitApp = createAssetServer({
    host: '127.0.0.1', port: 0, projectRoot: f.root,
    ktx2ChunksRoot: f.raw,
  });
  await new Promise(resolve => explicitApp.listen(resolve));
  try {
    const manifest = await (await fetch(`http://127.0.0.1:${explicitApp.server.address().port}/ktx2-chunks/manifest.json`)).json();
    assert.equal(manifest.runtime_assets[0].source, '/scenes/1_1/a.png');
  } finally {
    await new Promise(resolve => explicitApp.close(resolve));
    await rm(f.root, { recursive: true, force: true });
  }
});

test('serves a raw chunk package manifest without Dion composition and streams raw bytes', async () => {
  const f = await fixture();
  const app = createAssetServer({ host: '127.0.0.1', port: 0, projectRoot: f.root, roots: { web: join(f.root, 'editor', 'world') }, ktx2ChunksRoot: f.raw });
  await new Promise(resolve => app.listen(resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const manifestResponse = await fetch(`${base}/ktx2-chunks/manifest.json`);
    assert.equal(manifestResponse.status, 200);
    const manifest = await manifestResponse.json();
    assert.equal(manifest.format, 'elbera-ktx2-runtime-alias-chunks-raw');
    assert.equal(manifest.runtime_assets.length, 1);
    const chunkResponse = await fetch(`${base}/ktx2-chunks/chunks/${f.globalFile}`);
    assert.equal(chunkResponse.status, 200);
    assert.deepEqual([...new Uint8Array(await chunkResponse.arrayBuffer())], [...f.globalBytes]);
    assert.equal((await fetch(`${base}/ktx2-chunks/chunks/${f.dionFile}`)).status, 404);
  } finally {
    await new Promise(resolve => app.close(resolve));
    await rm(f.root, { recursive: true, force: true });
  }
});


test('serves full raw chunks with stable cache headers and byte ranges', async () => {
  const f = await fixture();
  const app = createAssetServer({ host: '127.0.0.1', port: 0, projectRoot: f.root, roots: { web: join(f.root, 'editor', 'world') }, ktx2ChunksRoot: f.raw });
  await new Promise(resolve => app.listen(resolve));
  const base = `http://127.0.0.1:${app.server.address().port}/ktx2-chunks/chunks/${f.globalFile}`;
  try {
    const full = await fetch(base);
    assert.equal(full.headers.get('content-type'), 'application/octet-stream');
    assert.equal(full.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.deepEqual([...new Uint8Array(await full.arrayBuffer())], [...f.globalBytes]);
    const range = await fetch(base, { headers: { range: 'bytes=1-2' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), 'bytes 1-2/4');
    assert.deepEqual([...new Uint8Array(await range.arrayBuffer())], [2, 3]);
  } finally {
    await new Promise(resolve => app.close(resolve));
    await rm(f.root, { recursive: true, force: true });
  }
});

test('serves only the consolidated raw root and does not compose a separate Dion root', async () => {
  const f = await fixture();
  const app = createAssetServer({
    host: '127.0.0.1', port: 0, projectRoot: f.root,
    roots: { web: join(f.root, 'editor', 'world'), ktx2DionChunks: f.dion },
    ktx2ChunksRoot: f.raw,
  });
  await new Promise(resolve => app.listen(resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const manifest = await (await fetch(`${base}/ktx2-chunks/manifest.json`)).json();
    assert.equal(manifest.format, 'elbera-ktx2-runtime-alias-chunks-raw');
    assert.equal(manifest.runtime_assets.length, 1);
    assert.equal((await fetch(`${base}/ktx2-chunks/chunks/${f.globalFile}`)).status, 200);
    assert.equal((await fetch(`${base}/ktx2-chunks/chunks/${f.dionFile}`)).status, 404);
  } finally {
    await new Promise(resolve => app.close(resolve));
    await rm(f.root, { recursive: true, force: true });
  }
});
