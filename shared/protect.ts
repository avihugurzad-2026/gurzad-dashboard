// What the owner can put behind the second verification (Settings → הגדרות אבטחה).
// A locked collection is refused by the database itself (RLS: gd_locked() + gd_elevated()) to any session that
// has not verified in the last 15 minutes, is never handed to the AI agents, and is forgotten by the app when the
// verified period ends. "mask_amounts" is display only: money is shown as ₪ ••• until verification.

export type ProtectItem = { key: string; area: 'invest' | 'business' | 'home'; label: string; hint: string; collections: string[] };

export const PROTECT_ITEMS: ProtectItem[] = [
  { key: 'tenant_private', area: 'invest', label: 'ת״ז ופרטים אישיים של שוכרים', hint: 'מספר ת״ז, תאריך לידה ופרטי התעודה', collections: ['tenant_private'] },
  { key: 'tenant_docs', area: 'invest', label: 'מסמכי שוכרים, בטחונות וערבויות', hint: 'צילומי ת״ז, תלושים, ערבים, צ׳קים, ערבות בנקאית', collections: ['tenant_docs'] },
  { key: 'tenants', area: 'invest', label: 'שוכרים', hint: 'שמות, טלפונים ומיילים של השוכרים', collections: ['tenants'] },
  { key: 'leases', area: 'invest', label: 'חוזי שכירות ודמי השכירות בהם', hint: 'תקופות, אופציות, סכומי שכירות, הצמדה ואמצעי תשלום', collections: ['leases'] },
  { key: 'rent_payments', area: 'invest', label: 'תשלומי שכירות', hint: 'מה שולם, מתי וכמה', collections: ['rent_payments'] },
  { key: 'ho_protocols', area: 'invest', label: 'פרוטוקולי מסירה', hint: 'פרוטוקולים מול קבלן ושוכרים, כולל חתימות', collections: ['ho_protocols'] },
  { key: 'invoices', area: 'business', label: 'חשבוניות', hint: 'חשבוניות וסכומים של העסקים', collections: ['invoices'] },
  { key: 'clients', area: 'business', label: 'לקוחות', hint: 'פרטי לקוחות העסקים', collections: ['clients'] },
  { key: 'biz_expenses', area: 'business', label: 'הוצאות העסקים', hint: 'הוצאות וקבלות', collections: ['biz_expenses'] },
  { key: 'meta', area: 'business', label: 'נתוני קמפיינים במטא', hint: 'תקציבים, תוצאות והמלצות הסוכן', collections: ['meta_snapshots', 'meta_agent_logs', 'meta_agent_reviews', 'meta_rec_states', 'meta_ad_accounts'] },
  { key: 'transactions', area: 'home', label: 'תנועות כספיות של הבית', hint: 'הכנסות והוצאות', collections: ['transactions'] },
  { key: 'budgets', area: 'home', label: 'תקציבים', hint: 'תקציבים חודשיים', collections: ['budgets'] },
  { key: 'bills', area: 'home', label: 'חשבונות לתשלום', hint: 'חשבונות ותשלומים קבועים', collections: ['bills'] },
  { key: 'documents', area: 'home', label: 'מסמכי הבית', hint: 'מסמכים ותעודות', collections: ['documents'] },
];

/** Always behind verification, not a choice: they change who can get in. */
export const ALWAYS_PROTECTED = ['הזמנת משתמשים ושינוי הרשאות', 'חיבור וניתוק של שירותים (מטא, גוגל, וואטסאפ)', 'גיבוי ידני לדרייב', 'הוספה והסרה של דרכי אימות'];

export const DEFAULT_LOCKED = ['tenant_private', 'tenant_docs'];

/** locked = collection names (what the database checks). */
export type SecurityPolicy = { locked: string[]; mask_amounts: boolean };
export const DEFAULT_POLICY: SecurityPolicy = { locked: DEFAULT_LOCKED, mask_amounts: false };

/** Item keys → the collections they lock. */
export const lockedCollections = (keys: string[]) => PROTECT_ITEMS.filter((i) => keys.includes(i.key)).flatMap((i) => i.collections);
