// Immutable release folders: releases/client/<id>/ selected by current.json.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { brotliDecompressSync } from 'node:zlib';
import { test, beforeEach, afterEach } from 'node:test';
import { createAssetServer } from '../src/world/server.js';
import { computeClientRelease, listClientFiles, pinIndexHtml } from '../src/world/release.js';

let root;
let web;
let releases;
let server;
let base;

async function put(file, body) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, body);
}

const code = (version) => ({
  'index.html': `<link rel="stylesheet" href="css/01-base.css">\n<link rel="stylesheet" href="style.css">\n<!-- ${version} -->\n<script type="module" src="js/main.js"></script>`,
  'style.css': `.a{} /* ${version} */`,
  'css/01-base.css': `.b{} /* ${version} */`,
  'js/main.js': `export const v = '${version}';\n${'// padding\n'.repeat(200)}`,
});

async function publish(id, version = id) {
  for (const [rel, body] of Object.entries(code(version))) await put(join(releases, id, rel), body);
}

let stamp = 0;
async function point(value) {
  const tmp = join(releases, 'current.json.tmp');
  await writeFile(tmp, typeof value === 'string' ? value : JSON.stringify(value));
  const when = new Date(Date.now() + (stamp += 1000));   // distinct mtime even on coarse filesystems
  await utimes(tmp, when, when);
  await rename(tmp, join(releases, 'current.json'));
}

// raw request: fetch() would normalise '..' segments before they reach the server
function get(path, { headers = {}, method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const { hostname, port } = new URL(base);
    const request = httpRequest({ hostname, port, path, method, headers, agent: false }, (response) => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({ status: response.statusCode, headers: response.headers, body, text: body.toString('utf8') });
      });
    });
    request.once('error', reject);
    request.end();
  });
}
const versionNow = async () => JSON.parse((await get('/version')).text).release;

async function startServer() {
  server = createAssetServer({
    host: '127.0.0.1', port: 0, corsOrigin: '*', releasesRoot: releases, releasesTtlMs: 0,
    roots: { web, gamedata: join(root, 'gamedata'), audio: join(root, 'audio'), fxKtx2: join(root, 'fx'),
      ktx2Chunks: join(root, 'chunks') },
  });
  await new Promise(resolve => server.listen(resolve));
  base = `http://127.0.0.1:${server.server.address().port}`;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'brpc-release-'));
  web = join(root, 'web');
  releases = join(root, 'releases', 'client');
  await mkdir(releases, { recursive: true });
  for (const [rel, body] of Object.entries(code('webroot'))) await put(join(web, rel), body);
  await put(join(web, 'ui', 'logo.png'), 'art');
  await put(join(web, 'js', 'only-in-web.js'), 'export {};');
  await startServer();
});

afterEach(async () => {
  await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

test('without a pointer the web root is served as before', async () => {
  const id = await computeClientRelease(web);
  const index = await get('/');
  assert.match(index.text, new RegExp(`src="/r/${id}/js/main\\.js"`));
  assert.match(index.text, new RegExp(`href="/r/${id}/css/01-base\\.css"`));
  assert.equal(await versionNow(), id);
  const main = await get(`/r/${id}/js/main.js`);
  assert.equal(main.headers['cache-control'], 'no-cache');
});

test('the pointer publishes and rolls back without a restart, and old releases keep their files', async () => {
  await publish('rel-one', 'one');
  await publish('rel-two', 'two');
  await point({ release: 'rel-one', previous: null });
  let index = await get('/');
  assert.match(index.text, /<!-- one -->/);
  assert.match(index.text, /src="\/r\/rel-one\/js\/main\.js"/);
  assert.match(index.text, /href="\/r\/rel-one\/css\/01-base\.css"/);
  assert.match(index.text, /href="\/r\/rel-one\/style\.css"/);
  assert.equal(index.headers['cache-control'], 'no-cache');
  assert.equal(await versionNow(), 'rel-one');

  await point({ release: 'rel-two', previous: 'rel-one' });
  index = await get('/');
  assert.match(index.text, /src="\/r\/rel-two\/js\/main\.js"/);
  assert.equal(await versionNow(), 'rel-two');
  assert.match((await get('/r/rel-one/js/main.js')).text, /v = 'one'/, 'an open tab keeps its version');
  assert.match((await get('/r/rel-one/css/01-base.css')).text, /one/);
  assert.match((await get('/r/rel-two/js/main.js')).text, /v = 'two'/);
  assert.match((await get('/r/rel-one/index.html')).text, /\/r\/rel-one\/js\/main\.js/);

  await point({ release: 'rel-one', previous: 'rel-two' });
  assert.equal(await versionNow(), 'rel-one');
  assert.match((await get('/index.html')).text, /<!-- one -->/);
});

test('art and files missing from the folder come from the web root; unknown ids too', async () => {
  await publish('rel-one', 'one');
  await point({ release: 'rel-one' });
  assert.equal((await get('/r/rel-one/ui/logo.png')).text, 'art');
  assert.equal((await get('/ui/logo.png')).text, 'art');
  const fallback = await get('/r/rel-one/js/only-in-web.js');
  assert.equal(fallback.status, 200);
  assert.equal(fallback.headers['cache-control'], 'no-cache', 'web root files are never immutable');
  assert.match((await get('/r/gone-release/js/main.js')).text, /v = 'webroot'/);
  assert.equal((await get('/r/rel-one/js/nope.js')).status, 404);
});

test('release files are immutable and support HEAD, ETag and br', async () => {
  await publish('rel-one', 'one');
  await point({ release: 'rel-one' });
  const main = await get('/r/rel-one/js/main.js');
  assert.equal(main.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.match(main.headers['content-type'], /javascript/);
  const head = await get('/r/rel-one/js/main.js', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.equal(Number(head.headers['content-length']), main.body.length);
  const again = await get('/r/rel-one/js/main.js', { headers: { 'if-none-match': main.headers.etag } });
  assert.equal(again.status, 304);
  let br;
  for (let i = 0; i < 200; i += 1) {
    br = await get('/r/rel-one/js/main.js', { headers: { 'accept-encoding': 'br' } });
    if (br.headers['content-encoding'] === 'br') break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(brotliDecompressSync(br.body).toString('utf8'), main.text);
  const index = await get('/', { method: 'HEAD' });
  assert.equal(index.body.length, 0);
  assert.equal((await get('/', { headers: { 'if-none-match': index.headers.etag } })).status, 304);
});

test('current.json, the manifest and anything outside the folder are never served', async () => {
  await publish('rel-one', 'one');
  await point({ release: 'rel-one' });
  await put(join(releases, 'rel-one', 'manifest.json'), '{"secret":1}');
  await put(join(releases, 'rel-one', 'notes.txt'), 'secret');
  await put(join(root, 'secret.js'), 'secret');
  await symlink(join(root, 'secret.js'), join(releases, 'rel-one', 'js', 'link.js'));
  await symlink(join(releases, 'current.json'), join(releases, 'rel-one', 'js', 'pointer.js'));
  for (const path of [
    '/current.json', '/r/rel-one/current.json', '/r/rel-one/manifest.json', '/r/rel-one/notes.txt',
    '/r/rel-one/js/link.js', '/r/rel-one/js/pointer.js',
    '/r/rel-one/../current.json', '/r/rel-one/%2e%2e/current.json', '/r/rel-one/js/..%2f..%2fcurrent.json',
    '/r/rel-one/..%5ccurrent.json', '/r/../current.json', '/r/%2e%2e/current.json', '/r/.hidden/js/main.js',
    '/r/rel-one/js/..%2f..%2f..%2f..%2fsecret.js',
  ]) {
    const res = await get(path);
    assert.ok(res.status === 404 || !/secret|"release"/.test(res.text), `${path} -> ${res.status} ${res.text.slice(0, 80)}`);
  }
});

test('a broken pointer or folder behaves like no pointer', async () => {
  const webId = await computeClientRelease(web);
  await publish('rel-one', 'one');
  for (const broken of ['{not json', '{}', { release: '..' }, { release: '../client/rel-one' }, { release: 'missing' }, { release: 7 }]) {
    await point(broken);
    assert.equal(await versionNow(), webId, JSON.stringify(broken));
    assert.match((await get('/')).text, /<!-- webroot -->/);
  }
  await point({ release: 'rel-one' });
  assert.equal(await versionNow(), 'rel-one', 'recovers once the pointer is valid again');
  await rm(join(releases, 'rel-one'), { recursive: true });
  assert.equal(await versionNow(), webId);
});

test('the release id covers css/ and vendor/, and nothing the browser does not load', async () => {
  const first = await computeClientRelease(web);
  await put(join(web, 'css', '01-base.css'), '.b{color:red}');
  const second = await computeClientRelease(web);
  assert.notEqual(second, first);
  await put(join(web, 'vendor', 'addons', 'x.wasm'), 'wasm');
  const third = await computeClientRelease(web);
  assert.notEqual(third, second);
  for (const rel of ['verify_x.js', 'mock_gateway.js', 'js/verify_y.js', 'js/a.test.mjs', 'js/test/b.js', 'vendor/node_modules/c.js', 'ui/d.json']) {
    await put(join(web, rel), 'x');
  }
  assert.equal(await computeClientRelease(web), third);
  assert.deepEqual((await listClientFiles(web)).map(f => f.rel),
    ['css/01-base.css', 'index.html', 'js/main.js', 'js/only-in-web.js', 'style.css', 'vendor/addons/x.wasm']);
  assert.equal(pinIndexHtml('<link href="css/01-a.css">', 'id1'), '<link href="/r/id1/css/01-a.css">');
});

test('bundled code: one address per content, kept across releases', async () => {
  await publish('v1'); await publish('v2');
  await put(join(releases, 'v1', 'c/main-AAAAAAAA.js'), '1;');
  await put(join(releases, 'v2', 'c/main-BBBBBBBB.js'), '2;');
  await put(join(releases, 'v2', 'c/chunk-CCCCCCCC.js'), '3;');
  await point({ release: 'v2' });
  const live = await get('/c/main-BBBBBBBB.js');
  assert.equal(live.text, '2;');
  assert.match(live.headers['cache-control'], /immutable/);
  assert.equal((await get('/c/main-AAAAAAAA.js')).text, '1;', 'an old tab still finds its piece');
  assert.equal((await get('/c/chunk-CCCCCCCC.js')).text, '3;');
  for (const bad of ['/c/main-DDDDDDDD.js', '/c/../current.json', '/c/..%2fcurrent.json', '/c/', '/c/main.js']) {
    assert.equal((await get(bad)).status, 404, bad);
  }
});
