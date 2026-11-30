// Stand-in for 'node:dns/promises' on Workers: lookup() over DNS-over-HTTPS (Cloudflare 1.1.1.1).
// Only what the API uses: lookup(host, { all: true }) for the SSRF guards.
type Addr = { address: string; family: 4 | 6 };

async function query(name: string, type: 'A' | 'AAAA'): Promise<Addr[]> {
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`dns ${r.status}`);
  const j = (await r.json()) as { Answer?: { type: number; data: string }[] };
  const want = type === 'A' ? 1 : 28;
  return (j.Answer ?? []).filter((a) => a.type === want).map((a) => ({ address: a.data, family: type === 'A' ? 4 : 6 }));
}

export async function lookup(host: string, opts?: { all?: boolean }): Promise<any> {
  const [a, aaaa] = await Promise.all([query(host, 'A').catch(() => []), query(host, 'AAAA').catch(() => [])]);
  const all = [...a, ...aaaa];
  if (!all.length) { const e: any = new Error(`getaddrinfo ENOTFOUND ${host}`); e.code = 'ENOTFOUND'; throw e; }
  return opts?.all ? all : all[0];
}

export default { lookup };
