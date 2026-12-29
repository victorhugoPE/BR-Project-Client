// release-id.js — which release this page runs: the server pins the stylesheets
// at /r/<id>/ (server/src/world/release.js). null on a server without releases.
// Read from the page and not from import.meta.url: bundled code is shared
// between releases and has no release in its own address.
export const RELEASE = typeof document === 'undefined' ? null
  : (/\/r\/([0-9a-f]{16})\//.exec(document.querySelector?.('link[rel="stylesheet"]')?.href ?? '') || [])[1] ?? null;
