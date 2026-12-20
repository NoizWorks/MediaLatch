import { watchStorage } from './keys.js';
import { createStore } from './store.js';

const KEY = 'uiMotion';
const CACHE_KEY = 'medialatch.uiMotion';
const QUERY = '(prefers-reduced-motion: reduce)';
const mode = value => value === 'full' || value === 'reduced' ? value : undefined;
export const MOTION_CHANGE = 'medialatch-motion-change';

export function isMotionReduced(doc = document) {
  const value = mode(doc.documentElement.dataset.motion);
  return value ? value === 'reduced' : !!doc.defaultView?.matchMedia?.(QUERY)?.matches;
}

export function createMotion({ chrome, document: doc }) {
  const root = doc.documentElement, win = doc.defaultView;
  const system = win?.matchMedia?.(QUERY);
  const local = chrome?.storage?.local;
  let cache;
  try { cache = win?.localStorage; } catch { /* Storage can be blocked in embedded frames. */ }
  const store = createStore({ checked: !isMotionReduced(doc), saving: false, error: false });
  let revision = 0, disposed = false;

  function reflect() {
    if (system?.matches) root.dataset.systemMotion = 'reduced';
    else delete root.dataset.systemMotion;
    const checked = !isMotionReduced(doc);
    if (store.getState().checked === checked) return;
    store.setState({ checked });
    doc.dispatchEvent(new win.Event(MOTION_CHANGE));
    if (!checked) doc.getAnimations?.().forEach(animation => animation.cancel());
  }

  function apply(value) {
    if (value) root.dataset.motion = value;
    else delete root.dataset.motion;
    reflect();
  }

  function mirror(value) {
    if (value) cache?.setItem(CACHE_KEY, value);
    else cache?.removeItem(CACHE_KEY);
  }

  function sync(value) {
    apply(value);
    try { mirror(value); } catch { /* Chrome storage remains authoritative. */ }
  }

  try { apply(mode(cache?.getItem(CACHE_KEY)) ?? mode(root.dataset.motion)); }
  catch { reflect(); }
  system?.addEventListener?.('change', reflect);

  const unwatch = watchStorage(chrome, (changes, area) => {
    if (area !== 'local' || !changes[KEY]) return;
    revision++;
    sync(mode(changes[KEY].newValue));
  });
  const onStorage = event => {
    if (event.key === CACHE_KEY) apply(mode(event.newValue));
  };
  if (!local) win?.addEventListener('storage', onStorage);

  const ready = (async () => {
    if (!local?.get) return;
    const started = revision;
    try {
      const saved = mode((await local.get([KEY]))?.[KEY]);
      if (!disposed && revision === started) sync(saved);
    } catch { /* Keep the first-paint preference if Chrome storage is unavailable. */ }
  })();

  async function setChecked(checked) {
    if (disposed || store.getState().saving) return;
    const value = checked ? 'full' : 'reduced';
    const started = ++revision;
    store.setState({ saving: true, error: false });
    try {
      if (local?.set) await local.set({ [KEY]: value });
      else mirror(value);
      if (!disposed && revision === started) sync(value);
    } catch {
      if (!disposed) store.setState({ error: true });
    } finally {
      if (!disposed) store.setState({ saving: false });
    }
  }

  return { store, ready, setChecked, dispose() {
    disposed = true;
    system?.removeEventListener?.('change', reflect);
    if (!local) win?.removeEventListener('storage', onStorage);
    unwatch();
  } };
}
