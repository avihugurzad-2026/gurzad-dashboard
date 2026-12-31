/** The opening animation lives in index.html (#splash), so it plays before any script arrives.
    This only takes it away once there is a screen to show behind it. */
const SEEN = 'gurzad-splash-seen';
let leaving = false;

function seen() {
  try { const s = sessionStorage.getItem(SEEN) === '1'; sessionStorage.setItem(SEEN, '1'); return s; } catch { return false; }
}

export async function hideSplash() {
  const el = document.getElementById('splash');
  if (!el || leaving) return;
  leaving = true;
  // First open in this session: let the logo finish forming. On a refresh it leaves right away.
  if (!seen() && el.getAnimations) {
    const run = el.getAnimations({ subtree: true }).filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)));
    await Promise.race([Promise.allSettled(run.map((a) => a.finished)), new Promise((r) => setTimeout(r, 2500))]);
  }
  el.classList.add('out');
  setTimeout(() => el.remove(), 450);
}
