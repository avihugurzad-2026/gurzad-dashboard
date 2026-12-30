import { useEffect, useState } from 'react';
import { DEMO } from './config';
import { ls } from './safeStorage';
import { supabase } from './supabase';

/** Which card sits in each of the overview's three places. Kept per person on their login (user_metadata),
    so it follows them to every device; this device keeps a copy so the screen opens right at once. */
const KEY = 'gurzad-home-cards';
const META = 'gd_home_cards'; // the Supabase project is shared: everything of ours carries gd_
const valid = (v: unknown): (string | null)[] | null => (Array.isArray(v) && v.length === 3 ? v.map((x) => (typeof x === 'string' ? x : null)) : null);
const local = (id: string) => { try { return valid(JSON.parse(ls.get(`${KEY}:${id}`) || 'null')); } catch { return null; } };

export function useHomeCards(userId = '', onError?: (e: unknown) => void) {
  const [cards, setCards] = useState<(string | null)[]>(() => local(userId) ?? [null, null, null]);
  useEffect(() => {
    if (DEMO || !supabase || !userId) return;
    let on = true;
    void supabase.auth.getUser().then(({ data }) => {
      const v = valid(data.user?.user_metadata?.[META]);
      if (on && v) { setCards(v); ls.set(`${KEY}:${userId}`, JSON.stringify(v)); }
    }).catch(() => 0);
    return () => { on = false; };
  }, [userId]);
  const save = (next: (string | null)[]) => {
    setCards(next);
    ls.set(`${KEY}:${userId}`, JSON.stringify(next));
    if (!DEMO && supabase) void supabase.auth.updateUser({ data: { [META]: next } }).then(({ error }) => { if (error) onError?.(error); }, onError);
  };
  return [cards, save] as const;
}
