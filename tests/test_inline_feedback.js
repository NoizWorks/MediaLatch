'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
require('../lib/feedback.js');
require('../lib/sites.js');
require('../worker/download_manager.js');

const key = 'a'.repeat(64);
const attempt = 'b'.repeat(32);
const job = (id, state, extra = {}) => ({
  id: 'job-' + id, op: 'op-' + id, filename: id + '.jpg', state, createdAt: 1,
  source: '', exportUrl: '', prepared: false, sourceKey: 'proof', received: 1, total: 1,
  inlineKey: key, inlineAttempt: attempt, inlineTotal: 2, ...extra
});
function manager(jobs) {
  let stored = {jobs: structuredClone(jobs), batches: [], paused: true};
  return MediaLatchDownloads.createManager({
    store: {get: async () => stored, set: async value => { stored = structuredClone(value); }},
    sleep: async () => {}, id: () => 'new-job'
  });
}

async function main() {
  const confirmed = manager([job('one', 'complete'), job('two', 'complete')]);
  assert.deepEqual(await confirmed.inlineStatus(key), {state: 'saved', saved: 2, total: 2});
  assert.equal(await confirmed.inlineStatus(undefined), null);
  assert.equal(await confirmed.inlineStatus(key, 'forged'), null);
  assert(!JSON.stringify(await confirmed.list()).includes('inlineKey'), 'private identity is absent from public jobs');
  assert(!JSON.stringify(await confirmed.backupHistory()).includes(key), 'portable backups do not grant identity evidence');
  assert.deepEqual(await manager([job('one', 'complete')]).inlineStatus(key), {state: 'unknown', saved: 1, total: 2}, 'missing retained members never claim a fully saved album');
  assert.deepEqual(await manager([job('one', 'complete'), job('two', 'failed')]).inlineStatus(key), {state: 'failed', saved: 1, total: 2});
  assert.deepEqual(await manager([job('one', 'complete'), job('two', 'queued')]).inlineStatus(key), {state: 'saving', saved: 1, total: 2}, 'only confirmed exports count during progress');
  assert.equal(await manager([job('archive', 'complete', {archived: true})]).inlineStatus(key), null);
  assert.equal(await manager([job('old', 'complete', {inlineKey: undefined})]).inlineStatus(key), null);
  const newest = [job('old', 'complete', {inlineTotal: 1}), job('new', 'failed', {inlineAttempt: 'c'.repeat(32), inlineTotal: 1})];
  assert.equal((await manager(newest).inlineStatus(key)).state, 'failed', 'latest attempt wins over older success');
  const mixed = manager([
    job('first', 'complete', {inlineTotal: 3}),
    job('other', 'complete', {inlineAttempt: 'c'.repeat(32), inlineTotal: 1}),
    job('uncertain', 'failed', {inlineTotal: 9, error: 'EXPORT_UNCERTAIN'}),
    job('pending', 'queued', {inlineTotal: 9})
  ]);
  assert.deepEqual(await mixed.inlineStatus(key, attempt), {state: 'saving', saved: 1, total: 3}, 'active precedes uncertainty and oldest matching total wins');
  assert.deepEqual(await mixed.inlineStatus(key, 'c'.repeat(32)), {state: 'saved', saved: 1, total: 1}, 'explicit attempt selects older or newer rows independently');
  assert.equal(await mixed.inlineStatus(key, ''), null);
  assert.deepEqual(await manager([job('uncertain', 'failed', {error: 'EXPORT_UNCERTAIN'}), job('failed', 'failed')]).inlineStatus(key), {state: 'unknown', saved: 0, total: 2}, 'uncertainty precedes failure');
  assert.deepEqual(await manager([job('saved', 'complete', {inlineTotal: 1}), job('active', 'queued', {inlineTotal: 2})]).inlineStatus(key), {state: 'saved', saved: 1, total: 1}, 'complete count precedes active state');
  assert.deepEqual(await manager([job('legacy', 'complete', {inlineAttempt: undefined, inlineTotal: 1})]).inlineStatus(key), {state: 'saved', saved: 1, total: 1}, 'undefined latest attempt remains selectable');
  const fallback = manager([job('format', 'complete', {inlineTotal: 1, inlineFormat: 'gif', mime: 'video/mp4'})]);
  assert.equal((await fallback.inlineStatus(key)).state, 'unknown', 'an MP4 fallback never marks the GIF command saved');
  const gif = manager([job('format', 'complete', {inlineTotal: 1, inlineFormat: 'gif', mime: 'image/gif'})]);
  assert.equal((await gif.inlineStatus(key)).state, 'saved');

  const source = fs.readFileSync('background.js', 'utf8');
  const context = {
    crypto: webcrypto, TextEncoder, console,
    chrome: {storage: {local: {get: async defaults => defaults}}},
    dbgCidOf: () => '', dbg() {},
    inlineAsk: async () => ({ok: true, media: {type: 'video', url: 'https://video.example/private.mp4?signature=EXACT'}}),
    inlineRefuse: async () => { context.refused++; },
    refused: 0, captures: 0, saves: 0, queries: 0,
    downloadManager: {inlineStatus: async () => { context.queries++; return {state: 'saved', saved: 1, total: 1}; }},
    feedbackTracker: {get: async () => null}
  };
  const helpers = source.slice(source.indexOf('const inlineDestinations ='), source.indexOf('function inlineCloudPage('));
  const inline = fs.readFileSync('worker/inline_save.js', 'utf8');
  const start = inline.indexOf('async function runInlineSingle(');
  const runner = inline.slice(start, inline.indexOf('// "Save all (N)"', start));
  const expose = [
    'captureInlineDestination = async () => { captures++; return null; };',
    'this.prepare = prepareInlineFeedback;',
    'this.run = runInlineSingle;',
    'this.binding = media => inlineRequests.get(media);'
  ].join('\n');
  vm.runInNewContext(helpers + '\n' + runner + expose, context);
  const route = {
    scope: 'x.inline', phase: 'save', ask: {}, why: () => '', warn: () => [],
    senderOk: (m, s) => s.documentId === 'owned' && /^[a-f0-9]{32}$/.test(m.token),
    sanitize: raw => raw?.type === 'video' ? raw : null,
    run: async (_tab, _sender, media) => { context.saves++; assert(context.binding(media)?.key); }
  };
  const message = {token: attempt, saveTarget: 'local', inlineStatusOnly: true};
  const sender = {documentId: 'owned', tab: {id: 1}};
  const reply = await context.run(route, message, sender);
  assert.equal(reply.inlineStatus.state, 'saved');
  assert.equal(context.saves, 0);
  assert.equal(context.captures, 0, 'inspection does not capture a destination');
  assert.equal(await context.run(route, message, {...sender, documentId: 'foreign'}), false);
  assert.equal(context.queries, 1, 'a rejected sender cannot query history');
  await context.run(route, {...message, inlineStatusOnly: false, inlineFormat: 'gif'}, sender);
  assert.equal(context.saves, 1);
  assert.equal(context.captures, 1);
  const mp4 = await context.prepare('x.inline:save', {type: 'video', url: 'https://video.example/a.mp4'}, {...message, inlineFormat: 'mp4'});
  const converted = await context.prepare('x.inline:save', {type: 'video', url: 'https://video.example/a.mp4'}, {...message, inlineFormat: 'gif'});
  assert.notEqual(mp4.key, converted.key, 'format receipts cannot masquerade as one another');
  const oldStream=await context.prepare('tiktok.inline:save',{item:'12345678',stream:'blob:old'},message);
  const newStream=await context.prepare('tiktok.inline:save',{item:'12345678',stream:'blob:new'},message);
  assert.equal(oldStream.key,newStream.key,'a newly proven player session keeps the same immutable TikTok item identity');
  await assert.rejects(context.prepare('x.inline:save', {type: 'image'}, {...message, inlineFormat: 'gif'}), /INVALID_FORMAT/);
  context.chrome.storage.local.get = async () => ({askMp4Format: false});
  await assert.rejects(context.prepare('x.inline:save', {type: 'video'}, {...message, inlineFormat: 'gif'}), /CANCELLED/);
  const {createRequire} = require('node:module');
  const {JSDOM} = createRequire(require('node:path').resolve('ui/package.json'))('jsdom');
  const dom = new JSDOM('<div id="control"><span class="glyph"></span><button id="cloud">Cloud</button></div><video></video>', {url: 'https://www.tiktok.com/@owner/video/12345678', runScripts: 'outside-only', pretendToBeVisual: true});
  const w = dom.window, control = w.document.querySelector('#control'), media = w.document.querySelector('video');
  const store = new Map(), inspections = [];
  let stream = 'blob:https://www.tiktok.com/one';
  const freeze = () => ({ref: new WeakRef(media), card: new WeakRef(control), item: '12345678', stream, href: w.location.href, at: Date.now()});
  w.chrome = {
    runtime: {id: 'fixture', onMessage: {addListener() {}}, sendMessage: async message => {
      if (message.action === 'INLINE_CLOUD_CAPABILITIES') return {success: true, inlineFeedback: true, providers: [], revision: 1, epoch: 'fixture'};
      inspections.push(message);
      return {inlineStatus: {state: 'unknown'}};
    }},
    storage: {local: {get: async () => ({})}, onChanged: {addListener() {}}},
    i18n: {getUILanguage: () => 'en'}
  };
  try {
    w.eval(fs.readFileSync('lib/i18n.js', 'utf8'));
    w.eval(fs.readFileSync('lib/share_links.js', 'utf8'));w.eval(fs.readFileSync('content/content_copy_kit.js', 'utf8'));
    const feedback = w.MediaLatchCopyKit.saveFeedback(control, {freeze, store, action: 'TIKTOK_INLINE_SAVE', glyph: '.glyph'});
    await new Promise(resolve => setTimeout(resolve, 5));
    assert(inspections.length > 0 && inspections.every(m => m.inlineStatusOnly === true));
    assert.equal(store.size, 0, 'inspection tokens are released without touching active capture tokens');
    let resolve;
    feedback.track(freeze(), new Promise(done => { resolve = done; }));
    assert.equal(control.getAttribute('data-medialatch-save-state'), 'saving');
    stream = 'blob:https://www.tiktok.com/recycled';
    resolve({received: true, inlineStatus: {state: 'saved'}});
    await new Promise(done => setTimeout(done, 0));
    assert(!control.hasAttribute('data-medialatch-save-state'), 'a late response cannot mark a recycled video saved');
    feedback.track(freeze(), Promise.resolve({received: true, inlineStatus: {state: 'saved'}}));
    await new Promise(done => setTimeout(done, 0));
    assert.equal(control.getAttribute('data-medialatch-save-state'), 'saved');
    assert(control.getAttribute('aria-label').includes('Saved before'));
    assert.equal(control.querySelector('#cloud').textContent, 'Cloud', 'feedback touches only the original save glyph');
    feedback.track(freeze(), Promise.reject(Error('disconnected')));
    await new Promise(done => setTimeout(done, 0));
    assert.equal(control.getAttribute('data-medialatch-save-state'), 'failed');
    for (const event of ['pointerleave', 'blur']) {
      let finish;
      feedback.track(freeze(), new Promise(done => { finish = done; }));
      control.dispatchEvent(new w.Event(event));
      assert(!control.hasAttribute('aria-busy'), event + ' clears abandoned busy presentation');
      assert(!control.hasAttribute('data-medialatch-save-state'));
      finish({received: true, inlineStatus: {state: 'saved'}});
      await new Promise(done => setTimeout(done, 0));
      assert(!control.hasAttribute('aria-busy'));
    }
  } finally { w.close(); }
  console.log('PASS inline feedback: durable confirmed identity, partial progress, formats, no archive/IPC leaks, sender-bound read-only probes');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
