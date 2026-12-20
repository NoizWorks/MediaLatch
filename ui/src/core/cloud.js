// Storage destinations as a controller: this PC, Google Drive and Yandex Disk. The worker owns accounts, credentials and the destination preference;
// this controller only asks it (CLOUD_*) and shows the sanitized answer. It never holds a credential: an access token passes through connectToken()
// once, from the page's own input to the worker, and is not kept, logged, shown or put in a message the pages can read back.
// Choosing the destination is immediate (unlike the Saving / Embed drafts) and affects NEW saves only; it never touches those drafts.
import { createStore } from './store.js';
import { uiLog } from './debuglog.js';
import { watchStorage } from './keys.js';
import { I18n } from './i18n.js';
import '../../../lib/cloud_destination.js';

export const CLOUD_PROVIDERS = Object.freeze(['google_drive', 'yandex_disk', 'mega', 'telegram']);
export const BACKENDS = Object.freeze(['local', ...globalThis.MediaLatchCloud.SAVE_PROVIDERS]);
export const { TELEGRAM_PINS_KEY, telegramPins } = globalThis.MediaLatchCloud;
export const channelAvatar = value => typeof value==='string' && value.length<=88000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)?value:'';
export const telegramChannels = value => Array.isArray(value)?value.filter(c=>c && /^-(?:100[0-9]{3,16}|[1-9][0-9]{12,15})$/.test(c.id) && typeof c.label==='string').map(c=>({id:c.id,label:c.label.slice(0,128),...typeof c.username==='string' && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(c.username)?{username:c.username}:{},...channelAvatar(c.avatar)?{avatar:c.avatar}:{}})):[];
const KNOWN = new Set(['CLOUD_MFA_REQUIRED','CLOUD_LOGIN_INVALID','CLOUD_TELEGRAM_API_INVALID','CLOUD_TELEGRAM_PHONE_INVALID','CLOUD_TELEGRAM_PHONE_UNSUPPORTED','CLOUD_TELEGRAM_PHONE_RELOAD','CLOUD_TELEGRAM_CODE_EXPIRED','CLOUD_CHANNEL_INVALID','CLOUD_CHANNEL_IS_BOT','CLOUD_CHANNEL_DENIED','CLOUD_CHANNEL_LIMIT','CLOUD_FILE_TOO_LARGE','CLOUD_MEDIA_REJECTED','CLOUD_NOT_CONFIGURED', 'CLOUD_NOT_CONNECTED', 'CLOUD_RECONNECT_REQUIRED', 'CLOUD_ACCOUNT_CHANGED', 'CLOUD_AUTH_FAILED', 'CLOUD_QUOTA', 'CLOUD_RATE_LIMIT',
  'CLOUD_TELEGRAM_DISCONNECT_FAILED', 'CLOUD_UNAVAILABLE', 'CLOUD_PROTOCOL', 'CLOUD_BUSY', 'CLOUD_CONNECT_FAILED', 'CLOUD_CONNECT_CANCELLED', 'CLOUD_CONNECT_TIMEOUT', 'CLOUD_TOKEN_INVALID', 'CLOUD_TOKEN_API_KEY', 'STORAGE_FAILED', 'FORBIDDEN']);
/** A worker answer as a catalogue message; an unknown code is the generic one, never raw text. */
const failure = (code) => ({ key: 'cloud.error.' + (KNOWN.has(code) ? code : 'CLOUD_FAILED') });
const idle = () => CLOUD_PROVIDERS.map((id) => ({ id, oauth: false, state: 'disconnected', method: '', label: '' }));

/** How long a read capacity number counts as fresh. The worker (worker/cloud_accounts.js) applies the same window; a test pins them equal. */
export const CAPACITY_FRESH_MS = 300000;
const CAPACITY_STATES = new Set(['ok', 'unlimited', 'unknown', 'denied', 'unavailable']);
const bytes = (v) => Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0);
/** The worker's advisory capacity of one connected account, reduced to a known state, byte counts and the read time. Malformed is unknown, never zero or unlimited. */
function cleanCapacity(c) {
  if (!c || typeof c !== 'object' || !Number.isSafeInteger(c.at) || c.at <= 0) return undefined;
  const state = CAPACITY_STATES.has(c.state) ? c.state : 'unknown';
  const failed = c.failed === 'unavailable' ? { failed: 'unavailable' } : {};
  return state === 'ok' && bytes(c.used) && bytes(c.total) ? { state, at: c.at, used: c.used, total: c.total, ...failed }
    : { state: state === 'ok' ? 'unknown' : state, at: c.at, ...failed };
}
/** Free bytes (never negative) and the used share 0..1 of an `ok` capacity; null for every other state. */
export function capacityFigures(c) {
  if (c?.state !== 'ok') return null;
  return { free: Math.max(0, c.total - c.used), total: c.total, ratio: c.total > 0 ? Math.min(1, c.used / c.total) : 1 };
}
const CAPACITY_UNITS = { en: ['B', 'KB', 'MB', 'GB', 'TB', 'PB'], ru: ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ', 'ПБ'] };
/** Account capacity as the providers' own pages count it: 1024 steps (a 5 TiB Google plan reads "5 TB"), at most two decimals, no forced trailing zeros, the unit chosen per value so a
 *  small positive amount is never rounded to a false zero. Files, downloads and statistics keep present.js formatBytes (decimal); only capacity uses this. */
export function formatCapacity(n, lang = 'en') {
  const units = CAPACITY_UNITS[lang === 'ru' ? 'ru' : 'en'], round = (v) => Math.round(v * 100) / 100;
  let index = 0, value = n;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
  // 1023.999 of a unit rounds to 1024: that is the next unit's 1.
  if (round(value) >= 1024 && index < units.length - 1) { value /= 1024; index++; }
  return round(value).toLocaleString(I18n.locale(lang), { minimumFractionDigits: 0, maximumFractionDigits: 2, useGrouping: false }) + ' ' + units[index];
}
/** The exact byte count in the language's own digit grouping, for the explanation of the unit convention. */
export const capacityExact = (n, lang = 'en') => n.toLocaleString(I18n.locale(lang)) + ' ' + CAPACITY_UNITS[lang === 'ru' ? 'ru' : 'en'][0];
/** A number is shown as fresh only while it is inside the window. */
export const capacityFresh = (c, now = Date.now()) => Boolean(c) && now - c.at >= 0 && now - c.at < CAPACITY_FRESH_MS;

/** Both quota views show the same last successful figures and explain stale or failed reads. */
export function capacityView(cap, { checking, failedFor }) {
  const figures = capacityFigures(cap);
  const failed = cap?.failed === 'unavailable' || failedFor === (cap?.at ?? null);
  const stale = figures && !capacityFresh(cap);
  const note = figures ? failed ? 'failedKept' : stale ? 'stale' : '' : '';
  const status = figures ? stale ? 'stale' : 'ok' : checking ? 'checking' : failed ? 'unavailable' : cap?.state ?? 'missing';
  return { figures, note, status };
}

/**
 * @param {{ chrome: any }} deps
 */
export function createCloud({ chrome }) {
  const store = createStore({ status: 'loading', backend: 'local', providers: idle(), busy: '', busyAction: '', error: /** @type {{key:string} | null} */ (null), telegramLogoutUnconfirmed:false, capacityBusy: {}, capacityFailedFor: {}, infoAsked: {}, channelsBusy:false });
  let disposed = false, revision = 0, operation = 0, reading = null, again = false;
  const lifetime=new AbortController();
  let actionController=null;

  /** Applies a status answer unless a newer read has started. */
  function apply(answer, started) {
    if (disposed || (started !== undefined && started !== revision)) return;
    const providers = Array.isArray(answer.providers) ? answer.providers.filter((p) => CLOUD_PROVIDERS.includes(p?.id)).map((p) => ({
      id: p.id, oauth: p.oauth === true, state: ['not_configured', 'disconnected', 'connecting', 'connected', 'reconnect'].includes(p.state) ? p.state : 'disconnected',
      method: ['token','oauth','session'].includes(p.method) ? p.method : '', label: typeof p.label === 'string' ? p.label.slice(0, p.id === 'yandex_disk' || p.id === 'mega' ? 254 : 120) : '',
      ...(p.id==='telegram'?{channel:typeof p.channel==='string'?p.channel:'',delivery:p.delivery==='media'?'media':'document',channels:telegramChannels(p.channels)}:{}),
      ...(p.state === 'connected' && cleanCapacity(p.capacity) ? { capacity: cleanCapacity(p.capacity) } : {}) })) : idle();
    store.setState({ status: answer.unavailable ? 'error' : 'ready', backend: BACKENDS.includes(answer.backend) ? answer.backend : 'local', providers: CLOUD_PROVIDERS.map((id) => providers.find((p) => p.id === id) || idle().find((p) => p.id === id)) });
  }
  async function ask(message, signal = lifetime.signal) {
    let timer,onAbort;
    try {
      if(signal.aborted)throw Error('CLOUD_CONNECT_CANCELLED');
      const answer = await Promise.race([chrome.runtime.sendMessage(message), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(Error('CLOUD_UNAVAILABLE'), { code: 'CLOUD_UNAVAILABLE' })), message.action.startsWith('CLOUD_CONNECT') ? 610000 : 45000);
        onAbort=()=>reject(Error('CLOUD_CONNECT_CANCELLED'));signal.addEventListener('abort',onAbort,{once:true});
      })]);
      if (!answer?.success) throw Object.assign(Error(answer?.error || 'CLOUD_FAILED'), { code: answer?.error });
      return answer;
    } catch (error) {
      if (message.action==='CLOUD_CONNECT_TELEGRAM_PHONE' && (!error?.code || error.code==='CLOUD_PROTOCOL') &&
          /CLOUD_FAILED|CLOUD_PROTOCOL|extension context invalidated|receiving end does not exist|message (?:port|channel) closed/i.test(String(error?.message))) {
        throw Object.assign(Error('CLOUD_TELEGRAM_PHONE_RELOAD'), {code:'CLOUD_TELEGRAM_PHONE_RELOAD'});
      }
      throw error;
    } finally { clearTimeout(timer);if(onAbort)signal.removeEventListener('abort',onAbort); }
  }
  /** Reads the status. A read requested during a read runs once more after it, so the page never ends on an older answer. */
  function load() {
    if (disposed) return Promise.resolve();
    if (reading) { again = true; return reading; }
    reading = (async () => {
      do {
        again = false;
        const started = ++revision;
        try { apply(await ask({ action: 'CLOUD_STATUS' }), started); }
        catch (_) { if (!disposed && started === revision) store.setState({ status: 'error' }); }
      } while (again && !disposed);
    })().finally(() => { reading = null; });
    return reading;
  }
  /** One action at a time; the page shows `busy` (which provider or the chooser) while it runs. A failure leaves the previous state shown. */
  async function act(busy, message, cancel = false) {
    if (disposed || store.getState().busy && !cancel) return false;
    const op=++operation;
    actionController?.abort();
    const controller=new AbortController();actionController=controller;
    store.setState({ busy, busyAction: message.action, error: null });
    const started=++revision;
    try {
      const answer=await ask(message,controller.signal);
      if(disposed || op!==operation)return false;
      apply(answer,started);
      if(busy==='telegram' && ['cleared','replaced'].includes(answer.telegramLogout?.local)){
        store.setState({telegramLogoutUnconfirmed:answer.telegramLogout.remote==='unconfirmed'});
      }
      uiLog('page', 'cloud', 'ok', undefined, { which: message.action });
      return true;
    } catch (e) {
      if(disposed || op!==operation)return false;
      store.setState({ error: failure(e.code || e.message) });
      uiLog('page', 'cloud', 'failed', KNOWN.has(e.code) ? e.code : 'CLOUD_FAILED', { which: message.action });
      void load();
      return false;
    } finally {
      if (!disposed && op===operation) { actionController=null;store.setState({ busy: '', busyAction: '' }); }
    }
  }
  /** Reads one connected account's capacity through the worker. Its busy flag is its own: destinations and saves stay usable while it runs, and the
   *  answer is applied only if no newer status or action has been applied meanwhile (the worker's CLOUD_CHANGED has already delivered the cache in that case). */
  async function refreshCapacity(provider, force = false) {
    const row = store.getState().providers.find((p) => p.id === provider);
    if (disposed || !CLOUD_PROVIDERS.includes(provider) || row?.state !== 'connected' || store.getState().capacityBusy[provider]) return false;
    const rev = revision;
    store.setState((s) => ({ capacityBusy: { ...s.capacityBusy, [provider]: true }, capacityFailedFor: { ...s.capacityFailedFor, [provider]: undefined } }));
    try {
      apply(await ask({ action: 'CLOUD_CAPACITY_REFRESH', provider, force: force === true }), rev);
      return true;
    } catch (e) {
      if (!disposed && rev === revision) store.setState((s) => ({ capacityFailedFor: { ...s.capacityFailedFor, [provider]: row.capacity?.at ?? null } }));
      uiLog('page', 'cloud', 'failed', KNOWN.has(e.code) ? e.code : 'CLOUD_FAILED', { which: 'CLOUD_CAPACITY_REFRESH' });
      return false;
    } finally {
      if (!disposed) store.setState((s) => ({ capacityBusy: { ...s.capacityBusy, [provider]: false } }));
    }
  }
  /** Connecting finished: its missing number is read once (the worker dropped the old account's cache), without another click. */
  async function connected(provider, ok) {
    if (ok && provider!=='telegram') await refreshCapacity(provider);
    if (ok && provider==='telegram') void refreshChannels();
    return ok;
  }
  async function refreshChannels(force=false){
    if(disposed || store.getState().channelsBusy || store.getState().providers.find(p=>p.id==='telegram')?.state!=='connected')return false;
    const rev=revision;store.setState({channelsBusy:true});
    try{apply(await ask({action:'CLOUD_TELEGRAM_CHANNELS_REFRESH',force:force===true}),rev);return true;}
    catch{return false;}finally{if(!disposed)store.setState({channelsBusy:false});}
  }
  /** The page was entered (or an account connected): read every connected account whose number is missing or older than the window. Nothing else triggers a read (no polling). */
  function refreshStale(now = Date.now()) {
    return Promise.all(store.getState().providers.filter((p) => p.id!=='telegram' && p.state === 'connected' && !capacityFresh(p.capacity, now)).map((p) => refreshCapacity(p.id)));
  }
  const onMessage = (m, sender) => {
    if (m?.action === 'CLOUD_CHANGED' && sender?.id && sender.id === chrome.runtime.id &&
        sender.tab === undefined && sender.url === chrome.runtime.getURL('background.js')) void load();
  };
  chrome.runtime.onMessage?.addListener(onMessage);
  const unwatch = watchStorage(chrome, (changes, area) => { if (area === 'local' && changes.saveBackend) void load(); });
  return {
    store,
    load,
    /** New saves go here; applies at once and only to saves that start afterwards. */
    select: (backend) => BACKENDS.includes(backend) ? act('select', { action: 'CLOUD_SELECT', backend }) : Promise.resolve(false),
    /** The one-click OAuth sign-in. */
    connect: (provider) => CLOUD_PROVIDERS.includes(provider) ? act(provider, { action: 'CLOUD_CONNECT', provider }).then((ok) => connected(provider, ok)) : Promise.resolve(false),
    /** The explicit Yandex storage-information consent (only ever from its own click): the same sign-in with the optional right added. Afterwards the number is read once;
     *  if it is still denied the page says that the application registration or the grant still lacks it. */
    allowCapacity: (provider) => provider === 'yandex_disk' ? act(provider, { action: 'CLOUD_CONNECT', provider, info: true }).then((ok) => {
      if (ok) store.setState((s) => ({ infoAsked: { ...s.infoAsked, [provider]: true } }));
      return connected(provider, ok);
    }) : Promise.resolve(false),
    /** The advanced access-token connection. `token` is forwarded and forgotten: it is in no store, message log or error. */
    connectToken: (provider, token) => CLOUD_PROVIDERS.includes(provider) && typeof token === 'string' ? act(provider, { action: 'CLOUD_CONNECT_TOKEN', provider, token }).then((ok) => connected(provider, ok)) : Promise.resolve(false),
    connectMega: (credentials) => act('mega',{action:'CLOUD_CONNECT_MEGA',credentials}).then(ok=>connected('mega',ok)),
    connectTelegram: (token,channel) => act('telegram',{action:'CLOUD_CONNECT_TELEGRAM',token,channel}).then(ok=>connected('telegram',ok)),
    /** @param {number} apiId @param {string} apiHash @param {string} [phone] */
    connectTelegramAccount: (apiId,apiHash,phone) => act('telegram',phone===undefined
      ? {action:'CLOUD_CONNECT_TELEGRAM_ACCOUNT',apiId,apiHash}
      : {action:'CLOUD_CONNECT_TELEGRAM_PHONE',apiId,apiHash,phone}),
    telegramLoginStatus: () => ask({action:'CLOUD_TELEGRAM_LOGIN_STATUS'}),
    telegramLoginCode: (code) => ask({action:'CLOUD_TELEGRAM_LOGIN_CODE',code}),
    telegramLoginResend: () => ask({action:'CLOUD_TELEGRAM_LOGIN_RESEND'}),
    telegramLoginPassword: (password) => ask({action:'CLOUD_TELEGRAM_LOGIN_PASSWORD',password}),
    selectChannel: (channel) => act('select',{action:'CLOUD_TELEGRAM_CHANNEL',channel}),
    selectTelegramDelivery: (delivery) => ['document','media'].includes(delivery) ? act('select',{action:'CLOUD_TELEGRAM_DELIVERY',delivery}) : Promise.resolve(false),
    cancel: (provider) => CLOUD_PROVIDERS.includes(provider) && (!store.getState().busy || store.getState().busy === provider) ? act(provider, { action: 'CLOUD_CANCEL', provider }, true) : Promise.resolve(false),
    disconnect: (provider) => CLOUD_PROVIDERS.includes(provider) ? act(provider, { action: 'CLOUD_DISCONNECT', provider }) : Promise.resolve(false),
    clearError: () => store.setState({ error: null }),
    /** A manual refresh of one account's capacity. */
    refreshCapacity: (provider) => refreshCapacity(provider, true),
    refreshSelectedCapacity() {
      const { backend, providers } = store.getState();
      const row = providers.find((p) => p.id === backend);
      if (row?.state === 'connected' && backend !== 'telegram' && !capacityFresh(row.capacity)) return refreshCapacity(backend);
    },
    refreshStale,
    refreshChannels,
    dispose() { disposed = true;lifetime.abort();actionController?.abort();chrome.runtime.onMessage?.removeListener?.(onMessage); unwatch(); },
  };
}

/** Whether new saves can use this backend right now. */
export const usable = (state, backend) => backend === 'local' || state.providers.find((p) => p.id === backend)?.state === 'connected';
