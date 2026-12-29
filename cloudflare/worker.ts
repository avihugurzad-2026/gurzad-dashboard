// Cloudflare Worker entry for the Gurzad dashboard (parallel copy of the Vercel deployment).
// - /api/*  → the same Vercel functions from ../api, through vercel-adapter.
// - else    → the built SPA (dist/) from the ASSETS binding, with index.html as the fallback.
// - Cron    → one trigger every 10 minutes (03:00–11:50 UTC) dispatches the jobs that vercel.json
//             schedules. While CRONS_ENABLED is not "1" it only logs what it would run, so the
//             morning WhatsApp report and reminders are not sent twice while Vercel is live.
import { requestContext } from './shims/vercel-functions';
import { runVercel } from './vercel-adapter';
import { env as envVar } from '../api/_lib/server';

import google from '../api/google';
import health from '../api/health';
import integrations from '../api/integrations';
import invite from '../api/invite';
import marketing from '../api/marketing';
import mfa from '../api/mfa';
import notify from '../api/notify';
import ospa from '../api/ospa';
import push from '../api/push';
import statusCheck from '../api/status-check';
import t from '../api/t';
import tenant from '../api/tenant';
import { Buffer } from 'node:buffer';
import whatsappWebhook, { processEvents as processWhatsApp } from '../api/whatsapp-webhook';
import sendOtp from '../api/auth/send-otp';
import verifyOtp from '../api/auth/verify-otp';

type WaJob = { raw: string; idemKey: string };

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  IMAGES?: unknown;
  CRONS_ENABLED?: string;
  CRON_SECRET?: string;
  WA_QUEUE?: Queue<WaJob>;
  [k: string]: unknown;
}

const ROUTES: Record<string, (req: any, res: any) => unknown> = {
  google, health, integrations, invite, marketing, mfa, notify, ospa, push,
  'status-check': statusCheck, t, tenant, 'whatsapp-webhook': whatsappWebhook,
  'auth/send-otp': sendOtp, 'auth/verify-otp': verifyOtp,
};
const RAW_BODY = new Set(['whatsapp-webhook']); // signature is checked on the raw bytes

// Same as vercel.json "crons" (UTC). Key: "HH:MM".
const CRONS: Record<string, string[]> = {
  '03:00': ['/api/integrations'], // one Buyz branch per run, so it repeats
  '03:10': ['/api/integrations'],
  '03:40': ['/api/integrations'],
  '03:50': ['/api/integrations'],
  '03:20': ['/api/google?action=drive-backup'],
  // Three parts, each in its own run: a run may send 50 requests at most on the free plan.
  '03:30': ['/api/notify?job=meta_warm&part=short'],
  '04:10': ['/api/notify?job=meta_warm&part=long'],
  '04:20': ['/api/notify?job=meta_warm&part=accounts'],
  '04:00': ['/api/notify?job=wa&slot=4'],
  '05:00': ['/api/status-check', '/api/notify?job=wa&slot=5'],
  '05:10': ['/api/notify'],
  '06:00': ['/api/notify?job=wa&slot=6'],
  '07:00': ['/api/notify?job=wa&slot=7'],
  '08:00': ['/api/notify?job=wa&slot=8'],
  '09:00': ['/api/notify?job=wa&slot=9'],
  '10:00': ['/api/notify?job=wa&slot=10'],
  '11:00': ['/api/notify?job=meta_warm&part=short&slot=noon'],
  '11:10': ['/api/notify?job=meta_warm&part=long&slot=noon'],
  '11:20': ['/api/notify?job=meta_warm&part=accounts&slot=noon'],
};

const SECURITY_HEADERS: Record<string, string> = {
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:; media-src 'self' blob: https://*.supabase.co; frame-src 'self' blob: https://*.supabase.co; connect-src 'self' https://*.supabase.co wss://*.supabase.co; worker-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; upgrade-insecure-requests",
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
};

function withHeaders(r: Response, path: string) {
  const res = new Response(r.body, r);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!res.headers.has(k)) res.headers.set(k, v);
  if (path === '/sw.js') { res.headers.set('Cache-Control', 'no-cache'); res.headers.set('Service-Worker-Allowed', '/'); }
  if (path === '/manifest.webmanifest') res.headers.set('Content-Type', 'application/manifest+json');
  return res;
}

async function api(request: Request, name: string) {
  const fn = ROUTES[name];
  if (!fn) return Response.json({ error: 'לא נמצא' }, { status: 404 });
  try {
    return await runVercel(fn, request, { parseBody: !RAW_BODY.has(name) });
  } catch (e) {
    console.error('api', name, e);
    return Response.json({ error: 'שגיאת שרת' }, { status: 500 });
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    (globalThis as any).__CF_ENV = env;
    const url = new URL(request.url);
    return requestContext.run(ctx, async () => {
      if (url.pathname.startsWith('/api/')) {
        const name = url.pathname.slice(5).replace(/\/+$/, '');
        return withHeaders(await api(request, name), url.pathname);
      }
      return withHeaders(await env.ASSETS.fetch(request), url.pathname);
    });
  },

  // Incoming WhatsApp messages (queued by the webhook). A queue consumer may run for minutes, unlike waitUntil
  // after a response (~30 s), so a slow Gemini answer still reaches the person.
  async queue(batch: MessageBatch<WaJob>, env: Env, ctx: ExecutionContext) {
    (globalThis as any).__CF_ENV = env;
    await requestContext.run(ctx, async () => {
      for (const m of batch.messages) {
        try { await processWhatsApp(Buffer.from(m.body.raw, 'utf8'), m.body.idemKey); m.ack(); }
        catch (e) { console.error('wa queue', e); m.retry({ delaySeconds: 10 }); } // the message log id stops a double answer
      }
    });
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    (globalThis as any).__CF_ENV = env;
    const d = new Date(event.scheduledTime);
    const key = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    const jobs = CRONS[key];
    if (!jobs) return;
    if (env.CRONS_ENABLED !== '1') { console.log(`cron ${key}: dry run (CRONS_ENABLED is off), would run`, jobs); return; }
    if (!envVar('CRON_SECRET')) { console.error('cron: CRON_SECRET missing'); return; }
    await requestContext.run(ctx, async () => {
      for (const path of jobs) {
        const req = new Request(`https://cron.internal${path}`, { headers: { authorization: `Bearer ${envVar('CRON_SECRET')}` } });
        const name = new URL(req.url).pathname.slice(5);
        const r = await api(req, name);
        console.log(`cron ${key} ${path} → ${r.status}`, (await r.text()).slice(0, 300));
      }
    });
  },
};
