const ALLOWED_EMBED_HOSTS = new Set([
  'prthachnu999.github.io',
  'localhost',
  '127.0.0.1',
]);

function isEditableOrSelectableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], .allow-select'
    )
  );
}

export function initSiteGuard(appName: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // 1. Frame-origin guard: allow self & trusted Pinora <-> Studio OS origins only
  try {
    if (window.self !== window.top) {
      const ref = document.referrer;
      if (ref) {
        const refHost = new URL(ref).hostname.toLowerCase();
        const curHost = window.location.hostname.toLowerCase();
        if (refHost !== curHost && !ALLOWED_EMBED_HOSTS.has(refHost)) {
          window.top?.location.replace(window.location.href);
        }
      }
    }
  } catch {
    // Cross-origin frame access denied; keep running safely without crashing
  }

  // 2. Disable right-click context menu on UI chrome (preserve inputs/textareas)
  document.addEventListener(
    'contextmenu',
    (e) => {
      if (isEditableOrSelectableTarget(e.target)) return;
      e.preventDefault();
    },
    { capture: true }
  );

  // 3. Block common view-source / save-page / devtools shortcuts
  document.addEventListener(
    'keydown',
    (e) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      if (key === 'f12') {
        e.preventDefault();
        return;
      }
      if (ctrlOrMeta && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) {
        e.preventDefault();
        return;
      }
      if (ctrlOrMeta && (key === 'u' || key === 's')) {
        e.preventDefault();
        return;
      }
      if (ctrlOrMeta && key === 'c' && !isEditableOrSelectableTarget(e.target)) {
        const sel = window.getSelection()?.toString() || '';
        if (!sel.trim()) {
          e.preventDefault();
        }
      }
    },
    { capture: true }
  );

  // 4. Prevent direct copy scraping from non-editable UI chrome
  document.addEventListener(
    'copy',
    (e) => {
      if (isEditableOrSelectableTarget(e.target)) return;
      e.preventDefault();
    },
    { capture: true }
  );

  // 5. Prevent dragging raw images off the page
  document.addEventListener(
    'dragstart',
    (e) => {
      if (e.target instanceof HTMLImageElement) {
        e.preventDefault();
      }
    },
    { capture: true }
  );

  // 6. Console deterrent notice
  if (import.meta.env.PROD) {
    try {
      console.log(
        `%c⛔ ${appName} — Protected Web App`,
        'color:#ef4444;font-size:18px;font-weight:bold;'
      );
      console.log(
        '%cห้ามคัดลอก ดูดโค้ด หรือดึงข้อมูลอัตโนมัติ (AI/Bot Scraping Disallowed).',
        'color:#a1a1aa;font-size:12px;'
      );
    } catch {
      // Ignore console restrictions
    }
  }
}
