// Static registration contracts and observable catalogue reinjection, not live-site acceptance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json')));
assert.match(manifest.oauth2?.client_id || '', /^[0-9]{6,}(?:-[a-z0-9]{8,})?\.apps\.googleusercontent\.com$/, 'Google OAuth uses a public client id');
assert.deepEqual(manifest.oauth2?.scopes, ['https://www.googleapis.com/auth/drive.file'], 'Google OAuth stays on the least-privileged Drive scope');
// Accepted 3.0.6 registrations pin legacy coverage; only the explicit generic toolbar/collector scope is added.
const baseline = require('./fixtures/startup/content-scripts-v306.json').map(entry => ({ ...entry, js: entry.js.map(file => file === 'lib/i18n.js' ? 'lib/i18n_inline.js' : file) }));
const generic = require('../lib/sites.js').GENERIC_INLINE_DOMAINS;
assert.deepEqual(manifest.host_permissions, ['http://*/*', 'https://*/*'], '3.1.1 host permissions stay identical');
const inline = require('./helpers/inline.cjs');
const collector = ['donmai.us','aibooru.online','e621.net','e926.net','gelbooru.com','safebooru.org','realbooru.com','xbooru.com','yande.re','konachan.com','konachan.net','lolibooru.moe','sankakucomplex.com','sankaku.app','rule34.paheal.net','zerochan.net','derpibooru.org','furaffinity.net','inkbunny.net'];
const onHost = (url, domains) => { const u = new URL(url); return u.protocol === 'https:' && domains.some(d => u.hostname === d || u.hostname.endsWith('.' + d)); };
const geometry = 'lib/inline_geometry.js';
const noticeRenderer = 'lib/notice_renderer.js';
const notices = 'content/content_notifications.js';
const videoFrame = 'content/inline/video_frame.js';
const geometryConsumers = ['content/inline/core.js','content/content_instagram.js','content/content_tiktok.js','content/content_copy_links.js'];
const shared = new Set(['lib/debug_journal.js', 'content/content_copy_kit.js', 'lib/i18n_inline.js', 'lib/share_links.js', geometry, videoFrame]);
const escape = text => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
function matches(pattern, url) {
  const [, scheme, host, route] = pattern.match(/^(\*|https?):\/\/([^/]+)(\/.*)$/);
  if (!(scheme === '*' ? ['http:', 'https:'].includes(url.protocol) : url.protocol === scheme + ':')) return false;
  if (host !== '*' && !(host.startsWith('*.') ? url.hostname === host.slice(2) || url.hostname.endsWith(host.slice(1)) : url.hostname === host)) return false;
  return new RegExp('^' + escape(route).replaceAll('*', '.*') + '$').test(url.pathname + url.search);
}
const filesFor = (entries, url, child) => entries.filter(e => (!child || e.all_frames) && e.matches.some(p => matches(p, new URL(url)))).flatMap(e => e.js);
const urls = new Set(['https://example.test/a', 'http://example.test/a', 'file:///tmp/test', 'about:blank', 'data:text/html,test', 'blob:https://reddit.com/test']);
for (const pattern of [...baseline.flatMap(e => e.matches), ...generic.map(d => 'https://*.' + d + '/*')]) {
  const host = pattern.split('/')[2];
  if (host === '*') continue;
  const bare = host.replace(/^\*\./, '');
  for (const name of [bare, 'www.' + bare, 'deep.sub.' + bare, bare + '.evil.test']) {
    for (const scheme of ['http', 'https']) urls.add(`${scheme}://${name}/post/123?test=1`);
  }
}
let checks = 0;
for (const url of urls) for (const child of [false, true]) {
  const expand = files => files.flatMap(file => file === 'content/content_inline.js' ? inline.files(inline.siteFor(url)).slice(1) : [file]);
  const before = expand(filesFor(baseline, url, child)), after = filesFor(manifest.content_scripts, url, child);
  const added = !child ? [...(onHost(url,generic) ? ['lib/i18n_inline.js','lib/share_links.js','lib/sites.js',...inline.files('generic').slice(1)] : []), ...(onHost(url,collector) ? ['content/content_booru.js'] : [])] : [];
  const expected = [...before,...added];
  const {protocol, hostname} = new URL(url);
  if ((['http:', 'https:'].includes(protocol) && ['tiktok.com', 'www.tiktok.com'].includes(hostname)) ||
      (protocol === 'https:' && ['instagram.com', 'www.instagram.com'].includes(hostname))) expected.push('content/content_context_social.js');
  if (expected.some(p=>geometryConsumers.includes(p))) expected.push(geometry);
  if (expected.includes(notices)) expected.push(noticeRenderer);
  if (!child && (expected.includes('lib/i18n_inline.js') || expected.includes('content/content_booru.js'))) expected.push('lib/i18n_inline.js', videoFrame);
  assert.deepEqual([...new Set(after.filter(p=>p!=='lib/share_links.js'))].sort(), [...new Set(expected.filter(p=>p!=='lib/share_links.js'))].sort(), `explicit script coverage: ${url} child=${child}`);
  const consumers=after.filter(p=>!shared.has(p));
  assert.equal(consumers.length,new Set(consumers).size,`one static consumer evaluation: ${url} child=${child}`);
  assert.deepEqual(after.filter(p => !shared.has(p) && before.includes(p)), before.filter(p => !shared.has(p)), `same legacy consumer order: ${url} child=${child}`);
  // A dependency formerly in a consumer's block must still precede it on every matching document.
  for (const block of baseline.filter(e => (!child || e.all_frames) && e.matches.some(p => matches(p, new URL(url))))) {
    const ordered = expand(block.js);
    for (const consumer of ordered.filter(p => !shared.has(p))) for (const dep of ordered.slice(0, ordered.indexOf(consumer))) {
      assert(after.indexOf(dep) >= 0 && after.indexOf(dep) < after.indexOf(consumer), `${dep} before ${consumer}: ${url} child=${child}`);
    }
  }
  assert(!after.includes('content/content_inline.js'), 'the old monolith is never loaded');
  assert.deepEqual(after.filter(file=>file.startsWith('content/inline/sites/')), after.includes('content/inline/core.js') ? inline.files(inline.siteFor(url)).filter(file=>file.startsWith('content/inline/sites/')) : [], `site module isolation: ${url} child=${child}`);
  checks++;
}
for (const entry of manifest.content_scripts) {
  assert(!entry.js.includes('content/content_media_search.js'),'the context search bridge is injected only on demand');
  assert.equal(entry.run_at, 'document_start');
  assert.equal(entry.world || 'ISOLATED', 'ISOLATED');
  assert(!entry.match_about_blank && !entry.match_origin_as_fallback && !entry.exclude_matches && !entry.include_globs && !entry.exclude_globs, 'no implicit scope change');
  if (entry.js.includes(notices)) {
    assert(entry.js.indexOf(noticeRenderer) >= 0 && entry.js.indexOf(noticeRenderer) < entry.js.indexOf(notices), 'the renderer precedes its notice adapter in the same classic script registration');
  }
  if (entry.js.includes(videoFrame)) assert(!entry.all_frames && entry.js.indexOf('lib/i18n_inline.js') < entry.js.indexOf(videoFrame) && entry.js.includes('lib/i18n_inline.js'));
  for (const consumer of geometryConsumers.filter(file=>entry.js.includes(file))) {
    assert(entry.js.indexOf(geometry)>=0 && entry.js.indexOf(geometry)<entry.js.indexOf(consumer), `${geometry} before ${consumer}`);
  }
  if(entry.js.includes('content/inline/bootstrap.js')) {
    for(const dependency of ['content/inline/dock.js','content/inline/core.js','content/inline/author.js',...entry.js.filter(file=>file.startsWith('content/inline/sites/'))])assert(entry.js.indexOf(dependency)>=0&&entry.js.indexOf(dependency)<entry.js.indexOf('content/inline/bootstrap.js'), `${dependency} before bootstrap`);
    assert(!entry.all_frames, 'inline engines remain top-frame only');
  }
  for(const consumer of ['content/content_x.js','content/content_instagram.js','content/content_tiktok.js','content/content_youtube.js','content/content_copy_links.js'])if(entry.js.includes(consumer)){
    // Chrome guarantees array order within one registration, not between separate registrations.
    for(const dependency of ['lib/i18n_inline.js','lib/share_links.js','content/content_copy_kit.js'])assert(entry.js.indexOf(dependency)>=0&&entry.js.indexOf(dependency)<entry.js.indexOf(consumer),`${dependency} must precede ${consumer} in the same registration`);
  }
}
assert.deepEqual(manifest.web_accessible_resources, [{ resources: ['popup/preview.html'], matches: ['http://*/*', 'https://*/*'], use_dynamic_url: true }], 'only the preview entry is public and its URL is session-scoped');
assert(fs.existsSync(path.join(root, manifest.web_accessible_resources[0].resources[0])));

(async () => {
  const source = fs.readFileSync(path.join(root, 'lib/i18n_inline.js'), 'utf8').replaceAll('\r\n', '\n'), listeners = [], languages = [];
  const full = fs.readFileSync(path.join(root, 'lib/i18n.js'), 'utf8').replaceAll('\r\n', '\n');
  const complete = {}; vm.runInNewContext(full, complete);
  const {fullLocaleSource, readLocales} = await import('../ui/scripts/build-locales.mjs');
  const strings = readLocales();
  assert.equal(full, fullLocaleSource(strings), 'the full runtime matches its JSON sources and template');
  assert.equal(JSON.stringify(complete.ImageSaverI18n.STRINGS), JSON.stringify(strings), 'the generated catalogue preserves every JSON key and string');
  const {inlineLocaleSource} = await import('../ui/scripts/inline-locales.mjs');
  assert.equal(source, inlineLocaleSource(strings, full), 'inline catalogue matches its JSON sources');
  assert(Buffer.byteLength(source) < 65000, 'inline labels exclude the full application text');
  const chrome = { i18n: { getUILanguage: () => 'en' }, storage: { local: { get: async () => ({ uiLanguage: 'en' }) }, onChanged: { addListener: fn => listeners.push(fn) } } };
  const context = vm.createContext({ chrome });
  vm.runInContext(source, context);
  const catalogue = context.ImageSaverI18n, key = Object.keys(catalogue.STRINGS.en).find(k=>catalogue.t('en',k)!==catalogue.t('ru',k));
  for (const lang of catalogue.LANGS) for (const key of Object.keys(catalogue.STRINGS.en)) {
    assert.equal(catalogue.t(lang, key, {n:3,action:'Save'}), complete.ImageSaverI18n.t(lang, key, {n:3,action:'Save'}), `${lang}: ${key}`);
  }
  assert(key, 'the catalogue has translated text, apart from unchanged brand names');
  const follower = catalogue.follow(chrome, { language: 'en' }, lang => languages.push(lang));
  const element = { textContent: '' };
  follower.label(element, 'textContent', key);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element.textContent, catalogue.t('en', key));
  vm.runInContext(source, context);
  vm.runInContext(source, context);
  assert.equal(context.ImageSaverI18n, catalogue, 'reinjection preserves catalogue identity');
  assert.equal(listeners.length, 1, 'reinjection does not recreate existing followers');
  listeners[0]({ uiLanguage: { newValue: 'ru' } }, 'local');
  assert.equal(follower.current(), 'ru');
  assert.equal(element.textContent, catalogue.t('ru', key), 'existing labels still follow language changes');
  assert.notEqual(catalogue.t('en', key), catalogue.t('ru', key));
  assert.deepEqual(languages, ['en', 'ru']);
  listeners[0]({ uiLanguage: { newValue: 'en' } }, 'local');
  assert.equal(element.textContent, catalogue.t('en', key));
  console.log(`PASS ${checks} URL/frame contracts, private viewer asset scope and catalogue reinjection`);
})().catch(error => { console.error(error); process.exitCode = 1; });
