// Stand-in for 'web-push' on Workers: Web Push with VAPID (RFC 8292) and aes128gcm payload
// encryption (RFC 8291), on WebCrypto only. Same surface the API uses:
// setVapidDetails(subject, publicKey, privateKey) and sendNotification(sub, payload, { TTL, urgency }).
const enc = new TextEncoder();

const b64u = {
  decode(s: string) {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  },
  encode(buf: ArrayBuffer | Uint8Array) {
    const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = '';
    for (const x of u) s += String.fromCharCode(x);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
};

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

let vapid: { subject: string; publicKey: string; privateKey: string } | null = null;

export class WebPushError extends Error {
  statusCode: number; headers: Record<string, string>; body: string; endpoint: string;
  constructor(message: string, statusCode: number, headers: Record<string, string>, body: string, endpoint: string) {
    super(message);
    this.statusCode = statusCode; this.headers = headers; this.body = body; this.endpoint = endpoint;
  }
}

function setVapidDetails(subject: string, publicKey: string, privateKey: string) {
  vapid = { subject, publicKey, privateKey };
}

async function vapidHeader(endpoint: string) {
  if (!vapid) throw new Error('VAPID details not set');
  const pub = b64u.decode(vapid.publicKey); // 65 bytes, uncompressed point
  const jwk = { kty: 'EC', crv: 'P-256', x: b64u.encode(pub.slice(1, 33)), y: b64u.encode(pub.slice(33, 65)), d: vapid.privateKey, ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = b64u.encode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u.encode(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: vapid.subject })));
  const unsigned = `${header}.${claims}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${b64u.encode(sig)}, k=${vapid.publicKey}`;
}

async function encrypt(p256dh: string, authSecret: string, payload: Uint8Array) {
  const uaPublic = b64u.decode(p256dh);
  const auth = b64u.decode(authSecret);
  const local = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', local.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as any, local.privateKey, 256));

  const prkKey = await hmac(auth, ecdh);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };

async function sendNotification(sub: Sub, payload?: string | null, opts: { TTL?: number; urgency?: string; topic?: string } = {}) {
  const headers: Record<string, string> = {
    TTL: String(opts.TTL ?? 2419200),
    Authorization: await vapidHeader(sub.endpoint),
  };
  if (opts.urgency) headers.Urgency = opts.urgency;
  if (opts.topic) headers.Topic = opts.topic;
  let body: Uint8Array | undefined;
  if (payload) {
    body = await encrypt(sub.keys.p256dh, sub.keys.auth, enc.encode(payload));
    headers['Content-Encoding'] = 'aes128gcm';
    headers['Content-Type'] = 'application/octet-stream';
  }
  const r = await fetch(sub.endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000) });
  const text = await r.text();
  if (r.status < 200 || r.status > 299) throw new WebPushError('Received unexpected response code', r.status, Object.fromEntries(r.headers), text, sub.endpoint);
  return { statusCode: r.status, body: text, headers: Object.fromEntries(r.headers) };
}

export default { setVapidDetails, sendNotification, WebPushError };
export { setVapidDetails, sendNotification };
