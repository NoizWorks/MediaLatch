import { createStore } from './store.js';
import { watchStorage } from './keys.js';
import { isMotionReduced, MOTION_CHANGE } from './motion.js';

export const THEME_KEY = 'uiTheme';
export const THEMES = Object.freeze(/** @type {const} */ (['obsidian', 'sakura', 'dark', 'light']));
export const DEFAULT_THEME = 'obsidian';
export const knownTheme = value => THEMES.includes(value) || ['violet', 'blue', 'red'].includes(value);
export const normalizeTheme = value => value === 'red' ? 'sakura' : THEMES.find(theme => theme === value) ?? DEFAULT_THEME;

/** The preference changes only after a successful write; newer storage events win over older reads/writes. */
export function createTheme({ chrome: chromeApi, document }) {
  let cache;try{cache=document?.defaultView?.localStorage;}catch{}
  let initial=normalizeTheme(undefined);try{initial=normalizeTheme(cache?.getItem('medialatch.uiTheme'));}catch{}
  const store = createStore({ theme: initial, ready: false, saving: false, error: '' });
  let revision = 0;
  let disposed = false;
  let applying = Promise.resolve();
  let transition = null;
  function commitTheme(value, started) {
    if (disposed || revision !== started) return;
    if (document?.documentElement) {
      const root = document.documentElement;
      const changed = root.dataset.theme !== value;
      if (changed) root.dataset.themeChanging = '';
      try {
        root.dataset.theme = value;
        root.classList.toggle('dark', value !== 'light');
        // Commit the palette once; interpolating inherited colors repaints every descendant on each frame.
        if (changed) void root.offsetWidth;
      } finally {
        if (changed) delete root.dataset.themeChanging;
      }
    }
    document?.querySelector?.('link[data-medialatch-favicon]')?.setAttribute('href', value==='sakura'?'./assets/sakura-favicon.svg':`../icons/${value==='obsidian'?'red':value}-32.png`);
    store.setState({ theme: value });
  }
  function apply(theme) {
    if (disposed) return Promise.resolve();
    const value = normalizeTheme(theme), started = revision, root = document?.documentElement;
    try{cache?.setItem('medialatch.uiTheme',value);}catch{}
    const update = () => commitTheme(value, started);
    if (transition) { transition.skipTransition(); transition = null; delete root.dataset.themeTransition; }
    // Crossfade two page snapshots, not hundreds of inherited colors and gradients.
    if (!disposed && store.getState().ready && root && root.dataset.theme !== value && !root.dataset.mediaTransition &&
        document?.startViewTransition && !document.hidden && !isMotionReduced(document)) {
      root.dataset.themeTransition = '';
      try {
        const current = document.startViewTransition(update);
        transition = current;
        current.ready.catch(() => {});
        const done = () => { if (transition === current) { transition = null; delete root.dataset.themeTransition; } };
        current.finished.then(done, done);
        return current.updateCallbackDone.catch(update);
      } catch (_) { transition = null; delete root.dataset.themeTransition; }
    }
    update();
    return Promise.resolve();
  }
  if(document?.documentElement){document.documentElement.dataset.theme=initial;document.documentElement.classList.toggle('dark',initial!=='light');}
  const unwatch = watchStorage(chromeApi, (changes, area) => {
    if (disposed || area !== 'local' || !changes[THEME_KEY]) return;
    revision++;
    applying = apply(changes[THEME_KEY].newValue);
    store.setState({ error: '' });
  });
  const ready = (async () => {
    const started = revision;
    try {
      const saved = await chromeApi.storage.local.get({ [THEME_KEY]: DEFAULT_THEME });
      if (revision === started) { applying = apply(saved[THEME_KEY]); await applying; }
    } catch (_) {
      if (!disposed && revision === started) store.setState({ error: 'theme.readFailed' });
    }
    if (!disposed) store.setState({ ready: true });
  })();
  async function setTheme(value) {
    if (disposed || !store.getState().ready || store.getState().saving || !THEMES.includes(value)) return false;
    const started = revision;
    store.setState({ saving: true });
    try {
      await chromeApi.storage.local.set({ [THEME_KEY]: value });
      if (revision === started) { revision++; applying = apply(value); }
      await applying;
      if (!disposed) store.setState({ saving: false, error: '' });
      return true;
    } catch (_) {
      if (!disposed) store.setState({ saving: false, error: 'theme.saveFailed' });
      return false;
    }
  }
  const stopMotion = () => { if (isMotionReduced(document)) transition?.skipTransition(); };
  document?.addEventListener?.(MOTION_CHANGE, stopMotion);
  return { store, ready, setTheme, dispose() {
    disposed = true;
    transition?.skipTransition();
    transition = null;
    if (document?.documentElement) delete document.documentElement.dataset.themeTransition;
    document?.removeEventListener?.(MOTION_CHANGE, stopMotion);
    unwatch();
  } };
}
