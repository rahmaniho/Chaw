// Independent, dependency-free theme engine. It only reads/writes appearance preferences;
// application data, the local database, and all other LocalStorage keys are preserved.
export const THEME_ID = 'apple-crystal-glass';
export const DEFAULT_THEME = 'apple-crystal-glass';
export const THEME_STORAGE_KEY = 'chaw_theme';
export const THEME_DEFINITIONS = Object.freeze({
  espresso: Object.freeze({ id: 'espresso', name: 'Espresso and Cream', persianName: 'اسپرسو و کرم', category: 'Classic', appearance: 'Light' }),
  [THEME_ID]: Object.freeze({ id: THEME_ID, name: 'Apple Crystal Glass', persianName: 'شیشه‌ای کریستالی سه‌بعدی', category: 'Premium / Glass', appearance: 'Light' })
});
const validThemes = new Set(Object.keys(THEME_DEFINITIONS));
let activeTheme = null;
let committedTheme = null;
let previewOrigin = null;

function storedTheme() {
  try {
    const value = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
    return validThemes.has(value) ? value : null;
  } catch (_) { return null; }
}
function normalizeTheme(theme) { return validThemes.has(theme) ? theme : DEFAULT_THEME; }

/** The active theme, including a temporary global preview. */
export function getTheme() { return activeTheme || storedTheme() || DEFAULT_THEME; }
/** The last committed theme, excluding an uncommitted preview. */
export function getCommittedTheme() { return committedTheme || storedTheme() || DEFAULT_THEME; }
/** Server/local settings are the fallback for a new browser; an explicit browser preference wins. */
export function resolveTheme(serverTheme) {
  return storedTheme() || normalizeTheme(serverTheme);
}
export function themeDefinition(theme) { return THEME_DEFINITIONS[normalizeTheme(theme)]; }
export function isThemePreviewing() { return previewOrigin !== null; }

export function applyTheme(theme, { persist = false, preview = false } = {}) {
  const id = normalizeTheme(theme);
  activeTheme = id;
  if (!preview) committedTheme = id;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('apple-crystal-glass', id === THEME_ID);
    root.dataset.theme = id;
    root.dataset.themeAppearance = THEME_DEFINITIONS[id].appearance.toLowerCase();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = id === THEME_ID ? '#DCE9FA' : '#2b1a12';
    if (typeof CustomEvent !== 'undefined') document.dispatchEvent(new CustomEvent('chaw:theme-change', { detail: { theme: id, preview } }));
  }
  if (persist) {
    try { globalThis.localStorage?.setItem(THEME_STORAGE_KEY, id); } catch (_) { /* A private browsing context can disable preference storage. */ }
  }
  return id;
}

/** Apply a temporary preview to the whole shell without writing either preference store. */
export function previewTheme(theme) {
  const id = normalizeTheme(theme);
  if (previewOrigin !== null && id === previewOrigin) {
    previewOrigin = null;
    return applyTheme(id);
  }
  if (previewOrigin === null && id !== getTheme()) previewOrigin = getTheme();
  return applyTheme(id, { preview: true });
}

/** Restore the theme that was active before the current preview, if any. */
export function restoreThemePreview() {
  if (previewOrigin === null) return getTheme();
  const previous = previewOrigin;
  previewOrigin = null;
  return applyTheme(previous);
}

/** Commit only after the settings request succeeds. */
export function commitTheme(theme) {
  previewOrigin = null;
  return applyTheme(theme, { persist: true });
}

/** Cache a server/local setting for boot and offline use without overwriting an explicit preference. */
export function syncTheme(serverTheme) {
  const hadPreference = Boolean(storedTheme());
  const id = resolveTheme(serverTheme);
  applyTheme(id, { persist: !hadPreference });
  return id;
}
