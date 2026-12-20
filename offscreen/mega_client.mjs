// MEGA crypto runs only in a disposable Worker, never in the settings/inline thread.
import { Storage } from '../lib/vendor/megajs/mega.mjs';
import '../lib/cloud_yandex.js';
import '../lib/folder_path.js';

const API = 'https://g.api.mega.co.nz/';
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const ID = /^[A-Za-z0-9_-]{8,24}$/;
const safe = e => {
  const text = String(e?.message || '');
  if (/^CLOUD_[A-Z_]+$/.test(text)) return Error(text);
  if (/\(-26\)/.test(text)) return Error('CLOUD_MFA_REQUIRED');
  if (/\(-9\)|\(-15\)|\(-16\)|invalid credentials/i.test(text)) return Error('CLOUD_AUTH_FAILED');
  if (/\(-17\)|\(-24\)|\(-28\)|\(-29\)/.test(text)) return Error('CLOUD_QUOTA');
  if (/\(-4\)|\(-6\)|\(-19\)/.test(text)) return Error('CLOUD_RATE_LIMIT');
  return Error('CLOUD_UNAVAILABLE');
};
export function sessionValue(text) {
  let v; try { v = JSON.parse(text); } catch { throw Error('CLOUD_AUTH_FAILED'); }
  if (!v || v.v !== 1 || Object.keys(v).sort().join(',') !== 'key,sid,user,v' ||
      !/^[A-Za-z0-9_-]{22}$/.test(v.key) || !/^[A-Za-z0-9_-]{40,128}$/.test(v.sid) || !ID.test(v.user)) throw Error('CLOUD_AUTH_FAILED');
  return v;
}
// SDK requests may contain the session in their query. Only the fixed API receives it;
// encrypted bytes go to MEGA's storage hosts without cookies, credentials or redirects.
// The SDK links only already imported parents; API node order is not a tree-order guarantee.
function parentFirst(nodes) {
  if (!Array.isArray(nodes)) throw Error('CLOUD_PROTOCOL');
  const ids = new Set(), children = new Map();
  for (const node of nodes) {
    if (!node || typeof node.h !== 'string' || !ID.test(node.h) || ids.has(node.h)) throw Error('CLOUD_PROTOCOL');
    ids.add(node.h);
    const list = children.get(node.p) || []; list.push(node); children.set(node.p, list);
  }
  const ordered = nodes.filter(node => !ids.has(node.p));
  for (let i = 0; i < ordered.length; i++) for (const child of children.get(ordered[i].h) || []) ordered.push(child);
  if (ordered.length !== nodes.length) throw Error('CLOUD_PROTOCOL');
  return ordered;
}
export function transport(fetcher, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  return async (url, init = {}) => {
    let u; try { u = new URL(url); } catch { throw Error('CLOUD_PROTOCOL'); }
    const api = u.origin === new URL(API).origin && u.pathname === '/cs';
    const upload = /^[a-z0-9-]+\.userstorage\.mega\.co\.nz$/.test(u.hostname) && !u.search;
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.hash || !(api || upload) || init.method !== 'POST') throw Error('CLOUD_PROTOCOL');
    const headers = new Headers(init.headers); headers.delete('content-length'); headers.delete('authorization');
    for (let attempt = 0; ; attempt++) {
      const response = await fetcher(url, { method: 'POST', headers, body: init.body, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(120000) });
      if (!response.ok) throw Error(response.status === 429 ? 'CLOUD_RATE_LIMIT' : 'CLOUD_UNAVAILABLE');
      if (!api) return response;
      // EAGAIN explicitly means nothing was altered; bound that retry here, not in detached SDK timers.
      const reader = response.body.getReader(), decoder = new TextDecoder(); let text = '', size = 0;
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > 67108864) { await reader.cancel(); throw Error('CLOUD_PROTOCOL'); }
        text += decoder.decode(value, { stream: true });
      }
      let answer; try { answer = JSON.parse(text + decoder.decode()); } catch { throw Error('CLOUD_PROTOCOL'); }
      if (answer === -3 || Array.isArray(answer) && answer.length === 1 && answer[0] === -3) {
        if (attempt === 3) throw Error('CLOUD_UNAVAILABLE');
        await sleep(1000 * 2 ** attempt); continue;
      }
      if (Array.isArray(answer)) for (const row of answer) if (row?.ok && row.f) row.f = parentFirst(row.f);
      return { ok: true, headers: response.headers, json: async () => answer };
    }
  };
}
export function createClient({ Sdk = Storage, fetcher = fetch, sleep } = {}) {
  const options = () => ({ autoload: false, autologin: false, keepalive: false, userAgent: null, gateway: API, fetch: transport(fetcher, sleep) });
  const close = s => { s?.api.close(); if (s?.options) { delete s.options.password; delete s.options.secondFactorCode; } };
  async function identity(s, pin) {
    const who = await s.api.request({ a: 'ug' });
    if (!who || !ID.test(who.u || '') || !EMAIL.test(who.email || '')) throw Error('CLOUD_PROTOCOL');
    if (pin && who.u !== pin) throw Error('CLOUD_ACCOUNT_CHANGED');
    return who;
  }
  async function login(input) {
    if (!input || !EMAIL.test(input.email || '') || typeof input.password !== 'string' || !input.password.length || input.password.length > 1024 ||
        input.code && !/^[0-9]{6}$/.test(input.code)) throw Error('CLOUD_LOGIN_INVALID');
    const s = new Sdk({ ...options(), autologin: true, email: input.email, password: input.password, ...(input.code ? { secondFactorCode: input.code } : {}) });
    s.on('error', () => {});
    try {
      await s.ready; const who = await identity(s), raw = s.toJSON();
      const token = JSON.stringify({ v: 1, key: raw.key, sid: raw.sid, user: who.u }); sessionValue(token);
      return { accountId: who.u, label: who.email, issuer: 'megajs:1', method: 'session', token };
    } finally { close(s); }
  }
  async function restored(input, fn) {
    const v = sessionValue(input.session);
    if (v.user !== input.account) throw Error('CLOUD_ACCOUNT_CHANGED');
    const s = Sdk.fromJSON({ key: v.key, sid: v.sid, user: v.user, options: options() });
    s.on('error', () => {});
    try { await s.ready; await identity(s, input.account); return await fn(s); } finally { close(s); }
  }
  const reload = async s => { s.files = {}; s.api.removeAllListeners('sc'); await s.reload(); if (!s.root?.directory) throw Error('CLOUD_FOLDER_FAILED'); };
  async function folder(s, parent, name) {
    const rows = (parent.children || []).filter(f => f.name === name);
    if (rows.some(row => !row.directory)) throw Error('CLOUD_FOLDER_FAILED');
    // Keep existing duplicates intact; choose the same oldest folder for all future saves.
    rows.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0));
    return rows[0] || await parent.mkdir(name);
  }
  function matches(file, r) {
    return file && !file.directory && file.parent?.nodeId === r.parent && file.name === r.name && file.size === r.size &&
      file.attributes?.ml?.op === r.marker && file.attributes.ml.sha256 === r.hash;
  }
  async function upload(s, input, hooks) {
    const { r, blob, parts } = input;
    if (!(blob instanceof Blob) || blob.size !== r.size || !blob.size || !Array.isArray(parts) || parts.some(p => typeof p !== 'string' || !p || /[\\/\x00-\x1f]/.test(p))) throw Error('CLOUD_PROTOCOL');
    await reload(s);
    let dir = await folder(s, s.root, 'MediaLatch');
    for (const name of parts.slice(0, -1)) dir = await folder(s, dir, name);
    const original = parts.at(-1), dot = original.lastIndexOf('.'), stem = dot > 0 ? original.slice(0, dot) : original, ext = dot > 0 ? original.slice(dot) : '';
    const occupied = new Set((dir.children || []).map(f => f.name));
    let name;
    const pathBudget = 240 - parts.slice(0, -1).reduce((n, p) => n + p.length + 1, 0);
    for (let i = 0; i < 100; i++) { const candidate = globalThis.ImageSaverFolderPath.fitName(stem, (i ? ` (${i})` : '') + ext, pathBudget); if (candidate && !occupied.has(candidate)) { name = candidate; break; } }
    if (!name) throw Error('CLOUD_UPLOAD_FAILED');
    r.parent = dir.nodeId; r.name = name; r.filename = [...parts.slice(0, -1), name].join('/');
    r.marker = crypto.randomUUID(); r.hash = await globalThis.MediaLatchCloudYandex.sha256(blob);
    r.phase = 'put'; r.maybe = true;
    await hooks.save(r); // the receipt wins before any encrypted upload bytes can be sent
    const stream = dir.upload({ name, size: blob.size, attributes: { ml: { op: r.marker, sha256: r.hash } }, forceHttps: true, maxConnections: 1, maxChunkSize: 1048576,
      handleRetries: (_n, error, cb) => cb(error) });
    stream.complete?.catch(() => {});
    let failed;
    const complete = new Promise((resolve, reject) => { stream.once('complete', resolve); stream.on('error', e => { failed = e; reject(e); }); });
    complete.catch(() => {});
    stream.on('progress', p => hooks.progress(Math.min(blob.size, p.bytesUploaded || 0)));
    try {
      for (let at = 0; at < blob.size; at += 1048576) {
        if (failed) throw failed;
        const chunk = new Uint8Array(await blob.slice(at, at + 1048576).arrayBuffer());
        if (failed) throw failed;
        const drained = stream.write(chunk); if (failed) throw failed;
        if (!drained) await new Promise((resolve, reject) => {
          const error = e => { stream.removeListener('drain', drain); reject(e); }, drain = () => { stream.removeListener('error', error); resolve(); };
          stream.once('drain', drain); stream.once('error', error);
        });
      }
      stream.end(); const file = await complete;
      if (!matches(file, r)) throw Error('CLOUD_PROTOCOL');
      return { receipt: r };
    } finally { stream.destroy(); }
  }
  async function execute(action, input, hooks = {}) {
    try {
      if (action === 'login') return await login(input);
      return await restored(input, async s => {
        if (action === 'logout') { await s.api.request({ a: 'sml' }); return {}; }
        if (action === 'capacity') { const q = await s.api.request({ a: 'uq', strg: 1 }); return { used: q?.cstrg, total: q?.mstrg }; }
        if (action === 'upload') return upload(s, input, hooks);
        if (action === 'reconcile') {
          await reload(s); const r = input.r;
          if (!r?.parent || !r.marker || !r.hash) return { verdict: 'unknown' };
          const hits = (s.files[r.parent]?.children || []).filter(f => matches(f, r));
          return { verdict: hits.length === 1 ? 'complete' : 'unknown' };
        }
        throw Error('CLOUD_PROTOCOL');
      });
    } catch (e) { throw safe(e); }
  }
  return { execute };
}
