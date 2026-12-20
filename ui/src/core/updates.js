import { createStore } from './store.js';
import { uiLog } from './debuglog.js';

export const RELEASES_URL = 'https://github.com/NoizWorks/MediaLatch/releases';
export const STORE_URL = 'https://chromewebstore.google.com/detail/medialatch/cimghidldpjhhhngdhigddjfpcofhbmh';
export const RELEASES_API = 'https://api.github.com/repos/NoizWorks/MediaLatch/releases?per_page=100';
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CACHE_KEY = 'imageSaverReleaseCheckV3'; // Old endpoint failures must not suppress checks after the repository rename.
const CHANNEL_KEY = 'imageSaverReleaseChannel';
// A server cooldown outlives the page and the channel, so it has its own record: { setAt, until } in epoch ms.
const COOLDOWN_KEY = 'imageSaverReleaseCooldownV1';
export const RATE_LIMIT_FALLBACK_MS = 60 * 1000; // GitHub: wait at least a minute when no header says how long
export const MAX_COOLDOWN_MS = CHECK_INTERVAL_MS; // bound persisted waits to a day; reject implausible timestamps
export const FAILURE_RETRY_MS = 5 * 60 * 1000; // an automatic check after a failed one; a success still caches for a day
const LIMIT_MESSAGE = /^(?:API rate limit exceeded|You have exceeded a secondary rate limit|You have triggered an abuse detection mechanism)/i;
// Error codes of a check and their catalogue keys (lib/i18n.js); the store keeps the key, the page translates it.
const ERRORS = {
  network: 'updates.error.network',
  timeout: 'updates.error.timeout',
  limit: 'updates.error.limit',
  unavailable: 'updates.error.unavailable',
  invalid: 'updates.error.invalid',
};

// Chrome manifest versions have one to four numeric components. Release tags must match the manifest, optionally with v.
export function versionParts(value) {
  if (typeof value !== 'string' || !/^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(value)) return null;
  const parts = value.split('.');
  if (parts.some((p) => Number(p) > 65535 || (p.length > 1 && p[0] === '0'))) return null;
  return Array.from({ length: 4 }, (_, i) => Number(parts[i] || 0));
}

export function isNewer(version, current) {
  const a = versionParts(version), b = versionParts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function cleanRelease(raw, channel) {
  if (!raw || raw.draft !== false || typeof raw.prerelease !== 'boolean' || (channel === 'stable' && raw.prerelease)) return null;
  const tag = raw.tag_name;
  const version = typeof tag === 'string' ? tag.replace(/^v/, '') : '';
  if (!versionParts(version)) return null;
  // Never trust a response-supplied navigation/download URL or render remote Markdown/HTML.
  return { tag_name: tag, version, draft: false, prerelease: raw.prerelease, url: `${RELEASES_URL}/tag/${encodeURIComponent(tag)}` };
}

export function selectRelease(releases, channel) {
  if (!Array.isArray(releases)) throw new Error('invalid');
  let best = null;
  // ponytail: inspect the first 100 published releases; paginate only if the project outgrows that window.
  for (const raw of releases.slice(0, 100)) {
    const next = cleanRelease(raw, channel);
    if (next && (!best || isNewer(next.version, best.version) || (!isNewer(best.version, next.version) && best.prerelease && !next.prerelease))) best = next;
  }
  return best;
}

/** How long a rejected response asks us to wait, in ms; 0 when it is not a rate limit. A generic 403 is not one. */
async function limitWait(response, at) {
  const header = (name) => { try { return response.headers?.get?.(name)?.trim() ?? ''; } catch (_) { return ''; } };
  const seconds = (v) => (/^\d{1,10}$/.test(v) ? Number(v) : 0);
  const valid = (ms) => ms > 0 && ms <= MAX_COOLDOWN_MS;
  // GitHub: honor Retry-After first, then the reset time once the primary allowance is used up.
  const retryAfter = seconds(header('retry-after')) * 1000, exhausted = header('x-ratelimit-remaining') === '0';
  const untilReset = exhausted ? seconds(header('x-ratelimit-reset')) * 1000 - at : 0;
  let limited = response.status === 429 || valid(retryAfter) || exhausted;
  if (!limited && response.status === 403) {
    try { const message = (await response.json())?.message; limited = typeof message === 'string' && LIMIT_MESSAGE.test(message); } catch (_) { /* unreadable body: not a proven limit */ }
  }
  return !limited ? 0 : valid(retryAfter) ? retryAfter : valid(untilReset) ? untilReset : RATE_LIMIT_FALLBACK_MS;
}

/** Page-local controller. Opening the Updates tab checks at most daily; a click bypasses that cache but never an active GitHub cooldown. */
export function createUpdates(deps) {
  const { chrome } = deps;
  const fetchRelease = deps.fetch || globalThis.fetch?.bind(globalThis);
  const now = deps.now || Date.now;
  const setT = deps.setTimeout || globalThis.setTimeout;
  const clearT = deps.clearTimeout || globalThis.clearTimeout;
  const locks = deps.locks || globalThis.navigator?.locks;
  const { version: currentVersion, update_url } = chrome.runtime.getManifest();
  const storeInstall = Boolean(update_url && STORE_URL.endsWith('/' + chrome.runtime.id) && chrome.runtime.requestUpdateCheck);
  const store = createStore({ loaded: false, checking: false, channel: 'stable', currentVersion, release: null, checkedAt: 0, attemptedAt: 0, error: '', notice: '', cooldownUntil: 0 });
  let pending = null, loading = null, disposed = false, controller = null, cooldown = null, cooldownTimer = null;

  // Ignore a stored cooldown after clock rollback, expiry or an implausibly long wait.
  const cooldownEnd = (c) => (Number.isFinite(c?.setAt) && Number.isFinite(c.until) && c.setAt > 0 && c.setAt <= now() && c.until > now() && c.until - c.setAt <= MAX_COOLDOWN_MS ? c.until : 0);
  // Mirror the cooldown into the store and wake at its end, so the page re-enables the check without any request.
  function armCooldown() {
    clearT(cooldownTimer); cooldownTimer = null;
    if (disposed) return;
    const until = cooldownEnd(cooldown);
    if (store.getState().cooldownUntil !== until) store.setState({ cooldownUntil: until });
    if (until) cooldownTimer = setT(armCooldown, until - now());
  }
  const adopt = (stored) => { if (cooldownEnd(stored) > cooldownEnd(cooldown)) cooldown = stored; };

  async function load() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const data = await chrome.storage.local.get({ [CHANNEL_KEY]: 'stable', [CACHE_KEY]: null, [COOLDOWN_KEY]: null });
        const channel = data[CHANNEL_KEY] === 'beta' ? 'beta' : 'stable';
        const cache = data[CACHE_KEY];
        const validTime = (t) => Number.isFinite(t) && t > 0 && t <= now();
        const valid = cache?.channel === channel && validTime(cache.attemptedAt);
        adopt(data[COOLDOWN_KEY]);
        if (!disposed) store.setState({ channel, ...(valid ? {
          release: cleanRelease(cache.release, channel),
          checkedAt: validTime(cache.checkedAt) ? cache.checkedAt : 0,
          attemptedAt: cache.attemptedAt,
          error: Object.hasOwn(ERRORS, cache.error) ? ERRORS[cache.error] : '',
        } : {}) });
        armCooldown();
      } catch (_) {
        if (!disposed) store.setState({ notice: 'updates.notice.read' });
      }
      if (!disposed) store.setState({ loaded: true });
    })();
    return loading;
  }

  async function check(force = false) {
    await load();
    if (disposed) return;
    if (pending) return pending;
    const state = store.getState();
    if (state.checking) return;
    if (cooldownEnd(cooldown)) return;
    if (!force && (state.notice || (state.attemptedAt && now() - state.attemptedAt < (state.error ? FAILURE_RETRY_MS : CHECK_INTERVAL_MS)))) return;
    store.setState({ checking: true, error: '', notice: '' });
    controller = new AbortController();
    const signal = controller.signal;
    pending = (async () => {
      // Another open page may have been limited since this one loaded: ask storage before admitting a request.
      try { adopt((await chrome.storage.local.get({ [COOLDOWN_KEY]: null }))[COOLDOWN_KEY]); } catch (_) { /* unreadable: the in-page cooldown still applies */ }
      if (disposed) return;
      armCooldown();
      if (cooldownEnd(cooldown)) { store.setState({ error: state.error, checking: false }); return; }
      const timer = setT(() => controller?.abort(), 10000);
      let release = state.release, checkedAt = state.checkedAt, error = '', wait = 0;
      try {
        const response = await fetchRelease(RELEASES_API, {
          headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store', signal,
        });
        wait = response.ok || response.status === 403 || response.status === 429 ? await limitWait(response, now()) : 0;
        if (!response.ok) {
          throw new Error(wait ? 'limit' : 'unavailable');
        }
        let releases;
        try { releases = await response.json(); } catch (_) { throw new Error('invalid'); }
        release = selectRelease(releases, state.channel);
        checkedAt = now();
      } catch (e) {
        error = signal.aborted ? 'timeout' : (Object.hasOwn(ERRORS, e?.message) ? e.message : 'network');
      } finally { clearT(timer); }
      if (disposed) return;
      const at = now(), cache = { channel: state.channel, attemptedAt: at, checkedAt, release, error };
      if (wait) adopt({ setAt: at, until: at + wait });
      let notice = '';
      const save = async () => {
        if (disposed) return;
        if (wait) adopt((await chrome.storage.local.get({ [COOLDOWN_KEY]: null }))[COOLDOWN_KEY]);
        if (disposed) return;
        await chrome.storage.local.set({ [CACHE_KEY]: cache, ...(wait && { [COOLDOWN_KEY]: cooldown }) });
      };
      try {
        // Same-origin pages serialize the cooldown read/merge/write, so a late response cannot shorten it.
        if (wait && locks?.request) await locks.request(COOLDOWN_KEY, { signal }, save);
        // shortcut: without Web Locks the merge is best effort; require locking before supporting such browsers.
        else await save();
      } catch (_) { notice = 'updates.notice.cache'; }
      uiLog('updates', 'check', error ? 'failed' : 'ok', error ? String(error).toUpperCase() : undefined, { channel: state.channel, cached: notice === '' });
      if (!disposed) { armCooldown(); store.setState({ ...cache, error: ERRORS[error] || '', notice, checking: false }); }
    })();
    try { await pending; } finally { pending = null; controller = null; }
  }

  // Only an explicit click asks Chrome. A GitHub cooldown must not block the browser's own update service.
  async function checkStore() {
    if (!storeInstall || disposed || store.getState().storeStatus === 'updates.badge.checking') return;
    store.setState({ storeStatus: 'updates.badge.checking', storeVersion: '' });
    let storeStatus = 'updates.badge.error', storeVersion = '';
    try {
      const { status, version } = await chrome.runtime.requestUpdateCheck();
      if (status === 'update_available' && isNewer(version, currentVersion)) {
        storeVersion = version;
        storeStatus = 'updates.store.available';
      } else if (status === 'no_update') storeStatus = 'updates.store.none';
      else if (status === 'throttled') storeStatus = 'updates.store.throttled';
    } catch { /* Browser update service unavailable. */ }
    if (!disposed) store.setState({ storeStatus, storeVersion });
  }

  async function setChannel(channel) {
    if (disposed || pending || store.getState().checking || !['stable', 'beta'].includes(channel) || channel === store.getState().channel) return;
    store.setState({ checking: true });
    try { await chrome.storage.local.set({ [CHANNEL_KEY]: channel }); } catch (_) {
      if (!disposed) store.setState({ checking: false, notice: 'updates.notice.channel' });
      uiLog('updates', 'channel', 'failed', 'STORAGE_WRITE', { channel });
      return;
    }
    if (disposed) return;
    uiLog('updates', 'channel', 'ok', undefined, { channel });
    store.setState({ channel, release: null, checkedAt: 0, attemptedAt: 0, error: '', notice: '', checking: false });
    await check(true);
  }

  return { store, load, check, storeInstall, checkStore, setChannel, dispose() { disposed = true; controller?.abort(); clearT(cooldownTimer); cooldownTimer = null; } };
}
