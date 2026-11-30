// Stand-in for '@vercel/functions' on Cloudflare Workers (see wrangler.jsonc → alias).
// waitUntil() hands the promise to the current request's ExecutionContext.
import { AsyncLocalStorage } from 'node:async_hooks';

type Ctx = { waitUntil(p: Promise<unknown>): void };
export const requestContext = new AsyncLocalStorage<Ctx>();

export function waitUntil(p: Promise<unknown>) {
  const ctx = requestContext.getStore();
  if (ctx) ctx.waitUntil(p);
  else p.catch((e) => console.error('waitUntil (no context)', e));
}
