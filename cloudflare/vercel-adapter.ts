// Runs an unchanged Vercel Node function (req, res) inside a Cloudflare Worker fetch handler.
// Covers what /api uses: req.method/url/headers/query/body (parsed like Vercel), raw body via
// `for await (const chunk of req)`, and res.status/setHeader/getHeader/json/send/end/redirect.
import { Buffer } from 'node:buffer';

type VercelFn = (req: any, res: any) => unknown | Promise<unknown>;

function parseBody(raw: Buffer, type: string): unknown {
  if (!raw.length) return undefined;
  const t = type.split(';')[0].trim().toLowerCase();
  if (t === 'application/json' || t.endsWith('+json')) {
    try { return JSON.parse(raw.toString('utf8')); } catch { return raw.toString('utf8'); }
  }
  if (t === 'application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
  if (t.startsWith('text/')) return raw.toString('utf8');
  return raw;
}

export async function runVercel(fn: VercelFn, request: Request, opts: { parseBody?: boolean } = {}): Promise<Response> {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  headers['x-forwarded-host'] = url.host; // never trust a client-sent value: links, OAuth and passkeys are built from it
  headers['x-forwarded-proto'] = url.protocol.replace(':', '');
  headers['x-forwarded-for'] = request.headers.get('cf-connecting-ip') || headers['x-forwarded-for'] || '';
  const country = (request as any).cf?.country;
  if (country && !headers['x-vercel-ip-country']) headers['x-vercel-ip-country'] = String(country);

  const query: Record<string, string | string[]> = {};
  for (const k of new Set(url.searchParams.keys())) {
    const all = url.searchParams.getAll(k);
    query[k] = all.length > 1 ? all : all[0];
  }

  const raw = ['GET', 'HEAD'].includes(request.method) ? Buffer.alloc(0) : Buffer.from(await request.arrayBuffer());
  const req: any = {
    method: request.method,
    url: url.pathname + url.search,
    headers,
    query,
    body: opts.parseBody === false ? undefined : parseBody(raw, headers['content-type'] || ''),
    async *[Symbol.asyncIterator]() { if (raw.length) yield raw; },
  };

  let status = 200;
  const outHeaders = new Headers();
  let body: BodyInit | null = null;
  let ended = false;
  const res: any = {
    get headersSent() { return ended; },
    get statusCode() { return status; },
    set statusCode(s: number) { status = s; },
    status(s: number) { status = s; return res; },
    setHeader(k: string, v: string | number | string[]) {
      outHeaders.delete(k);
      for (const x of Array.isArray(v) ? v : [v]) outHeaders.append(k, String(x));
      return res;
    },
    getHeader(k: string) { return outHeaders.get(k) ?? undefined; },
    removeHeader(k: string) { outHeaders.delete(k); },
    json(obj: unknown) {
      if (!outHeaders.has('content-type')) outHeaders.set('content-type', 'application/json; charset=utf-8');
      body = JSON.stringify(obj); ended = true; return res;
    },
    send(b: unknown) {
      if (b == null) body = null;
      else if (typeof b === 'string') { body = b; if (!outHeaders.has('content-type')) outHeaders.set('content-type', 'text/html; charset=utf-8'); }
      else if (b instanceof Uint8Array || b instanceof ArrayBuffer) { body = b as BodyInit; if (!outHeaders.has('content-type')) outHeaders.set('content-type', 'application/octet-stream'); }
      else return res.json(b);
      ended = true; return res;
    },
    end(b?: string | Uint8Array) { if (b != null) body = b as BodyInit; ended = true; return res; },
    redirect(a: number | string, b?: string) {
      const [s, loc] = typeof a === 'number' ? [a, b!] : [307, a];
      status = s; outHeaders.set('location', loc); body = null; ended = true; return res;
    },
    writeHead(s: number, h?: Record<string, string>) { status = s; for (const [k, v] of Object.entries(h || {})) outHeaders.set(k, v); return res; },
    write(chunk: string | Uint8Array) {
      const prev = body == null ? new Uint8Array(0) : typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body as ArrayBuffer);
      const add = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
      const n = new Uint8Array(prev.length + add.length); n.set(prev); n.set(add, prev.length); body = n; return true;
    },
  };

  await fn(req, res);
  if (request.method === 'HEAD' || [204, 304].includes(status)) body = null;
  return new Response(body, { status, headers: outHeaders });
}
