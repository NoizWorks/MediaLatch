'use strict';
const REPO_ROOT = require('node:path').resolve(__dirname, '..');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const { CHANGELOG } = await import(pathToFileURL(path.join(REPO_ROOT, 'ui/src/core/changelog.js')));
  const { checkChangelog } = await import(pathToFileURL(path.join(REPO_ROOT, 'ui/scripts/check-changelog.mjs')));
  const { createUpdates, isNewer, versionParts, selectRelease, RELEASES_API, RELEASES_URL, CHECK_INTERVAL_MS, RATE_LIMIT_FALLBACK_MS, MAX_COOLDOWN_MS, FAILURE_RETRY_MS } = await import(pathToFileURL(path.join(REPO_ROOT, 'ui/src/core/updates.js')));
  // the controller stores catalogue keys (UI-LOCALIZATION-01); the Russian text is what a Russian interface shows
  require('../lib/i18n.js'); // the shared catalogue (sets globalThis.ImageSaverI18n)
  const ru = (m) => globalThis.ImageSaverI18n.message('ru', m);
  let passed = 0;
  const test = async (name, fn) => { await fn(); passed++; console.log(`[PASS] ${name}`); };
  const release = (tag, prerelease = false, extra = {}) => ({ tag_name: tag, draft: false, prerelease, ...extra });
  const T0 = 1700000000000, COOLDOWN_KEY = 'imageSaverReleaseCooldownV1';
  const response = (data, status = 200, headers = {}) => ({ ok: status === 200, status, json: async () => data, headers: { get: (name) => headers[name.toLowerCase()] ?? null } });
  function harness(options = {}) {
    const local = options.local || {}, requests = [], writes = [], timers = [];
    let time = T0, gets = 0;
    const chrome = {
      runtime: { getManifest: () => ({ version: '2.0.0.20' }), ...options.runtime },
      storage: { local: {
        get: async () => { gets++; if (options.beforeGet) await options.beforeGet(gets); if (options.failGet) throw Error('storage'); return local; },
        set: async (value) => { if (options.beforeSet) await options.beforeSet(value); if (options.failSet) throw Error('storage'); Object.assign(local, value); writes.push(value); },
      } },
    };
    // Controlled clock and timers: no test waits a real minute, and a pending cooldown timer cannot keep node alive.
    const fakeTimers = {
      setTimeout: (fn, ms) => { const t = { fn, at: time + ms }; timers.push(t); return t; },
      clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    };
    const deps = { chrome, now: () => time, ...fakeTimers, fetch: async (url, init) => { requests.push({ url, init }); return options.fetch ? options.fetch(url, init) : response(options.releases || []); }, ...options.deps };
    return {
      make: () => createUpdates(deps), local, requests, writes, timers,
      advance: (ms) => { time += ms; for (const t of timers.filter((x) => x.at <= time)) { timers.splice(timers.indexOf(t), 1); t.fn(); } },
    };
  }
  // One limited response from a fresh page; returns the controller and its harness.
  async function limited(status, headers = {}, body = null, options = {}) {
    const h = harness({ ...options, fetch: async () => response(body, status, headers) }); const u = h.make(); await u.check(true);
    return { h, u, s: u.store.getState() };
  }

  await test('Chrome update checks require a Store install and remain independent of GitHub limits', async () => {
    let checks=0;
    const runtime={id:'cimghidldpjhhhngdhigddjfpcofhbmh',requestUpdateCheck:async()=>{checks++;return {status:'no_update'};}};
    await harness({runtime}).make().checkStore();
    assert.equal(checks,0);
    runtime.getManifest=()=>({version:'3.2.1',update_url:'https://clients2.google.com/service/update2/crx'});
    const {u,h}=await limited(429,{},null,{runtime});
    assert.equal(checks,0);
    await u.checkStore();
    assert.equal(u.store.getState().storeStatus,'updates.store.none');
    assert.equal(h.requests.length,1);
    assert.equal(u.store.getState().error,'updates.error.limit');
    for (const result of [{status:'update_available',version:'bad'}, {status:'update_available',version:'3.2.1'}, null]) {
      const controller=harness({runtime:{...runtime,requestUpdateCheck:async()=>{if(!result)throw Error('offline');return result;}}}).make();
      await controller.checkStore();
      assert.equal(controller.store.getState().storeStatus,'updates.badge.error');
      assert.equal(controller.store.getState().storeVersion,'');
    }
  });

  await test('Localized Store names and summaries fit the manifest limits in every language', () => {
    const manifest = require('../manifest.json');
    assert.equal(manifest.name, '__MSG_extensionName__');
    assert.equal(manifest.description, '__MSG_extensionDescription__');
    for (const locale of ['en','ru','es','ja','ko','pt_BR','zh_CN']) {
      const {extensionName, extensionDescription} = require(`../_locales/${locale}/messages.json`);
      assert.match(extensionName.message, /^MediaLatch .+/);
      assert(extensionName.message.length <= 75, locale);
      assert(extensionDescription.message.trim() && extensionDescription.message.length <= 132, locale);
    }
  });

  await test('Bundled release notes match the manifest and reject missing or stale translations', () => {
    const manifest = JSON.parse(require('node:fs').readFileSync(path.join(REPO_ROOT, 'manifest.json'), 'utf8'));
    checkChangelog(CHANGELOG, manifest.version);
    const mismatched = manifest.version === '99.0' ? '99.1' : '99.0';
    assert.throws(() => checkChangelog(CHANGELOG, mismatched), /manifest.version/);
    assert.throws(() => checkChangelog([], manifest.version), /contain release notes/);
    const missing = structuredClone(CHANGELOG); missing[0].notes.ru = [];
    assert.throws(() => checkChangelog(missing, manifest.version), /Missing ru/);
    const empty = structuredClone(CHANGELOG); empty[0].notes.en = [' '];
    assert.throws(() => checkChangelog(empty, manifest.version), /Missing en/);
    assert.throws(() => checkChangelog([CHANGELOG[0], CHANGELOG[0]], manifest.version), /unique and newest first/);
    assert.throws(() => checkChangelog([{ version: 'invalid', notes: CHANGELOG[0].notes }], 'invalid'), /Invalid changelog version/);
  });

  await test('Numeric four-component versions; equality, malformed tags and downgrade rejected', () => {
    assert.equal(isNewer('2.0.0.100', '2.0.0.20'), true);
    assert.equal(isNewer('2.0.0.9', '2.0.0.20'), false);
    assert.equal(isNewer('2.0.0.20', '2.0.0.20'), false);
    assert.equal(isNewer('2.1', '2.1.0.0'), false);
    for (const value of ['2.0.0.21-beta', '2.0.0.21.1', '02.0', '65536', '<script>', null]) assert.equal(versionParts(value), null);
  });
  await test('Stable vs beta, drafts, highest version and stable tie preference', () => {
    const list = [release('v2.0.0.21', true), release('v2.0.0.20'), release('v9', false, { draft: true }), release('v2.0.0.9'), release('not-version')];
    assert.equal(selectRelease(list, 'stable').version, '2.0.0.20');
    assert.equal(selectRelease(list, 'beta').version, '2.0.0.21');
    assert.equal(selectRelease([release('v2.0.0.21', true), release('2.0.0.21')], 'beta').prerelease, false);
    assert.equal(selectRelease([], 'stable'), null);
    assert.throws(() => selectRelease({}, 'stable'), /invalid/);
  });
  await test('Response URLs/HTML never navigate or persist; anonymous request uses fixed repository', async () => {
    assert.equal(RELEASES_API, 'https://api.github.com/repos/NoizWorks/MediaLatch/releases?per_page=100');
    assert.equal(RELEASES_URL, 'https://github.com/NoizWorks/MediaLatch/releases');
    const h = harness({ releases: [release('v2.0.0.21', false, { html_url: 'https://evil.test', body: '<script>evil()</script>', assets: [{ browser_download_url: 'https://evil.test' }] })] });
    const u = h.make(); await u.check();
    assert.equal(h.requests[0].url, RELEASES_API);
    assert.equal(h.requests[0].init.credentials, 'omit');
    assert.equal(h.requests[0].init.referrerPolicy, 'no-referrer');
    assert.equal(h.requests[0].init.redirect, 'error');
    assert.equal(u.store.getState().release.url, `${RELEASES_URL}/tag/v2.0.0.21`);
    assert.equal(/evil|script|body|assets|Authorization/.test(JSON.stringify(h.local) + JSON.stringify(h.requests)), false);
  });
  await test('Daily cache across page instances; manual check bypasses; expiry rechecks', async () => {
    const h = harness(); await h.make().check(); await h.make().check(); assert.equal(h.requests.length, 1);
    await h.make().check(true); assert.equal(h.requests.length, 2);
    h.advance(CHECK_INTERVAL_MS); await h.make().check(); assert.equal(h.requests.length, 3);
  });
  await test('Repository rename discards cached failures from the old endpoint and preserves the selected channel', async () => {
    const h = harness({ local: {
      imageSaverReleaseChannel: 'beta',
      imageSaverReleaseCheckV2: { channel: 'beta', attemptedAt: 1700000000000, checkedAt: 0, release: null, error: 'network' }
    }, releases: [release('v2.0.0.25', true)] });
    const u = h.make(); await u.check();
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].url, 'https://api.github.com/repos/NoizWorks/MediaLatch/releases?per_page=100');
    assert.equal(u.store.getState().channel, 'beta');
    assert.equal(u.store.getState().release.url, 'https://github.com/NoizWorks/MediaLatch/releases/tag/v2.0.0.25');
    assert.equal(u.store.getState().error, '');
  });
  await test('Empty successful list is cached as no releases, not an API error', async () => {
    const u = harness().make(); await u.check();
    const s = u.store.getState(); assert.equal(s.release, null); assert.equal(s.error, ''); assert.ok(s.checkedAt);
  });
  await test('Channel selection persists; beta cache cannot suppress a stable check', async () => {
    const h = harness({ releases: [release('v2.0.0.21', true)] });
    const u = h.make(); await u.check(); assert.equal(u.store.getState().release, null);
    await u.setChannel('beta'); assert.equal(u.store.getState().release.version, '2.0.0.21');
    assert.equal(h.local.imageSaverReleaseChannel, 'beta');
    await h.make().check(); assert.equal(h.requests.length, 2);
    h.local.imageSaverReleaseChannel = 'stable'; await h.make().check(); assert.equal(h.requests.length, 3);
  });
  await test('Failed preference write keeps old channel and does not fetch', async () => {
    const h = harness({ failSet: true }); const u = h.make(); await u.load(); await u.setChannel('beta');
    assert.equal(u.store.getState().channel, 'stable'); assert.match(ru(u.store.getState().notice), /Не удалось сохранить канал/);
    assert.equal(h.requests.length, 0);
  });
  await test('Offline/API/malformed responses retain previous successful result and show failure', async () => {
    for (const fetch of [async () => { throw Error('offline'); }, async () => response(null, 404), async () => response(null, 403), async () => response(null, 429), async () => response({}), async () => ({ ok: true, json: async () => { throw Error('json'); } })]) {
      const options = { releases: [release('v2.0.0.21')] }; const h = harness(options); const u = h.make(); await u.check();
      const checkedAt = u.store.getState().checkedAt; options.fetch = fetch; h.advance(1000); await u.check(true);
      assert.ok(u.store.getState().error); assert.equal(u.store.getState().release.version, '2.0.0.21');
      assert.equal(u.store.getState().checkedAt, checkedAt);
      await h.make().check(); assert.equal(h.requests.length, 2);
    }
  });
  await test('Concurrent checks share one request; channel writes cannot overlap that request', async () => {
    let finish; const h = harness({ fetch: () => new Promise((r) => { finish = r; }) }); const u = h.make();
    const first = u.check(); await new Promise(setImmediate); const second = u.check(true); await u.setChannel('beta');
    assert.equal(h.requests.length, 1); assert.equal(h.local.imageSaverReleaseChannel, undefined);
    finish(response([])); await Promise.all([first, second]); assert.equal(u.store.getState().checking, false);
  });
  await test('Ten-second timeout aborts request and surfaces timeout', async () => {
    let timeout; const h = harness({ deps: { setTimeout: (fn, ms) => { assert.equal(ms, 10000); timeout = fn; return 1; }, clearTimeout: () => {} },
      fetch: (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('aborted')))) });
    const u = h.make(); const p = u.check(); await new Promise(setImmediate); timeout(); await p;
    assert.match(ru(u.store.getState().error), /10 секунд/); assert.equal(u.store.getState().checking, false);
  });
  await test('Closing page aborts in-flight request without persisting a false failure', async () => {
    const h = harness({ fetch: (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('aborted')))) });
    const u = h.make(); const p = u.check(); await new Promise(setImmediate); u.dispose(); await p;
    assert.equal(h.writes.length, 0);
  });
  await test('Unreadable storage requires manual check; failed cache write remains visible', async () => {
    const h = harness({ failGet: true, failSet: true }); const u = h.make(); await u.check(); assert.equal(h.requests.length, 0);
    await u.check(true); assert.equal(h.requests.length, 1); assert.ok(u.store.getState().checkedAt);
    assert.match(ru(u.store.getState().notice), /Не удалось сохранить результат/);
  });
  await test('Future cache timestamp never suppresses checking after clock rollback', async () => {
    const h = harness({ local: { imageSaverReleaseCheckV3: { channel: 'stable', attemptedAt: Number.MAX_SAFE_INTEGER, checkedAt: Number.MAX_SAFE_INTEGER, release: null } } });
    await h.make().check(); assert.equal(h.requests.length, 1);
  });
  await test('Cached releases from the previous repository are ignored', async () => {
    const h = harness({ local: { imageSaverReleaseCheckV1: { channel: 'stable', attemptedAt: 1700000000000, checkedAt: 1700000000000, release: release('v9') } } });
    const u = h.make(); await u.check();
    assert.equal(h.requests.length, 1); assert.equal(u.store.getState().release, null);
    assert.ok(h.local.imageSaverReleaseCheckV3);
  });

  // ---- UPDATES95: rate-limit classification and the persistent server cooldown ----
  const reset = (seconds) => String(T0 / 1000 + seconds);
  await test('A successful response that spends the final API request keeps its result and honors the reset deadline', async () => {
    const h = harness({ fetch: async () => response([release('v3.0.2')], 200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset(300) }) });
    const u = h.make(); await u.check(true);
    assert.equal(u.store.getState().release.version, '3.0.2');
    assert.equal(u.store.getState().error, '');
    assert.equal(u.store.getState().cooldownUntil, T0 + 300000);
    await u.check(true); assert.equal(h.requests.length, 1);
    assert.equal(u.store.getState().error, '', 'waiting is not a failed successful check');
    const reopened = h.make(); await reopened.check(true); assert.equal(h.requests.length, 1);
    assert.equal(reopened.store.getState().error, '', 'reopening must not invent a failed check');
    h.advance(300000); assert.equal(u.store.getState().cooldownUntil, 0);
    assert.equal(h.requests.length, 1, 'quota reset does not start a request');
  });
  await test('Cooldown length: Retry-After first, then reset when remaining is 0, else the one-minute floor; invalid or absurd values are rejected', async () => {
    const cases = [
      [429, { 'retry-after': '120' }, 120000],
      [429, { 'retry-after': '10800' }, 10800000],
      [429, { 'retry-after': '120', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset(300) }, 120000],
      [403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset(300) }, 300000],
      [429, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset(300) }, 300000],
      [429, {}, RATE_LIMIT_FALLBACK_MS],
      [429, { 'retry-after': 'soon' }, RATE_LIMIT_FALLBACK_MS],
      [429, { 'retry-after': '0' }, RATE_LIMIT_FALLBACK_MS],
      [429, { 'retry-after': '-5' }, RATE_LIMIT_FALLBACK_MS],
      [429, { 'retry-after': '1.5' }, RATE_LIMIT_FALLBACK_MS],
      [429, { 'retry-after': String(MAX_COOLDOWN_MS / 1000 + 1) }, RATE_LIMIT_FALLBACK_MS],
      [429, { 'retry-after': '99999999999999' }, RATE_LIMIT_FALLBACK_MS],
      [429, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset(-10) }, RATE_LIMIT_FALLBACK_MS],
      [429, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset(MAX_COOLDOWN_MS / 1000 + 1) }, RATE_LIMIT_FALLBACK_MS],
      [429, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': 'tomorrow' }, RATE_LIMIT_FALLBACK_MS],
      [429, { 'x-ratelimit-remaining': '7', 'x-ratelimit-reset': reset(300) }, RATE_LIMIT_FALLBACK_MS],
      [403, { 'x-ratelimit-remaining': '0' }, RATE_LIMIT_FALLBACK_MS],
      [403, { 'retry-after': '30' }, 30000],
    ];
    for (const [status, headers, wait] of cases) {
      const { s } = await limited(status, headers);
      assert.equal(s.error, 'updates.error.limit', JSON.stringify([status, headers]));
      assert.equal(s.cooldownUntil - T0, wait, JSON.stringify([status, headers]));
    }
    const { s } = await limited(429, {}); assert.equal(s.cooldownUntil, T0 + RATE_LIMIT_FALLBACK_MS);
    const real = harness({ fetch: async () => Object.assign(response(null, 429), { headers: new Headers({ 'Retry-After': '90' }) }) }).make();
    await real.check(true); assert.equal(real.store.getState().cooldownUntil - T0, 90000);
  });
  await test('A generic 403 is unavailable, not a rate limit; only validated headers or a known GitHub message make it one', async () => {
    for (const [headers, body] of [[{}, null], [{ 'x-ratelimit-remaining': '12' }, null], [{ 'retry-after': 'x' }, {}], [{}, { message: 'Repository access blocked' }], [{}, { message: 'Resource not accessible. See the rate limit docs.' }], [{}, { message: 42 }], [{}, { message: 'API rate limit exceeded'.padStart(400, ' ') }]]) {
      const { h, u, s } = await limited(403, headers, body);
      assert.equal(s.error, 'updates.error.unavailable'); assert.equal(s.cooldownUntil, 0); assert.equal(h.local[COOLDOWN_KEY], undefined);
      await u.check(true); assert.equal(h.requests.length, 2, 'a generic 403 never blocks a retry');
    }
    for (const message of ['API rate limit exceeded for 203.0.113.9. (But here is the good news: authenticated requests get a higher rate limit.)', 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.', 'You have triggered an abuse detection mechanism. Please wait a few minutes.']) {
      const { s } = await limited(403, {}, { message });
      assert.equal(s.error, 'updates.error.limit'); assert.equal(s.cooldownUntil - T0, RATE_LIMIT_FALLBACK_MS);
    }
    assert.equal((await limited(500, { 'retry-after': '30' })).s.error, 'updates.error.unavailable');
  });
  await test('Rapid manual retries during a server cooldown send no request; expiry re-enables the button without any automatic request', async () => {
    const h = harness({ fetch: async () => response(null, 429, { 'retry-after': '120' }) }); const u = h.make();
    await u.check(true); assert.equal(h.requests.length, 1); assert.equal(u.store.getState().cooldownUntil, T0 + 120000);
    for (let i = 0; i < 7; i++) { h.advance(150); await u.check(true); }
    await u.check(); assert.equal(h.requests.length, 1);
    assert.equal(u.store.getState().error, 'updates.error.limit'); assert.equal(u.store.getState().checking, false);
    h.advance(120000 - 1050 - 1); assert.ok(u.store.getState().cooldownUntil, 'still waiting');
    h.advance(1); assert.equal(u.store.getState().cooldownUntil, 0, 'the deadline re-enables the check'); assert.equal(h.requests.length, 1, 'expiry itself never fetches');
    assert.equal(h.timers.length, 0);
    await u.check(); assert.equal(h.requests.length, 1, 'an automatic check after a failure stays quiet');
    h.advance(FAILURE_RETRY_MS); await u.check(true); assert.equal(h.requests.length, 2);
  });
  await test('A recreated page and a channel change keep the cooldown; the record holds only two numbers', async () => {
    const h = harness({ fetch: async () => response(null, 429, { 'retry-after': '300' }) }); await h.make().check(true);
    assert.deepEqual(Object.keys(h.local[COOLDOWN_KEY]).sort(), ['setAt', 'until']);
    const reopened = h.make(); await reopened.load();
    assert.equal(reopened.store.getState().cooldownUntil, T0 + 300000); assert.equal(reopened.store.getState().error, 'updates.error.limit');
    await reopened.check(true); await reopened.check(); assert.equal(h.requests.length, 1);
    await reopened.setChannel('beta');
    assert.equal(h.local.imageSaverReleaseChannel, 'beta'); assert.equal(h.requests.length, 1);
    assert.equal(reopened.store.getState().cooldownUntil, T0 + 300000); assert.equal(h.local[COOLDOWN_KEY].until, T0 + 300000);
    const again = h.make(); await again.check(true); await again.check(); assert.equal(h.requests.length, 1);
    assert.equal(again.store.getState().channel, 'beta'); assert.equal(again.store.getState().cooldownUntil, T0 + 300000);
  });
  await test('A controller opened before another one was limited consults the persisted cooldown before its request', async () => {
    let status = 200; const h = harness({ fetch: async () => (status === 200 ? response([]) : response(null, status, { 'retry-after': '90' })) });
    const first = h.make(), second = h.make(); await first.load(); await second.load();
    status = 429; await first.check(true); assert.equal(h.requests.length, 1);
    await second.check(true); await second.check(); assert.equal(h.requests.length, 1);
    assert.equal(second.store.getState().cooldownUntil, T0 + 90000); assert.equal(second.store.getState().error, '', 'this page did not attempt a rejected request');
    assert.equal(second.store.getState().checking, false);
  });
  await test('A shorter late response cannot replace an already persisted longer server wait', async () => {
    const finish = []; const h = harness({ fetch: () => new Promise(resolve => finish.push(resolve)) });
    const a = h.make(), b = h.make(); const pa = a.check(true), pb = b.check(true); await new Promise(setImmediate);
    assert.equal(finish.length, 2); finish[0](response(null, 429, { 'retry-after': '3600' })); await pa;
    finish[1](response(null, 429, { 'retry-after': '60' })); await pb;
    assert.equal(h.local[COOLDOWN_KEY].until, T0 + 3600000);
    assert.equal(b.store.getState().cooldownUntil, T0 + 3600000);
    h.advance(61000); await h.make().check(true); assert.equal(h.requests.length, 2);
  });
  await test('Concurrent cooldown writes merge under the same origin lock, including a delayed first write', async () => {
    let tail = Promise.resolve(), locks = 0, releaseWrite, entered;
    const held = new Promise(resolve => { releaseWrite = resolve; }), started = new Promise(resolve => { entered = resolve; });
    const lockManager = { request: (name, options, run) => { assert.equal(name, COOLDOWN_KEY); locks++; const p = tail.then(run); tail = p.catch(() => {}); return p; } };
    const finish = [], h = harness({ deps: { locks: lockManager }, fetch: () => new Promise(resolve => finish.push(resolve)), beforeSet: async value => { if (value[COOLDOWN_KEY]?.until === T0 + 3600000 && !h.writes.length) { entered(); await held; } } });
    const a = h.make(), b = h.make(), pa = a.check(true), pb = b.check(true); await new Promise(setImmediate);
    finish[0](response(null, 429, { 'retry-after': '3600' })); await started;
    finish[1](response(null, 429, { 'retry-after': '60' })); await new Promise(setImmediate);
    assert.equal(locks, 2); assert.equal(h.writes.length, 0, 'the second write waits for the first critical section');
    releaseWrite(); await Promise.all([pa, pb]);
    assert.equal(h.local[COOLDOWN_KEY].until, T0 + 3600000);
    assert.equal(b.store.getState().cooldownUntil, T0 + 3600000);
  });
  await test('Expired, future-dated, absurd or malformed persisted cooldowns are ignored', async () => {
    const records = [
      { setAt: T0 - 61000, until: T0 - 1000 },
      { setAt: T0 + 5000, until: T0 + 65000 },
      { setAt: T0 - 1000, until: T0 + MAX_COOLDOWN_MS + 1001 },
      { setAt: T0 - 1000, until: T0 - 2000 },
      { setAt: 'now', until: Infinity }, { setAt: null, until: T0 + 60000 }, { until: T0 + 60000 }, 'soon', 7, [],
    ];
    for (const record of records) {
      const h = harness({ local: { [COOLDOWN_KEY]: record } }); const u = h.make(); await u.check();
      assert.equal(h.requests.length, 1, JSON.stringify(record)); assert.equal(u.store.getState().cooldownUntil, 0);
      await u.check(true); assert.equal(h.requests.length, 2);
    }
    const live = harness({ local: { [COOLDOWN_KEY]: { setAt: T0 - 1000, until: T0 + 59000 } } }); await live.make().check(true);
    assert.equal(live.requests.length, 0, 'a valid record still blocks');
  });
  await test('A disposed controller cannot write when its queued cooldown lock is eventually granted', async () => {
    let grant; const locks = { request: (name, options, run) => new Promise(resolve => { grant = async () => resolve(await run()); }) };
    const h = harness({ deps: { locks }, fetch: async () => response(null, 429, { 'retry-after': '60' }) }), u = h.make();
    const pending = u.check(true); await new Promise(setImmediate); assert.equal(typeof grant, 'function');
    u.dispose(); await grant(); await pending; assert.equal(h.writes.length, 0); assert.equal(h.timers.length, 0);
  });
  await test('A rejected cooldown lock reports cache failure and keeps the in-page wait', async () => {
    const h = harness({ deps: { locks: { request: async () => { throw Error('LOCK_UNAVAILABLE'); } } }, fetch: async () => response(null, 429, { 'retry-after': '60' }) }), u = h.make();
    await u.check(true); assert.equal(u.store.getState().notice, 'updates.notice.cache'); assert.equal(u.store.getState().cooldownUntil, T0 + 60000);
    await u.check(true); assert.equal(h.requests.length, 1);
  });
  await test('A limit keeps the previous successful result and its date; a later success clears the failure', async () => {
    let next = response([release('v2.0.0.21')]); const h = harness({ fetch: async () => next }); const u = h.make();
    await u.check(); const before = u.store.getState(); assert.equal(before.release.version, '2.0.0.21');
    h.advance(1000); next = response(null, 429, { 'retry-after': '60' }); await u.check(true);
    const limitedState = u.store.getState();
    assert.equal(limitedState.release.version, '2.0.0.21'); assert.equal(limitedState.checkedAt, before.checkedAt); assert.equal(limitedState.error, 'updates.error.limit');
    assert.equal(h.local.imageSaverReleaseCheckV3.release.tag_name, 'v2.0.0.21'); assert.equal(h.local.imageSaverReleaseCheckV3.checkedAt, before.checkedAt);
    await h.make().check(true); assert.equal(h.requests.length, 2, 'a recreated page is still held back');
    h.advance(60000); next = response([release('v2.0.0.22')]); await u.check(true);
    const ok = u.store.getState(); assert.equal(ok.error, ''); assert.equal(ok.release.version, '2.0.0.22'); assert.equal(ok.cooldownUntil, 0); assert.equal(ok.checkedAt, T0 + 61000);
    const fresh = h.make(); await fresh.check(); assert.equal(fresh.store.getState().cooldownUntil, 0); assert.equal(h.requests.length, 3, 'the stale expired record blocks nothing');
  });
  await test('A failure other than a limit does not suppress automatic checks for a day', async () => {
    const h = harness({ fetch: async () => { throw Error('offline'); } }); await h.make().check(true);
    h.advance(FAILURE_RETRY_MS - 1); await h.make().check(); assert.equal(h.requests.length, 1);
    h.advance(1); await h.make().check(); assert.equal(h.requests.length, 2);
    const ok = harness(); await ok.make().check(); ok.advance(FAILURE_RETRY_MS); await ok.make().check(); assert.equal(ok.requests.length, 1, 'a success still caches for a day');
  });
  await test('A failed cooldown write still protects this page; the notice stays visible', async () => {
    const { h, u, s } = await limited(429, { 'retry-after': '60' }, null, { failSet: true });
    assert.equal(s.notice, 'updates.notice.cache'); assert.equal(s.cooldownUntil, T0 + 60000); assert.equal(h.local[COOLDOWN_KEY], undefined);
    await u.check(true); assert.equal(h.requests.length, 1);
    h.advance(60000); assert.equal(u.store.getState().cooldownUntil, 0);
  });
  await test('Dispose stops the cooldown timer and cannot mutate state or storage afterwards', async () => {
    const { h, u } = await limited(429, { 'retry-after': '60' }); assert.equal(h.timers.length, 1);
    u.dispose(); assert.equal(h.timers.length, 0); const frozen = JSON.stringify(u.store.getState());
    h.advance(120000); await u.check(true); assert.equal(JSON.stringify(u.store.getState()), frozen); assert.equal(h.requests.length, 1);
    let release; const gate = new Promise((r) => { release = r; });
    const g = harness({ beforeGet: (n) => (n === 2 ? gate : undefined) }); const c = g.make(); const p = c.check(true);
    await new Promise(setImmediate); c.dispose(); release(); await p;
    assert.equal(g.requests.length, 0); assert.equal(g.writes.length, 0);
    const mid = harness({ fetch: () => new Promise((r) => { mid.finish = r; }) }); const m = mid.make(); const q = m.check(true);
    await new Promise(setImmediate); await new Promise(setImmediate);
    mid.finish(response(null, 429, { 'retry-after': '60' })); m.dispose(); await q;
    assert.equal(mid.writes.length, 0); assert.equal(m.store.getState().cooldownUntil, 0); assert.equal(mid.timers.length, 0);
  });
  await test('The cooldown and limit messages exist in Russian and English and carry the deadline', () => {
    const I = globalThis.ImageSaverI18n, wait = { key: 'updates.cooldown', vars: { time: '12:05:30' } };
    assert.match(I.message('en', wait), /limited update checks.*next check is available after 12:05:30/);
    assert.match(I.message('ru', wait), /ограничил запросы.*Следующая проверка будет доступна после 12:05:30/);
    for (const lang of ['en', 'ru']) assert.notEqual(I.message(lang, 'updates.error.limit'), 'updates.error.limit');
  });
  console.log(`Release checks: ${passed}/${passed} passed.`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
