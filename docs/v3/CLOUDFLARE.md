# העתק בקלאודפלייר (Workers)

Vercel נשאר הפרודקשן. זה עותק מקביל של אותה אפליקציה על Cloudflare Workers, עד שאביהו מאשר מעבר.

## מה יש
- `wrangler.jsonc` בשורש: Worker בשם `gurzad-dashboard`, נכסים סטטיים מ-`dist/` (SPA), `nodejs_compat`.
- `cloudflare/worker.ts`: נתיבי `/api/*` מריצים את אותן פונקציות Vercel מ-`api/` (בלי שינוי בקוד שלהן) דרך `cloudflare/vercel-adapter.ts`. שאר הנתיבים מוגשים מ-`dist/` עם אותן כותרות אבטחה כמו ב-`vercel.json`.
- תחליפים (alias ב-wrangler) לספריות שלא רצות ב-Workers:
  - `web-push` → `cloudflare/shims/web-push.ts` (VAPID + aes128gcm על WebCrypto; נבדק מול המפענח של web-push).
  - `sharp` → `cloudflare/shims/sharp.ts` (Cloudflare Images binding; אם נכשל, נשמר הקובץ המקורי).
  - `@vercel/functions` (waitUntil) → `ctx.waitUntil`.
  - `node:dns/promises` → DNS-over-HTTPS (לבדיקות SSRF).
- קרונים: טריגר אחד `*/10 3-11 * * *` (UTC). `worker.ts` ממפה את הדקה לאותן משימות כמו ב-`vercel.json`.
  **כל עוד `CRONS_ENABLED` אינו `"1"` הקרונים רק כותבים ללוג מה היו מריצים**, כדי שדוח הבוקר בוואטסאפ והתזכורות לא יישלחו פעמיים.

## לא משתנה
Supabase (`gurzad-all-in-one`, טבלאות `gd_`), Resend, Gemini, Kapso. ה-webhook של Kapso, ה-redirect של Google OAuth ו-pg_cron של התזכורות ממשיכים להצביע לוורסל עד המעבר.

## משתני סביבה
- בזמן build (Workers Builds → Build variables): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
- בזמן ריצה (Secrets, אותם שמות כמו בוורסל): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `MAIL_FROM`, `OWNER_EMAIL`, `APP_URL`, `CRON_SECRET`, `REMINDERS_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_IMAGE_MODEL`, `KAPSO_API_KEY`, `KAPSO_PHONE_NUMBER_ID`, `KAPSO_WABA_ID`, `KAPSO_WEBHOOK_SECRET`, `MFA_SECRET_KEY`, `KAPSO_REPORT_TEMPLATE`, `WHATSAPP_ALLOWED_NUMBERS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_KEY`, `CALENDAR_TOKEN_KEY`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `INTEGRATIONS_KEY`, `META_*`.
- **מפתחות הצפנה (`GOOGLE_TOKEN_KEY`, `CALENDAR_TOKEN_KEY`, `INTEGRATIONS_KEY`) חייבים להיות זהים לוורסל**, אחרת לא ניתן לפענח טוקנים שכבר שמורים ב-Supabase.

## פיתוח ופריסה
```
npm run build && npx wrangler dev          # מקומי, http://localhost:8787
npm run build && npx wrangler deploy       # פריסה (או Workers Builds מהענף)
```
בדיקת קרון מקומית: `curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=*/10+3-11+*+*+*&time=<ms>"`.

## לפני מעבר (דורש אישור אביהו)
1. `CRONS_ENABLED=1` בקלאודפלייר, ובאותו רגע להסיר את `crons` מ-`vercel.json`.
2. Kapso webhook → `https://<host>/api/whatsapp-webhook` (כפתור "חבר webhook" בהגדרות → חיבורים).
3. Google OAuth: להוסיף redirect URI של הכתובת החדשה (אפשר לצד הישן).
4. pg_cron של התזכורות ב-Supabase → הכתובת החדשה.
5. `APP_URL` לכתובת החדשה.

## מגבלות ידועות
- תוכנית Free של Workers: 10ms CPU לבקשה. סוכן ה-AI, חימום מטא ועיבוד תמונות כנראה יחרגו; צפויה צורך בתוכנית Workers Paid ($5 לחודש).
- `waitUntil` ב-Workers מוגבל ל-30 שניות אחרי התשובה (בוורסל עד 300). חימום מטא ידני עלול להיחתך; בקרון זה רץ ישירות.

## Switchover (2026-11-30, approved by avihu)
- Cloudflare is now the live host for scheduled jobs (`CRONS_ENABLED=1`); `vercel.json` has no crons any more.
- Workers Builds deploys from `main`. Vercel keeps deploying `main` as a standby copy.
- WhatsApp: pressing "חבר" in Settings on a host registers the Kapso webhook there and removes the registrations on every other host, so only one host answers.
- Rollback: set `CRONS_ENABLED` to `"0"`, restore the `crons` block in `vercel.json`, press "חבר" on the Vercel URL, and point the `gd_wa_reminders` pg_cron job back at Vercel.
