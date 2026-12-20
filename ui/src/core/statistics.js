import { createStore } from './store.js';
import { HISTORY_ENABLED_KEY, watchStorage } from './keys.js';
import '../../../lib/sites.js';
import '../../../lib/thumbnails.js';
export const PREVIEW_LIMITS = globalThis.MediaLatchThumbnails.CACHE_LIMITS;

// Group only the view: the worker keeps its individual site counters and deduplication ledger.
const BOORU = new Set(globalThis.MediaLatchSites.SITES.filter(site => site.booru).map(site => site.id));
const sum = (a, b) => Object.fromEntries(Object.keys(a).map(k => [k, typeof a[k] === 'number' ? a[k] + b[k] : sum(a[k], b[k])]));
function bucketsOf(res) {
  const buckets = {};
  for (const [site, stats] of Object.entries(res?.sites && typeof res.sites === 'object' ? res.sites : {})) {
    if (!stats || !Number.isFinite(stats.total)) continue;
    const id = BOORU.has(site) ? 'booru' : site;
    buckets[id] = buckets[id] ? sum(buckets[id], stats) : stats;
  }
  return buckets;
}

/** The sites with the most saved files, from the per-site buckets the worker already keeps (no new counter): [{ id, saved }],
 * at most `limit`, only sites with a saved file, ties in label order of the ids. */
export function topSites(sites, limit = 5) {
  return Object.entries(sites || {}).map(([id, s]) => ({ id, saved: Number.isFinite(s?.success) ? s.success : 0 }))
    .filter(row => row.saved > 0).sort((a, b) => b.saved - a.saved || a.id.localeCompare(b.id)).slice(0, limit);
}

export function createStatistics({ chrome }) {
  // `site` is only the view: 'all' or a key of `sites`. It is never persisted and no refresh, theme or language change resets it.
  const store = createStore({ enabled: false, prefReady: false, status: 'loading', stats: null, activity: null, sites: {}, site: 'all', imported: 0, error: '', saving: false, clearing: false, cleared: false, transferBusy:false, transferError:'', transferStatus:'', pendingRestore:/** @type {{kind:string,text:string,count:number}|null} */(null) });
  let disposed = false, revision = 0, loading = false, dirty = false;
  const set = values => { if (!disposed) store.setState(values); };
  async function load() {
    if (disposed) return;
    if (loading) { dirty = true; return; }
    loading = true;
    do {
      dirty = false;
      try {
        const res = await chrome.runtime.sendMessage({ action: 'STATISTICS_LIST' });
        if (!res?.success || !res.stats || !Number.isFinite(res.stats.total)) throw new Error('STATS');
        set({ stats: res.stats, activity: res.activity ?? null, sites: bucketsOf(res), imported: res.imported || 0, status: 'ready', error: /^statistics[.]pref/.test(store.getState().error) || store.getState().error === 'statistics.clearFailed' ? store.getState().error : '' });
      } catch (_) { set({ status: store.getState().stats ? 'ready' : 'error', error: 'statistics.loadFailed' }); }
    } while (dirty && !disposed);
    loading = false;
  }
  const changed = (message, sender) => {
    if (message?.action === 'STATISTICS_CHANGED' && sender?.id && sender.id === chrome.runtime.id &&
        sender.tab === undefined && sender.url === chrome.runtime.getURL('background.js')) void load();
  };
  chrome.runtime.onMessage?.addListener(changed);
  const unwatch = watchStorage(chrome, (changes, area) => {
    if (area === 'local' && changes[HISTORY_ENABLED_KEY]) { revision++; set({ enabled: changes[HISTORY_ENABLED_KEY].newValue === true, error: '' }); }
  });
  const ready = (async () => {
    const initial = revision;
    try { const prefs = await chrome.storage.local.get({ [HISTORY_ENABLED_KEY]: false }); if (initial === revision) set({ enabled: prefs[HISTORY_ENABLED_KEY] === true }); }
    catch (_) { if (initial === revision) set({ error: 'statistics.prefReadFailed' }); }
    set({ prefReady: true });
    await load();
  })();
  async function transfer(action, kind, text) {
    if (disposed || store.getState().transferBusy) return;
    set({transferBusy:true,transferError:'',transferStatus:''});
    try {
      const response=await chrome.runtime.sendMessage({action,kind,...(text===undefined?{}:{text})});
      if (!response?.success) throw Error(response?.error || 'BACKUP_STORAGE');
      return response;
    } catch(error) { set({transferError:error.message==='BACKUP_ACTIVE'?'data.active':error.message==='BACKUP_INVALID'?'data.invalid':error.message==='BACKUP_TOO_LARGE'?'data.tooLarge':'data.failed'}); }
    finally { set({transferBusy:false}); }
  }
  return {
    store, ready,
    /** @param {boolean} [clear] @param {number|null} [limit] */
    async cache(clear=false,limit=undefined){
      if(limit!==undefined && !PREVIEW_LIMITS.includes(limit))throw Error('PREVIEW_LIMIT');
      const res=await chrome.runtime.sendMessage({action:limit!==undefined?'PREVIEW_CACHE_LIMIT':clear?'PREVIEW_CACHE_CLEAR':'PREVIEW_CACHE_INFO',...(limit!==undefined?{limit}:{})});
      if(!res?.success || !Number.isSafeInteger(res.count) || res.count<0 || !Number.isSafeInteger(res.bytes) || res.bytes<0)throw Error('PREVIEW_STORAGE');
      return {count:res.count,bytes:res.bytes,originalBytes:res.originalBytes ?? res.bytes,thumbnailBytes:res.thumbnailBytes ?? 0,limit:PREVIEW_LIMITS.includes(res.limit)?res.limit:512};
    },
    async exportData(kind) { return (await transfer('DATA_BACKUP',kind))?.text; },
    async prepareRestore(kind,text) {
      set({pendingRestore:null});
      const response=await transfer('DATA_VALIDATE',kind,text);
      if (response) set({pendingRestore:{kind,text,count:response.count}});
    },
    cancelRestore() { if (!store.getState().transferBusy) set({pendingRestore:null,transferError:'',transferStatus:''}); },
    transferError() { set({transferError:'data.invalid'}); },
    async restoreData() {
      const pending=store.getState().pendingRestore;
      if (!pending) return;
      const response=await transfer('DATA_RESTORE',pending.kind,pending.text);
      if (response) { set({pendingRestore:null,transferStatus:pending.kind==='statistics'?'data.statsRestored':'data.historyRestored'}); await load(); return true; }
      return false;
    },
    selectSite(site) { if (!disposed && (site === 'all' || Object.hasOwn(store.getState().sites, site))) set({ site }); },
    async setEnabled(enabled) {
      const state = store.getState();
      if (!state.prefReady || state.saving || disposed) return;
      const before = revision;
      set({ saving: true, error: '' });
      try { await chrome.storage.local.set({ [HISTORY_ENABLED_KEY]: enabled }); if (revision === before) set({ enabled }); }
      catch (_) { set({ error: 'statistics.prefSaveFailed' }); }
      set({ saving: false });
    },
    async clear() {
      if (disposed || store.getState().clearing) return;
      set({ clearing: true, cleared: false, error: '' });
      try {
        const res = await chrome.runtime.sendMessage({ action: 'STATISTICS_CLEAR' });
        if (!res?.success || !res.stats) throw new Error('CLEAR');
        set({ stats: res.stats, activity: res.activity ?? null, sites: bucketsOf(res), imported: 0, status: 'ready', cleared: true });
      } catch (_) { set({ error: 'statistics.clearFailed' }); }
      set({ clearing: false });
      // A concurrent completion may have arrived while clear was waiting.
      await load();
    },
    dispose() { disposed = true; unwatch(); chrome.runtime.onMessage?.removeListener(changed); },
  };
}
