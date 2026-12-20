import { createStore } from './store.js';
import { watchStorage } from './keys.js';

export const SUPPORT_KEY = 'projectSupportV1';
export const SUPPORT_DAYS = 7;
export const SUPPORT_COOLDOWN = 90 * 86400000;
export const PROJECT_SUPPORT_LINKS = Object.freeze({ boosty: 'https://boosty.to/fs0x1337', donationalerts: 'https://dalink.to/fs0x1337', cloudtips: 'https://pay.cloudtips.ru/p/da0d3dbe' });
const clean = value => ({
  days: Number.isInteger(value?.days) ? Math.min(SUPPORT_DAYS, Math.max(0, value.days)) : 0,
  day: /^\d{4}-\d{2}-\d{2}$/.test(value?.day) ? value.day : '',
  lastShown: Number.isSafeInteger(value?.lastShown) && value.lastShown > 0 ? value.lastShown : 0,
  disabled: value?.disabled === true,
});
const due = (record, now) => !record.disabled && record.days >= SUPPORT_DAYS && (!record.lastShown || now - record.lastShown >= SUPPORT_COOLDOWN);

/** A promotion never competes with an operational transfer or a queue loading/error state. */
export const supportQueueQuiet = state => state?.status === 'ready' && !state.jobs.some(job => !['complete', 'failed', 'cancelled'].includes(job.state));

/** Coarse, local-only usage: one count per UTC day, capped at seven; no sites, files or activity history. */
export function createSupportReminder({ chrome, locks, now = Date.now }) {
  const store = createStore({ visible: false });
  let record = null, visitedDay = '', claimedAt = 0, dismissed = false, disposed = false, failed = false;
  let tail = Promise.resolve();
  // The native same-origin lock covers Popup and full-page claims; the local queue also supports isolated DOM tests.
  async function serial(action) {
    const previous = tail;
    let release;
    tail = new Promise(resolve => { release = resolve; });
    await previous;
    try { return locks?.request ? await locks.request('medialatch-project-support', action) : await action(); }
    finally { release(); }
  }
  const read = async () => clean((await chrome.storage.local.get({ [SUPPORT_KEY]: null }))[SUPPORT_KEY]);
  const unwatch = watchStorage(chrome, (changes, area) => {
    if (area !== 'local' || !changes[SUPPORT_KEY]) return;
    record = clean(changes[SUPPORT_KEY].newValue);
    if (record.disabled || (claimedAt && record.lastShown !== claimedAt)) hide();
  });
  function hide() {
    if (claimedAt || store.getState().visible) dismissed = true;
    store.setState({ visible: false });
  }
  async function visit(allow) {
    if (disposed || dismissed || failed || record?.disabled) return;
    const today = new Date(now()).toISOString().slice(0, 10);
    if (record && visitedDay === today && (claimedAt || !allow || !due(record, now()))) return;
    try {
      await serial(async () => {
        if (disposed || dismissed || failed || record?.disabled) return;
        const stamp = now(), day = new Date(stamp).toISOString().slice(0, 10);
        if (visitedDay === day && record && (claimedAt || !allow || !due(record, stamp))) return;
        const next = await read();
        if (disposed) return;
        let changed = false;
        if (!next.disabled && next.days < SUPPORT_DAYS && day > next.day) {
          next.days++; next.day = day; changed = true;
        }
        const show = allow && !dismissed && !claimedAt && due(next, stamp);
        if (show) { next.lastShown = stamp; claimedAt = stamp; changed = true; }
        // Persist the claim before drawing anything: reopening either surface cannot repeat the notice.
        if (changed) await chrome.storage.local.set({ [SUPPORT_KEY]: next });
        record = next; visitedDay = day;
        if (!disposed && !dismissed && show) store.setState({ visible: true });
      });
    } catch { failed = true; hide(); } // If cadence cannot be saved, skip the promotion for this page.
  }
  async function dismiss(permanent = false) {
    hide();
    try {
      await serial(async () => {
        if (disposed) return;
        const next = await read();
        next.disabled ||= permanent;
        next.lastShown = Math.max(next.lastShown, now());
        await chrome.storage.local.set({ [SUPPORT_KEY]: next });
        record = next;
      });
      return true;
    } catch { failed = true; return false; }
  }
  return { store, visit, hide, dismiss, dispose() { disposed = true; unwatch(); } };
}
