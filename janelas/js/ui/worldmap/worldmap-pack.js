// Pacote cifrado do mapa do mundo (KTX2 v10, /ktx2-pkg/map/): manifesto -> url de
// cada pedaço, e download + decifração. Sem DOM: usado pelo Worker do mapa, pelo
// plano B na thread principal, pelo mapa grande, pelo radar e pelos testes.
//
// A url de um pedaço leva no fragmento o que falta para decifrar (o fragmento não
// vai ao servidor): `<base>chunks/sha256-<hash>.chunk#<package_id>~<index>~<kid>`.

export const MAP_BASE = '/ktx2-pkg/map/';
export const MAP_FORMAT = 'elbera-worldmap-chunks';
const IV_BYTES = 12, TAG_BYTES = 16;

const hexOfB64url = (s) => Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')),
  (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');

/** Manifesto -> Map caminho lógico -> url do pedaço. null se inválido.
 *  Linha de `chunks`: [caminho, sha256 do arquivo cifrado (base64url), raw_bytes, raw_sha256]; index = posição. */
export function parseMapManifest(doc, base = MAP_BASE) {
  const enc = doc?.encryption;
  if (doc?.format !== MAP_FORMAT || !Array.isArray(doc.chunks) || typeof doc.package_id !== 'string') return null;
  if (enc?.alg !== 'AES-256-GCM' || enc.iv_bytes !== IV_BYTES || enc.tag_bytes !== TAG_BYTES || !enc.kid) return null;
  return new Map(doc.chunks.map(([path, hash], index) =>
    [path, `${base}chunks/sha256-${hexOfB64url(hash)}.chunk#${doc.package_id}~${index}~${enc.kid}`]));
}

/** Leitor de pedaços: a chave é pedida uma vez por pacote e importada como não extraível. */
export function createChunkReader({ fetchImpl = (...a) => fetch(...a), cryptoProvider = globalThis.crypto } = {}) {
  const keys = new Map();   // `${keyUrl}|${kid}` -> Promise<CryptoKey>

  function key(keyUrl, kid) {
    const id = `${keyUrl}|${kid}`;
    let p = keys.get(id);
    if (!p) {
      p = (async () => {
        const subtle = cryptoProvider?.subtle;
        if (!subtle) throw new Error('mapa cifrado exige WebCrypto (contexto seguro)');
        // sem o signal do pedaço: a chave é compartilhada entre os pedidos
        const res = await fetchImpl(keyUrl, { cache: 'no-store' });
        if (!res.ok) throw new Error(`chave do mapa: HTTP ${res.status}`);
        const body = await res.json();
        if (body.kid !== kid) throw new Error('chave do mapa de outro pacote');
        const raw = Uint8Array.from(atob(body.k), (c) => c.charCodeAt(0));
        return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
      })();
      keys.set(id, p);
      p.catch(() => keys.delete(id));   // falhou: o próximo pedido tenta de novo
    }
    return p;
  }

  async function download(url, signal) {
    const res = await fetchImpl(url, { signal });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.arrayBuffer();
  }

  /** Bytes em claro de um arquivo. Url sem fragmento (arte antiga do radar) não é cifrada. */
  return async function read(url, signal) {
    const [file, tag] = url.split('#');
    if (!tag) return download(file, signal);
    const [packageId, index, kid] = tag.split('~');
    const [bytes, cryptoKey] = await Promise.all([
      download(file, signal), key(file.replace(/chunks\/[^/]*$/, 'key'), kid),
    ]);
    signal?.throwIfAborted();
    try {
      return await cryptoProvider.subtle.decrypt({
        name: 'AES-GCM', iv: new Uint8Array(bytes, 0, IV_BYTES),
        additionalData: new TextEncoder().encode(`elbera-chunk:${packageId}:${index}`),
      }, cryptoKey, new Uint8Array(bytes, IV_BYTES));
    } catch {
      throw new Error('falha ao decifrar o pedaço do mapa');
    }
  };
}

export const readChunk = createChunkReader();
