import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { createHash } from 'node:crypto';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { test, beforeEach, afterEach } from 'node:test';
import { createAssetServer } from '../src/world/server.js';
import { computeClientRelease, pinIndexHtml } from '../src/world/release.js';

let fixture;
let server;
let baseUrl;
const originalChunkRootEnv = process.env.BRPC_KTX2_CHUNKS_ROOT;
const alternateRootEnv = 'BRPC_KTX2_CHUNKS_ROOT';

async function getRawResponse(url, encoding, extraHeaders = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const headers = { ...(encoding === null ? {} : { 'accept-encoding': encoding }), ...extraHeaders };
    const request = httpRequest(url, { headers, method, agent: false }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks),
      }));
    });
    request.once('error', reject);
    request.end();
  });
}

async function waitForEncoding(url, acceptEncoding, expected, extraHeaders = {}) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const response = await getRawResponse(url, acceptEncoding, extraHeaders);
    if (response.headers['content-encoding'] === expected || Date.now() > deadline) return response;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function makeFixture() {
  const root = await mkdtemp(join(tmpdir(), 'brpc-assets-'));
  const dirs = {
    web: join(root, 'editor', 'world'),
    world: join(root, 'assets', 'world'),
    worldHd: join(root, 'assets', 'world-hd'),
    characters: join(root, 'editor', 'characters'),
    charcreate: join(root, 'editor', 'charcreate'),
    library: join(root, 'assets', 'library'),
    libraryKtx2: join(root, 'assets', 'library-ktx2'),
    ktx2: join(root, 'assets', 'rebuild', 'full', 'ktx2-uastc-zstd'),
    ktx2Chunks: join(root, 'assets', 'rebuild', 'full', 'ktx2-runtime-chunks-scene-16m-v3'),
    gamedata: join(root, 'assets', 'gamedata'),
    gamedataIcons: join(root, 'source-cache', 'icons'),
    audio: join(root, 'assets', 'audio'),
    minimap: join(root, 'assets', 'world', 'minimap'),
    utx: join(root, 'assets', 'interlude', 'textures'),
    npcXml: join(root, 'server', 'data', 'npcs'),
    // Without this the server reads the project's real FX manifest, and the slow startup warm-up races the tests.
    fxKtx2: join(root, 'assets', 'rebuild', 'full', 'ktx2-fx-v1'),
  };
  await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true })));
  await rm(join(dirs.gamedata, 'icons'), { recursive: true, force: true });
  await symlink(dirs.gamedataIcons, join(dirs.gamedata, 'icons'), 'dir');
  await mkdir(join(dirs.world, '20_22'), { recursive: true });
  await mkdir(join(dirs.worldHd, '20_22'), { recursive: true });
  await mkdir(join(dirs.library, 'TestPackage'), { recursive: true });
  await mkdir(join(dirs.gamedataIcons), { recursive: true });
  await writeFile(join(dirs.web, 'index.html'), '<!doctype html><title>cliente</title>');
  await writeFile(join(dirs.world, '20_22', 'scene.json'), JSON.stringify({ tile: '20_22' }));
  await writeFile(join(dirs.world, '20_22', 'terrain.bin'), 'terrain-data');
  await writeFile(join(dirs.world, '20_22', 'geodata.bin.zst'), Buffer.from([0x28, 0xb5, 0x2f, 0xfd]));
  await writeFile(join(dirs.world, '20_22', 'geodata.bin'), Buffer.from([0x31, 0x47, 0x32, 0x4c]));
  await writeFile(join(dirs.world, '20_22', 'geodata.json'), '{"tile":"20_22"}');
  await writeFile(join(dirs.worldHd, '20_22', 'hd.png'), 'hd-data');
  await writeFile(join(dirs.characters, 'manifest.json'), '{"models":[]}');
  await writeFile(join(dirs.charcreate, 'index.html'), '<!doctype html><title>Create</title>');
  await writeFile(join(dirs.library, 'TestPackage', 'FACE.PNG'), 'face-data');
  await writeFile(join(dirs.library, 'TestPackage', 'texture.ktx2'), Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]));
  await writeFile(join(dirs.gamedataIcons, 'skill0001.png'), 'skill-icon-data');
  await writeFile(join(dirs.gamedata, 'npcname.json'), JSON.stringify([{ id: 1, name: 'Test NPC' }]));
  await writeFile(join(dirs.gamedata, 'npcgrp.json'), JSON.stringify([{ npc_id: 1, mesh_name: 'Pkg.test_m00' }]));
  await writeFile(join(dirs.audio, 'music.ogg'), 'audio-data');
  await mkdir(join(dirs.web, 'audio', 'music'), { recursive: true });
  await writeFile(join(dirs.web, 'audio', 'music', 'login.ogg'), 'login-fallback-data');
  await writeFile(join(dirs.web, 'audio', 'music.ogg'), 'fallback-shadowed-data');
  await writeFile(join(dirs.minimap, 'map.png'), 'map-data');
  await writeFile(join(dirs.npcXml, 'test.xml'), '<npc id="1"><set name="height" val="42"/><set name="type" val="Monster"/></npc>');
  const manifestPath = join(root, 'asset-manifest-ktx2.json');
  await writeFile(manifestPath, JSON.stringify({ schema: 1, assets: [] }));
  await mkdir(join(dirs.ktx2Chunks, 'chunks'), { recursive: true });
  const rawChunk = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
  const rawChunkFile = `sha256-${createHash('sha256').update(rawChunk).digest('hex')}.chunk`;
  const rawDigest = createHash('sha256').update(rawChunk).digest('hex');
  await writeFile(join(dirs.ktx2Chunks, 'manifest.json'), JSON.stringify({
    schema: 1, format: 'elbera-ktx2-runtime-alias-chunks-raw', codec: 'identity',
    grouping: 'scene', chunk_count: 1, raw_bytes_total: rawChunk.length,
    selected_asset_count: 1, selected_asset_bytes: rawChunk.length,
    runtime_asset_count: 1, source_alias_manifest: 'fixture',
    unresolved: [], ambiguous: [], unresolved_count: 0, ambiguous_count: 0,
    texture_profiles: { etc1s: { count: 1, bytes: rawChunk.length } },
    chunks: [{ index: 0, file: rawChunkFile, bytes: rawChunk.length, sha256: rawDigest,
      raw_bytes: rawChunk.length, raw_sha256: rawDigest }],
    assets: [{ path: 'raw.ktx2', bytes: rawChunk.length, sha256: rawDigest,
      texture_profile: 'etc1s', segments: [{ chunk_index: 0, offset: 0, length: rawChunk.length }] }],
    runtime_assets: [{ source: '/scenes/20_22/raw.png', ktx2: '/ktx2/raw.ktx2',
      ktx2_bytes: rawChunk.length, ktx2_sha256: rawDigest, texture_profile: 'etc1s',
      chunk_segments: [{ chunk_index: 0, offset: 0, length: rawChunk.length }] }],
  }));
  await writeFile(join(dirs.ktx2Chunks, 'chunks', rawChunkFile), rawChunk);
  return { root, dirs, manifestPath };
}

beforeEach(async () => {
  if (originalChunkRootEnv === undefined) delete process.env.BRPC_KTX2_CHUNKS_ROOT;
  else process.env.BRPC_KTX2_CHUNKS_ROOT = originalChunkRootEnv;
  fixture = await makeFixture();
  server = createAssetServer({
    host: '127.0.0.1',
    port: 0,
    roots: fixture.dirs,
    ktx2Manifest: fixture.manifestPath,
    corsOrigin: '*',
    utxConcurrency: 1,
    assetVersionsTtlMs: 0,
  });
  await new Promise((resolve) => server.listen(resolve));
  baseUrl = `http://127.0.0.1:${server.server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await rm(fixture.root, { recursive: true, force: true });
});

test('lists scenes and serves the application from the dedicated asset server', async () => {
  const scenes = await fetch(`${baseUrl}/scenes`);
  assert.equal(scenes.status, 200);
  assert.deepEqual(await scenes.json(), ['20_22']);

  const index = await fetch(`${baseUrl}/`);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /cliente/);
});

test('serves the optional KTX2 alias manifest when configured', async () => {
  const response = await fetch(`${baseUrl}/asset-manifest-ktx2.json`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.deepEqual(await response.json(), { schema: 1, assets: [] });
});

test('serves configured raw KTX2 runtime chunks with MIME, cache and byte ranges', async () => {
  const manifest = await fetch(`${baseUrl}/ktx2-chunks/manifest.json`);
  assert.equal(manifest.status, 200);
  const body = await manifest.json();
  assert.equal(body.format, 'elbera-ktx2-runtime-alias-chunks-raw');
  assert.equal(body.codec, 'identity');

  const chunkUrl = `${baseUrl}/ktx2-chunks/chunks/${body.chunks[0].file}`;
  const chunk = await fetch(chunkUrl);
  assert.equal(chunk.status, 200);
  assert.equal(chunk.headers.get('content-type'), 'application/octet-stream');
  assert.equal(chunk.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const etag = chunk.headers.get('etag');
  assert.ok(etag);
  assert.deepEqual([...new Uint8Array(await chunk.arrayBuffer())], [0x28, 0xb5, 0x2f, 0xfd]);

  const range = await fetch(chunkUrl, { headers: { range: 'bytes=1-2' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), 'bytes 1-2/4');
  assert.deepEqual([...new Uint8Array(await range.arrayBuffer())], [0xb5, 0x2f]);
  const conditional = await fetch(chunkUrl, { headers: { 'if-none-match': etag } });
  assert.equal(conditional.status, 304);
});

test('rejects manifests and roots using the retired external Zstd format', async () => {
  await writeFile(join(fixture.dirs.ktx2Chunks, 'manifest.json'), JSON.stringify({
    schema: 1, format: 'elbera-ktx2-runtime-alias-chunks-zstd', chunks: [], assets: [], runtime_assets: [],
  }));
  const response = await fetch(`${baseUrl}/ktx2-chunks/manifest.json`);
  assert.equal(response.status, 404);
});


test('rejects traversal in KTX2 runtime chunk route', async () => {
  const response = await fetch(`${baseUrl}/ktx2-chunks/%2e%2e/manifest.json`);
  assert.equal(response.status, 404);
});

test('falls back to editor/world/audio when login music is absent from assets/audio', async () => {
  const response = await fetch(`${baseUrl}/audio/music/login.ogg`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'login-fallback-data');
});

test('uses assets/audio before the editor/world/audio fallback', async () => {
  const response = await fetch(`${baseUrl}/audio/music.ogg`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'audio-data');
});

test('audio fallback rejects symlink escapes outside editor/world/audio', async () => {
  const outside = join(fixture.root, 'outside.ogg');
  await writeFile(outside, 'outside-audio');
  await symlink(outside, join(fixture.dirs.web, 'audio', 'music', 'escape.ogg'));
  const response = await fetch(`${baseUrl}/audio/music/escape.ogg`);
  assert.equal(response.status, 404);
});

test('rejects retired external Zstd chunk URLs', async () => {
  const response = await fetch(`${baseUrl}/ktx2-chunks/chunks/sha256-${'a'.repeat(64)}.chunk.zst`);
  assert.equal(response.status, 404);
});

test('serves per-tile Zstandard geodata as a binary immutable asset', async () => {
  const response = await fetch(`${baseUrl}/scenes/20_22/geodata.bin.zst`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/zstd');
  assert.match(response.headers.get('cache-control'), /immutable/);
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [0x28, 0xb5, 0x2f, 0xfd]);
});

test('revalidates un-hashed per-tile geodata instead of serving it immutable', async () => {
  for (const name of ['geodata.bin', 'geodata.json']) {
    const response = await fetch(`${baseUrl}/scenes/20_22/${name}`);
    assert.equal(response.status, 200, name);
    assert.equal(response.headers.get('cache-control'), 'no-cache', name);
    const etag = response.headers.get('etag');
    assert.ok(etag, name);
    assert.ok(response.headers.get('last-modified'), name);
    await response.arrayBuffer();
    const revalidated = await fetch(`${baseUrl}/scenes/20_22/${name}`, { headers: { 'if-none-match': etag } });
    assert.equal(revalidated.status, 304, name);
  }
});

test('un-versioned JSON manifests revalidate instead of living a day in the browser cache', async () => {
  // A rebuilt manifest (weapons, monsters, gamedata) keeps its name: a 1-day
  // max-age served the old roster for a whole day after a deploy.
  const response = await fetch(`${baseUrl}/characters/manifest.json`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  const etag = response.headers.get('etag');
  assert.ok(etag);
  await response.arrayBuffer();
  const revalidated = await fetch(`${baseUrl}/characters/manifest.json`, { headers: { 'if-none-match': etag } });
  assert.equal(revalidated.status, 304);
});

test('serves Python-compatible asset routes from configured roots', async () => {
  const cases = [
    ['/scenes/20_22/terrain.bin', 'terrain-data'],
    ['/characters/manifest.json', '{"models":[]}'],
    ['/create/index.html', '<!doctype html><title>Create</title>'],
    ['/faces/testpackage/face.png', 'face-data'],
    ['/audio/music.ogg', 'audio-data'],
    ['/minimap/map.png', 'map-data'],
    ['/library/TestPackage/FACE.PNG', 'face-data'],
    ['/gamedata/icons/skill0001.png', 'skill-icon-data'],
  ];
  for (const [path, expected] of cases) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 200, path);
    assert.equal(await response.text(), expected, path);
  }
});

test('serves KTX2 assets with the KTX2 MIME type', async () => {
  const response = await fetch(`${baseUrl}/library/TestPackage/texture.ktx2`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/ktx2');
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
});

test('/faces serves KTX2 faces from library-ktx2 after trying library', async () => {
  await mkdir(join(fixture.dirs.libraryKtx2, 'MFighter'), { recursive: true });
  await writeFile(join(fixture.dirs.libraryKtx2, 'MFighter', 'MFighter_m000_t00_f.ktx2'), 'ktx2-face');
  await mkdir(join(fixture.dirs.libraryKtx2, 'TestPackage'), { recursive: true });
  await writeFile(join(fixture.dirs.libraryKtx2, 'TestPackage', 'texture.ktx2'), 'shadowed-ktx2');
  await writeFile(join(fixture.dirs.libraryKtx2, 'TestPackage', 'FACE.PNG'), 'shadowed-png');
  await writeFile(join(fixture.dirs.libraryKtx2, 'TestPackage', 'only-here.png'), 'png-in-ktx2-root');

  const face = await fetch(`${baseUrl}/faces/mfighter/mfighter_m000_t00_f.ktx2`);
  assert.equal(face.status, 200);
  assert.equal(face.headers.get('content-type'), 'image/ktx2');
  assert.equal(face.headers.get('cache-control'), 'no-cache');
  assert.equal(await face.text(), 'ktx2-face');

  const libraryFirst = await fetch(`${baseUrl}/faces/TestPackage/texture.ktx2`);
  assert.equal(libraryFirst.status, 200);
  assert.deepEqual([...new Uint8Array(await libraryFirst.arrayBuffer())], [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);

  const png = await fetch(`${baseUrl}/faces/testpackage/face.png`);
  assert.equal(await png.text(), 'face-data');
  const pngOnlyInKtx2Root = await fetch(`${baseUrl}/faces/TestPackage/only-here.png`);
  assert.equal(pngOnlyInKtx2Root.status, 404);
  await pngOnlyInKtx2Root.arrayBuffer();

  const missing = await fetch(`${baseUrl}/faces/MFighter/absent.ktx2`);
  assert.equal(missing.status, 404);
  await missing.arrayBuffer();
  const traversal = await fetch(`${baseUrl}/faces/..%2F..%2Flibrary/TestPackage/texture.ktx2`);
  assert.equal(traversal.status, 404);
  await traversal.arrayBuffer();
});

test('NPC metadata JSON is serialized once, revalidates with ETag/304 and is served br/gzip', async () => {
  const names = Array.from({ length: 500 }, (_, i) => ({ id: i + 1, name: `Gatekeeper ${i % 7}` }));
  await writeFile(join(fixture.dirs.gamedata, 'npcname.json'), JSON.stringify(names));
  for (const path of ['/gamedata/npcname.json', '/gamedata/npcgrp.json']) {
    const url = `${baseUrl}${path}`;
    const first = await getRawResponse(url, null);
    assert.equal(first.status, 200, path);
    assert.equal(first.headers['cache-control'], 'no-cache', path);
    assert.match(first.headers.etag, /^"[a-f0-9]{64}"$/, path);
    assert.equal(first.headers['content-encoding'], undefined, path);
    const second = await getRawResponse(url, null);
    assert.equal(second.headers.etag, first.headers.etag, path);
    const notModified = await getRawResponse(url, null, { 'if-none-match': first.headers.etag });
    assert.equal(notModified.status, 304, path);
    assert.equal(notModified.body.length, 0, path);
    const head = await getRawResponse(url, null, {}, 'HEAD');
    assert.equal(head.status, 200, path);
    assert.equal(head.body.length, 0, path);
  }
  const url = `${baseUrl}/gamedata/npcname.json`;
  const identity = await getRawResponse(url, null);
  const br = await waitForEncoding(url, 'br, gzip', 'br');
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(br.headers['content-type'], 'application/json; charset=utf-8');
  assert.match(br.headers.vary, /Accept-Encoding/);
  assert.deepEqual(brotliDecompressSync(br.body), identity.body);
  assert.equal(JSON.parse(identity.body.toString())['500'], 'Gatekeeper 2');
  const gz = await getRawResponse(url, 'gzip');
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.deepEqual(gunzipSync(gz.body), identity.body);
  const revalidatedBr = await getRawResponse(url, 'br', { 'if-none-match': br.headers.etag });
  assert.equal(revalidatedBr.status, 304);
});

test('?v= makes /characters and /gamedata assets (including character KTX2) immutable', async () => {
  await writeFile(join(fixture.dirs.characters, 'face.ktx2'), 'char-ktx2');
  await writeFile(join(fixture.dirs.gamedata, 'skillgrp.json'), '{"skills":[]}');
  const immutable = 'public, max-age=31536000, immutable';
  for (const path of ['/characters/face.ktx2', '/characters/manifest.json', '/gamedata/skillgrp.json']) {
    const versioned = await getRawResponse(`${baseUrl}${path}?v=0123456789abcdef`, null);
    assert.equal(versioned.status, 200, path);
    assert.equal(versioned.headers['cache-control'], immutable, path);
    const versioned64 = await getRawResponse(`${baseUrl}${path}?v=${'a'.repeat(64)}`, null);
    assert.equal(versioned64.headers['cache-control'], immutable, path);
    const plain = await getRawResponse(`${baseUrl}${path}`, null);
    assert.notEqual(plain.headers['cache-control'], immutable, path);
    const bogus = await getRawResponse(`${baseUrl}${path}?v=../x`, null);
    assert.notEqual(bogus.headers['cache-control'], immutable, path);
  }
  const characterKtx2 = await getRawResponse(`${baseUrl}/characters/face.ktx2?v=0123456789abcdef`, null);
  assert.equal(characterKtx2.headers['content-type'], 'image/ktx2');
  const audio = await getRawResponse(`${baseUrl}/audio/music.ogg?v=0123456789abcdef`, null);
  assert.notEqual(audio.headers['cache-control'], immutable);
});

test('serves iOS/web audio formats with their MIME types, never compressed', async () => {
  const cases = [
    ['sfx.caf', 'audio/x-caf'], ['music.m4a', 'audio/mp4'], ['voice.opus', 'audio/ogg'],
    ['loop.webm', 'audio/webm'], ['click.wav', 'audio/wav'],
  ];
  for (const [file, mime] of cases) {
    await writeFile(join(fixture.dirs.audio, file), Buffer.alloc(8192, 0));
    const url = `${baseUrl}/audio/${file}`;
    await getRawResponse(url, 'br, gzip');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const response = await getRawResponse(url, 'br, gzip, deflate');
    assert.equal(response.status, 200, file);
    assert.equal(response.headers['content-type'], mime, file);
    assert.equal(response.headers['content-encoding'], undefined, file);
    assert.equal(response.body.length, 8192, file);
  }
});

test('serves .wasm as application/wasm and compresses it in background', async () => {
  const wasm = Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), Buffer.alloc(8192, 0)]);
  await writeFile(join(fixture.dirs.web, 'basis_transcoder.wasm'), wasm);
  const identity = await getRawResponse(`${baseUrl}/basis_transcoder.wasm`, null);
  assert.equal(identity.status, 200);
  assert.equal(identity.headers['content-type'], 'application/wasm');
  assert.equal(identity.headers['content-encoding'], undefined);
  assert.deepEqual(identity.body, wasm);
  const br = await waitForEncoding(`${baseUrl}/basis_transcoder.wasm`, 'br, gzip', 'br');
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(br.headers['content-type'], 'application/wasm');
  assert.deepEqual(brotliDecompressSync(br.body), wasm);
  const gz = await waitForEncoding(`${baseUrl}/basis_transcoder.wasm`, 'gzip', 'gzip');
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.deepEqual(gunzipSync(gz.body), wasm);
});

test('serves NPC metadata routes with Python-compatible shapes', async () => {
  const routes = [
    ['/gamedata/npcname.json', { '1': 'Test NPC' }],
    ['/gamedata/npcgrp.json', { '1': { mesh: 'test_m00', height: 42, type: 'Monster' } }],
  ];
  for (const [path, expected] of routes) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 200, path);
    assert.deepEqual(await response.json(), expected);
  }
});

test('uses HD assets first and falls back to the standard scene root', async () => {
  const hd = await fetch(`${baseUrl}/scenes-hd/20_22/hd.png`);
  assert.equal(hd.status, 200);
  assert.equal(await hd.text(), 'hd-data');

  const fallback = await fetch(`${baseUrl}/scenes-hd/20_22/terrain.bin`);
  assert.equal(fallback.status, 200);
  assert.equal(await fallback.text(), 'terrain-data');
});

test('supports ETag, conditional requests and HEAD without a response body', async () => {
  const first = await fetch(`${baseUrl}/scenes/20_22/terrain.bin`);
  const etag = first.headers.get('etag');
  assert.ok(etag);

  const conditional = await fetch(`${baseUrl}/scenes/20_22/terrain.bin`, {
    headers: { 'if-none-match': etag },
  });
  assert.equal(conditional.status, 304);
  assert.equal(await conditional.text(), '');

  const head = await fetch(`${baseUrl}/scenes/20_22/terrain.bin`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength('terrain-data')));
  assert.equal(await head.text(), '');
});

test('supports byte ranges for resumable asset delivery', async () => {
  const response = await fetch(`${baseUrl}/scenes/20_22/terrain.bin`, {
    headers: { range: 'bytes=0-6' },
  });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 0-6/12');
  assert.equal(await response.text(), 'terrain');
});

test('rejects traversal and unsupported methods', async () => {
  for (const path of [
    '/scenes/../../etc/passwd',
    '/scenes/%2e%2e/%2e%2e/etc/passwd',
    '/scenes/..%2f..%2fetc/passwd',
  ]) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 404, path);
  }

  const post = await fetch(`${baseUrl}/scenes`, { method: 'POST' });
  assert.equal(post.status, 405);
});

test('supports HEAD for generated UTX and DDS representations', async () => {
  const serverConfig = createAssetServer({ host: '127.0.0.1', port: 0, roots: fixture.dirs, corsOrigin: '*' });
  await new Promise((resolve) => serverConfig.listen(resolve));
  const alternate = `http://127.0.0.1:${serverConfig.server.address().port}`;
  const native = await fetch(`${alternate}/native_utx/Missing/Texture`, { method: 'HEAD' });
  const dds = await fetch(`${alternate}/raw_dds/Missing/Texture`, { method: 'HEAD' });
  assert.equal(native.status, 404);
  assert.equal(dds.status, 404);
  await new Promise((resolve) => serverConfig.close(resolve));
});
test('does not expose native texture routes as an unimplemented placeholder', async () => {
  const response = await fetch(`${baseUrl}/native_utx/Missing/Texture`);
  assert.notEqual(response.status, 501);
  assert.equal(response.status, 404);

  const dds = await fetch(`${baseUrl}/raw_dds/Missing/Texture`);
  assert.notEqual(dds.status, 501);
  assert.equal(dds.status, 404);
});

test('is independent from the gateway source tree', async () => {
  const source = await readFile(new URL('../src/world/server.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /gateway[\\/]+src/);
  assert.doesNotMatch(source, /static-server/);
});

test('rejects symlink escapes when the platform permits symlinks', async () => {
  const outside = join(fixture.root, 'outside.txt');
  await writeFile(outside, 'outside');
  try {
    await symlink(outside, join(fixture.dirs.world, '20_22', 'escape.txt'));
  } catch {
    return;
  }
  const response = await fetch(`${baseUrl}/scenes/20_22/escape.txt`);
  assert.equal(response.status, 404);
});

test('serves an alternate raw chunk root without legacy format support', async () => {
  const original = process.env[alternateRootEnv];
  try {
    const alternate = join(fixture.dirs.ktx2Chunks, '..', 'scene-chunks');
    await mkdir(join(alternate, 'chunks'), { recursive: true });
    await writeFile(join(alternate, 'manifest.json'), JSON.stringify({
      schema: 1, format: 'elbera-ktx2-runtime-alias-chunks-raw', codec: 'identity',
      chunks: [], assets: [], runtime_assets: [],
    }));
    process.env[alternateRootEnv] = alternate;
    const configured = createAssetServer({
      host: '127.0.0.1', port: 0, roots: fixture.dirs, projectRoot: fixture.root,
    });
    await new Promise(resolve => configured.listen(resolve));
    try {
      const response = await fetch(`http://127.0.0.1:${configured.server.address().port}/ktx2-chunks/manifest.json`);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).codec, 'identity');
    } finally {
      await new Promise(resolve => configured.close(resolve));
    }
  } finally {
    if (original === undefined) delete process.env[alternateRootEnv];
    else process.env[alternateRootEnv] = original;
  }
});

test('rejects an alternate chunk root outside the project assets tree', () => {
  const original = process.env[alternateRootEnv];
  try {
    process.env[alternateRootEnv] = fixture.root;
    assert.throws(() => createAssetServer({ roots: fixture.dirs, projectRoot: fixture.root }), /inside.*assets/i);
  } finally {
    if (original === undefined) delete process.env[alternateRootEnv];
    else process.env[alternateRootEnv] = original;
  }
});

test('serves and caches the configured raw package manifest', async () => {
  const response = await fetch(`${baseUrl}/ktx2-chunks/manifest.json`);
  assert.equal(response.status, 200);
  const manifest = await response.json();
  assert.equal(manifest.format, 'elbera-ktx2-runtime-alias-chunks-raw');
  assert.equal(manifest.codec, 'identity');
  assert.equal(manifest.dion_chunk_offset, undefined);
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  const etag = response.headers.get('etag');
  const conditional = await fetch(`${baseUrl}/ktx2-chunks/manifest.json`, { headers: { 'if-none-match': etag } });
  assert.equal(conditional.status, 304);
});

test('rejects a manifest from the retired external-Zstd format', async () => {
  await writeFile(join(fixture.dirs.ktx2Chunks, 'manifest.json'), JSON.stringify({
    schema: 1, format: 'elbera-ktx2-runtime-alias-chunks-zstd', chunks: [], assets: [], runtime_assets: [],
  }));
  const response = await fetch(`${baseUrl}/ktx2-chunks/manifest.json`);
  assert.equal(response.status, 404);
});

test('refuses a raw chunk root outside the configured assets directory', async () => {
  const raw = Buffer.from([1, 2, 3]);
  const sha = createHash('sha256').update(raw).digest('hex');
  const outside = join(fixture.root, 'outside-chunks');
  const outsideChunks = join(outside, 'chunks');
  await mkdir(outsideChunks, { recursive: true });
  await writeFile(join(outsideChunks, `sha256-${sha}.chunk`), raw);
  const original = process.env[alternateRootEnv];
  try {
    process.env[alternateRootEnv] = outside;
    assert.throws(
      () => createAssetServer({ host: '127.0.0.1', port: 0, roots: fixture.dirs, projectRoot: fixture.root }),
      /inside.*assets/i,
    );
  } finally {
    if (original === undefined) delete process.env[alternateRootEnv];
    else process.env[alternateRootEnv] = original;
  }
});

test('rejects an alternate chunk root that resolves through a symlink', async () => {
  const outside = join(fixture.root, 'outside-chunks');
  const link = join(fixture.root, 'assets', 'rebuild', 'full', 'linked-chunks');
  await mkdir(outside, { recursive: true });
  try {
    await symlink(outside, link, 'dir');
  } catch {
    return;
  }
  const original = process.env[alternateRootEnv];
  try {
    process.env[alternateRootEnv] = link;
    assert.throws(() => createAssetServer({ roots: fixture.dirs, projectRoot: fixture.root }), /inside.*assets/i);
  } finally {
    if (original === undefined) delete process.env[alternateRootEnv];
    else process.env[alternateRootEnv] = original;
  }
});

test('serves the raw manifest precompressed (br/gzip) and rejects unsupported roots', async () => {
  // Deliberately inverted (PLANO F1-S): the 11.6 MB manifest must go out compressed.
  const rawResponse = await waitForEncoding(`${baseUrl}/ktx2-chunks/manifest.json`, 'br, gzip', 'br');
  assert.equal(rawResponse.status, 200);
  assert.equal(rawResponse.headers['content-encoding'], 'br');
  assert.equal(JSON.parse(brotliDecompressSync(rawResponse.body).toString()).codec, 'identity');
  const outside = join(fixture.root, 'outside-manifest-root');
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'manifest.json'), '{}');
  const original = process.env[alternateRootEnv];
  try {
    process.env[alternateRootEnv] = outside;
    assert.throws(
      () => createAssetServer({ host: '127.0.0.1', port: 0, roots: fixture.dirs, projectRoot: fixture.root }),
      /inside.*assets/i,
    );
  } finally {
    if (original === undefined) delete process.env[alternateRootEnv];
    else process.env[alternateRootEnv] = original;
  }
});

// ---------------------------------------------------------------------------
// PLANO streaming-por-zona: F1-S (precompressed delivery) and F4-S1 (?v= cache)
// ---------------------------------------------------------------------------

const MANIFEST_URL = () => `${baseUrl}/ktx2-chunks/manifest.json`;

test('manifest: br and gzip variants decode to the identity body with per-encoding ETags', async () => {
  const identity = await getRawResponse(MANIFEST_URL(), 'identity');
  assert.equal(identity.headers['content-encoding'], undefined);
  assert.equal(identity.headers.vary, 'Accept-Encoding');
  const br = await waitForEncoding(MANIFEST_URL(), 'br, gzip', 'br');
  const gz = await waitForEncoding(MANIFEST_URL(), 'gzip', 'gzip');
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.deepEqual(brotliDecompressSync(br.body), identity.body);
  assert.deepEqual(gunzipSync(gz.body), identity.body);
  assert.equal(Number(br.headers['content-length']), br.body.length);
  for (const response of [identity, br, gz]) {
    assert.equal(response.headers['cache-control'], 'no-cache');
    assert.equal(response.headers.vary, 'Accept-Encoding');
  }
  const etags = new Set([identity.headers.etag, br.headers.etag, gz.headers.etag]);
  assert.equal(etags.size, 3);
  const notModified = await getRawResponse(MANIFEST_URL(), 'br, gzip', { 'if-none-match': br.headers.etag });
  assert.equal(notModified.status, 304);
  assert.equal(notModified.headers.etag, br.headers.etag);
  assert.equal(notModified.body.length, 0);
});

test('manifest: HEAD reports the selected encoding without a body', async () => {
  await waitForEncoding(MANIFEST_URL(), 'br', 'br');
  const head = await getRawResponse(MANIFEST_URL(), 'br', {}, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-encoding'], 'br');
  assert.equal(head.body.length, 0);
});

test('scene.json and other scene .json revalidate (no-cache + ETag + 304)', async () => {
  await writeFile(join(fixture.dirs.world, '20_22', 'decos.json'), '[]');
  for (const name of ['scene.json', 'decos.json']) {
    const response = await getRawResponse(`${baseUrl}/scenes/20_22/${name}`, null);
    assert.equal(response.status, 200, name);
    assert.equal(response.headers['cache-control'], 'no-cache', name);
    assert.ok(response.headers.etag, name);
    const conditional = await getRawResponse(`${baseUrl}/scenes/20_22/${name}`, null, { 'if-none-match': response.headers.etag });
    assert.equal(conditional.status, 304, name);
  }
});

test('/scenes list carries an ETag, revalidates and answers 304', async () => {
  const first = await getRawResponse(`${baseUrl}/scenes`, null);
  assert.equal(first.headers['cache-control'], 'no-cache');
  assert.ok(first.headers.etag);
  const second = await getRawResponse(`${baseUrl}/scenes`, null, { 'if-none-match': first.headers.etag });
  assert.equal(second.status, 304);
});

test('every response exposes Timing-Allow-Origin', async () => {
  for (const path of ['/scenes', '/scenes/20_22/terrain.bin', '/ktx2-chunks/manifest.json']) {
    const response = await getRawResponse(`${baseUrl}${path}`, null);
    assert.equal(response.headers['timing-allow-origin'], '*', path);
  }
});

async function writeSidecars(relative, identity) {
  const path = join(fixture.dirs.world, ...relative.split('/'));
  await writeFile(path, identity);
  const { brotliCompressSync, gzipSync } = await import('node:zlib');
  await writeFile(`${path}.br`, brotliCompressSync(identity));
  await writeFile(`${path}.gz`, gzipSync(identity));
  return path;
}

test('sidecars: serves .br/.gz next to the identity file according to Accept-Encoding', async () => {
  const identity = Buffer.from('props-bin-'.repeat(500));
  await writeSidecars('20_22/props.bin', identity);
  const url = `${baseUrl}/scenes/20_22/props.bin`;
  const br = await getRawResponse(url, 'gzip, br');
  assert.equal(br.headers['content-encoding'], 'br');
  assert.deepEqual(brotliDecompressSync(br.body), identity);
  assert.equal(br.headers.vary, 'Accept-Encoding');
  const gz = await getRawResponse(url, 'gzip');
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.deepEqual(gunzipSync(gz.body), identity);
  const plain = await getRawResponse(url, null);
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.headers.vary, 'Accept-Encoding');
  assert.deepEqual(plain.body, identity);
  assert.equal(new Set([br.headers.etag, gz.headers.etag, plain.headers.etag]).size, 3);
  const revalidated = await getRawResponse(url, 'br', { 'if-none-match': br.headers.etag });
  assert.equal(revalidated.status, 304);
  // Same content in every encoding: any representation's ETag revalidates.
  const crossEncoding = await getRawResponse(url, 'gzip', { 'if-none-match': br.headers.etag });
  assert.equal(crossEncoding.status, 304);
  const changed = await getRawResponse(url, 'br', { 'if-none-match': '"0-0"' });
  assert.equal(changed.status, 200);
});

test('sidecars: Range requests stay on the identity file (206 without Content-Encoding)', async () => {
  const identity = Buffer.from('0123456789'.repeat(300));
  await writeSidecars('20_22/props.bin', identity);
  const range = await getRawResponse(`${baseUrl}/scenes/20_22/props.bin`, 'br, gzip', { range: 'bytes=10-19' });
  assert.equal(range.status, 206);
  assert.equal(range.headers['content-encoding'], undefined);
  assert.equal(range.headers['content-range'], `bytes 10-19/${identity.length}`);
  assert.equal(range.body.toString(), '0123456789');
});

test('sidecars: a sidecar older than its source is ignored', async () => {
  const path = await writeSidecars('20_22/props.bin', Buffer.from('old-'.repeat(500)));
  const { utimes } = await import('node:fs/promises');
  await writeFile(path, Buffer.from('new-'.repeat(500)));
  const past = new Date(Date.now() - 60_000);
  await utimes(`${path}.br`, past, past);
  await utimes(`${path}.gz`, past, past);
  const response = await getRawResponse(`${baseUrl}/scenes/20_22/props.bin`, 'br, gzip');
  assert.equal(response.headers['content-encoding'], undefined);
  assert.equal(response.body.toString().slice(0, 4), 'new-');
});

test('no on-the-fly compression for binaries without a sidecar', async () => {
  await writeFile(join(fixture.dirs.world, '20_22', 'big.bin'), Buffer.alloc(8192, 7));
  const response = await getRawResponse(`${baseUrl}/scenes/20_22/big.bin`, 'br, gzip, deflate');
  assert.equal(response.headers['content-encoding'], undefined);
  assert.equal(response.body.length, 8192);
});

test('text assets without a sidecar are compressed once in background, not per request', async () => {
  const html = `<!doctype html>${'<p>cliente</p>'.repeat(400)}`;
  await writeFile(join(fixture.dirs.web, 'big.html'), html);
  const response = await waitForEncoding(`${baseUrl}/big.html`, 'br, gzip', 'br');
  assert.equal(response.headers['content-encoding'], 'br');
  assert.equal(brotliDecompressSync(response.body).toString(), html);
});

test('?v= marks scene assets immutable for a year; stable names revalidate', async () => {
  const versioned = await getRawResponse(`${baseUrl}/scenes/20_22/terrain.bin?v=0123456789abcdef`, null);
  assert.equal(versioned.status, 200);
  assert.equal(versioned.headers['cache-control'], 'public, max-age=31536000, immutable');
  for (const path of ['/scenes/20_22/terrain.bin', '/scenes/20_22/scene.json', '/scenes-hd/20_22/hd.png']) {
    const plain = await getRawResponse(`${baseUrl}${path}`, null);
    assert.equal(plain.headers['cache-control'], 'no-cache', path);
    assert.ok(plain.headers.etag, path);
  }
  const bogus = await getRawResponse(`${baseUrl}/scenes/20_22/terrain.bin?v=../../x`, null);
  assert.equal(bogus.headers['cache-control'], 'no-cache');
});

test('hash-named scene manifests are immutable', async () => {
  await writeFile(join(fixture.dirs.world, '20_22', 'assets.0123456789abcdef.json'), '{"files":{}}');
  const response = await getRawResponse(`${baseUrl}/scenes/20_22/assets.0123456789abcdef.json`, null);
  assert.equal(response.status, 200);
  assert.equal(response.headers['cache-control'], 'public, max-age=31536000, immutable');
});

test('/scene-index.json is served no-cache with ETag/304 and brotli', async () => {
  const missing = await getRawResponse(`${baseUrl}/scene-index.json`, null);
  assert.equal(missing.status, 404);
  const index = JSON.stringify({ schema: 1, format: 'elbera-scene-index', scenes: { '20_22': { manifest: '/scenes/20_22/assets.0123456789abcdef.json' } } }).repeat(1);
  await writeSidecars('scene-index.json', Buffer.from(index));
  const response = await getRawResponse(`${baseUrl}/scene-index.json`, 'br, gzip');
  assert.equal(response.status, 200);
  assert.equal(response.headers['cache-control'], 'no-cache');
  assert.equal(response.headers['content-encoding'], 'br');
  assert.equal(brotliDecompressSync(response.body).toString(), index);
  const conditional = await getRawResponse(`${baseUrl}/scene-index.json`, 'br, gzip', { 'if-none-match': response.headers.etag });
  assert.equal(conditional.status, 304);
});

test('CORS: OPTIONS preflight answers 204 with allowed methods and headers', async () => {
  const response = await getRawResponse(`${baseUrl}/scenes/20_22/terrain.bin`, null, {
    origin: 'https://play.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'range',
  }, 'OPTIONS');
  assert.equal(response.status, 204);
  assert.equal(response.headers['access-control-allow-origin'], '*');
  assert.match(response.headers['access-control-allow-methods'], /GET/);
  assert.match(response.headers['access-control-allow-headers'], /Range/i);
  assert.match(response.headers['access-control-expose-headers'], /ETag/);
});

test('CORS: BRPC_CORS_ORIGINS restricts and echoes allowed origins', async () => {
  const original = process.env.BRPC_CORS_ORIGINS;
  process.env.BRPC_CORS_ORIGINS = 'https://play.example, https://other.example';
  const restricted = createAssetServer({ host: '127.0.0.1', port: 0, roots: fixture.dirs });
  try {
    await new Promise((resolve) => restricted.listen(resolve));
    const url = `http://127.0.0.1:${restricted.server.address().port}/scenes/20_22/terrain.bin`;
    const allowed = await getRawResponse(url, null, { origin: 'https://play.example' });
    assert.equal(allowed.headers['access-control-allow-origin'], 'https://play.example');
    assert.equal(allowed.headers['timing-allow-origin'], 'https://play.example');
    assert.match(allowed.headers.vary, /Origin/);
    const denied = await getRawResponse(url, null, { origin: 'https://evil.example' });
    assert.equal(denied.status, 200);
    assert.equal(denied.headers['access-control-allow-origin'], undefined);
    const preflight = await getRawResponse(url, null, { origin: 'https://evil.example', 'access-control-request-method': 'GET' }, 'OPTIONS');
    assert.equal(preflight.status, 403);
  } finally {
    await new Promise((resolve) => restricted.close(resolve));
    if (original === undefined) delete process.env.BRPC_CORS_ORIGINS;
    else process.env.BRPC_CORS_ORIGINS = original;
  }
});

async function jsonOf(path) { return (await fetch(`${baseUrl}${path}`)).json(); }

test('/version reports a content hash of the client files that changes with the code', async () => {
  await mkdir(join(fixture.dirs.web, 'js'), { recursive: true });
  await writeFile(join(fixture.dirs.web, 'index.html'), '<html>v1</html>');
  await writeFile(join(fixture.dirs.web, 'js', 'main.js'), 'export const a = 1;');
  const first = await computeClientRelease(fixture.dirs.web);
  assert.match(first, /^[a-f0-9]{16}$/);
  assert.equal(await computeClientRelease(fixture.dirs.web), first);
  // The id is computed once per process (at startup), so start a server over the files.
  const other = createAssetServer({ host: '127.0.0.1', port: 0, roots: fixture.dirs, corsOrigin: '*' });
  await new Promise((resolve) => other.listen(resolve));
  try {
    const res = await getRawResponse(`http://127.0.0.1:${other.server.address().port}/version`, null);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(JSON.parse(res.body).release, first);
    // Changed code on disk changes the id for the next process; this one keeps its cached id.
    await writeFile(join(fixture.dirs.web, 'js', 'main.js'), 'export const a = 2;');
    assert.notEqual(await computeClientRelease(fixture.dirs.web), first);
    const again = await getRawResponse(`http://127.0.0.1:${other.server.address().port}/version`, null);
    assert.equal(JSON.parse(again.body).release, first);
  } finally {
    await new Promise((resolve) => other.close(resolve));
  }
});

test('BRPC_RELEASE overrides the computed release id', async () => {
  const other = createAssetServer({ host: '127.0.0.1', port: 0, roots: fixture.dirs, corsOrigin: '*' });
  process.env.BRPC_RELEASE = '2026.12.09-test';
  try {
    await new Promise((resolve) => other.listen(resolve));
    const body = await (await fetch(`http://127.0.0.1:${other.server.address().port}/version`)).json();
    assert.equal(body.release, '2026.12.09-test');
  } finally {
    delete process.env.BRPC_RELEASE;
    await new Promise((resolve) => other.close(resolve));
  }
});

test('/asset-versions.json lists content hashes and ?v= makes those files immutable', async () => {
  await getRawResponse(`${baseUrl}/asset-versions.json`, null);   // same start-up scan as below
  await writeFile(join(fixture.dirs.gamedata, 'itemmeta.json'), '{"items":[]}');
  await writeFile(join(fixture.dirs.audio, 'manifest.json'), '{"sounds":{}}');
  const basis = join(fixture.dirs.web, 'vendor', 'addons', 'libs', 'basis');
  await mkdir(basis, { recursive: true });
  await writeFile(join(basis, 'basis_transcoder.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
  const res = await getRawResponse(`${baseUrl}/asset-versions.json`, null);
  assert.equal(res.headers['cache-control'], 'no-store');
  const map = JSON.parse(res.body);
  for (const path of ['/gamedata/itemmeta.json', '/audio/manifest.json', '/vendor/addons/libs/basis/basis_transcoder.wasm']) {
    assert.match(map[path], /^[a-f0-9]{16}$/, path);
  }
  assert.equal(map['/gamedata/npcname.json'], undefined);
  const immutable = 'public, max-age=31536000, immutable';
  for (const path of Object.keys(map)) {
    const hit = await getRawResponse(`${baseUrl}${path}?v=${map[path]}`, null);
    assert.equal(hit.status, 200, path);
    assert.equal(hit.headers['cache-control'], immutable, path);
    const plain = await getRawResponse(`${baseUrl}${path}`, null);
    assert.notEqual(plain.headers['cache-control'], immutable, path);
  }
  const wasm = await getRawResponse(`${baseUrl}/vendor/addons/libs/basis/basis_transcoder.wasm?v=${map['/vendor/addons/libs/basis/basis_transcoder.wasm']}`, null);
  assert.equal(wasm.headers['content-type'], 'application/wasm');
});

test('a changed file gets a new hash once the map is re-validated', async () => {
  await jsonOf('/asset-versions.json');   // lets the start-up scan end, it may have begun before the file below
  await writeFile(join(fixture.dirs.gamedata, 'itemmeta.json'), '{"a":1}');
  const before = (await jsonOf('/asset-versions.json'))['/gamedata/itemmeta.json'];
  assert.match(before, /^[a-f0-9]{16}$/);
  assert.equal((await jsonOf('/asset-versions.json'))['/gamedata/itemmeta.json'], before);
  await writeFile(join(fixture.dirs.gamedata, 'itemmeta.json'), '{"a":12345}');
  assert.notEqual((await jsonOf('/asset-versions.json'))['/gamedata/itemmeta.json'], before);
});

test('pinIndexHtml points the stylesheet, main script and import map at /r/<release>/', () => {
  const html = '<link rel="stylesheet" href="style.css">\n<script type="importmap">{"imports":{"three":"./vendor/three.module.min.js","three/addons/":"./vendor/addons/"}}</script>\n'
    + '<img src="ui/skin/logo.png">\n<script type="module" src="js/main.js"></script>';
  const out = pinIndexHtml(html, 'abc123');
  assert.match(out, /href="\/r\/abc123\/style\.css"/);
  assert.match(out, /src="\/r\/abc123\/js\/main\.js"/);
  assert.match(out, /"three":"\/r\/abc123\/vendor\/three\.module\.min\.js"/);
  assert.match(out, /"three\/addons\/":"\/r\/abc123\/vendor\/addons\/"/);
  assert.match(out, /<img src="ui\/skin\/logo\.png">/, 'other document-relative URLs stay');
  assert.equal(pinIndexHtml(html, 'unversioned'), html);
});

test('the release changes when style.css changes', async () => {
  await writeFile(join(fixture.dirs.web, 'style.css'), 'a{}');
  const first = await computeClientRelease(fixture.dirs.web);
  await writeFile(join(fixture.dirs.web, 'style.css'), 'a{color:red}');
  assert.notEqual(await computeClientRelease(fixture.dirs.web), first);
});

test('index is served pinned to the release; /r/<release>/ serves the same files', async () => {
  await mkdir(join(fixture.dirs.web, 'js'), { recursive: true });
  await writeFile(join(fixture.dirs.web, 'index.html'), '<link rel="stylesheet" href="style.css"><script type="module" src="js/main.js"></script>');
  await writeFile(join(fixture.dirs.web, 'style.css'), 'a{}');
  await writeFile(join(fixture.dirs.web, 'js', 'main.js'), 'export const a = 1;');
  const release = await computeClientRelease(fixture.dirs.web);
  const other = createAssetServer({ host: '127.0.0.1', port: 0, roots: fixture.dirs, corsOrigin: '*' });
  await new Promise((resolve) => other.listen(resolve));
  const base = `http://127.0.0.1:${other.server.address().port}`;
  try {
    const index = await getRawResponse(`${base}/`, null);
    assert.equal(index.status, 200);
    assert.equal(index.headers['cache-control'], 'no-cache');
    assert.match(String(index.body), new RegExp(`src="/r/${release}/js/main\\.js"`));
    assert.match(String(index.body), new RegExp(`href="/r/${release}/style\\.css"`));
    const pinned = await getRawResponse(`${base}/r/${release}/js/main.js`, null);
    assert.equal(pinned.status, 200);
    assert.equal(String(pinned.body), 'export const a = 1;');
    // revalidating, so an edit under the same release id still reaches a reload
    assert.equal(pinned.headers['cache-control'], 'no-cache');
    // a tab from an older release still gets the file
    const stale = await getRawResponse(`${base}/r/0000000000000000/js/main.js`, null);
    assert.equal(stale.status, 200);
    const head = await getRawResponse(`${base}/index.html`, null, {}, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
  } finally {
    await new Promise((resolve) => other.close(resolve));
  }
});
