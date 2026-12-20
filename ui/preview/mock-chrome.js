// Page-preview mock of the extension APIs the UI uses. NOT part of the extension and never shipped: ui/scripts/preview-server.mjs
// injects it into popup/quick.html and popup/popup.html for ordinary-page previews (screenshots, layout checks). A page
// preview is not an extension-popup test: there is no background worker, no real storage and no real notifications.
// Scenario: ?scenario=mixed|active|empty|invite|dismissed|error|long|failures|history-off  (default: mixed)
(function () {
  var params = new URLSearchParams(location.search);
  var scenario = params.get('scenario') || 'mixed';
  var config = window.__MEDIALATCH_PREVIEW_CONFIG || {};
  var NOW = scenario==='showcase'?Date.UTC(2026,9,23,10):Date.now();
  var seq = 0;

  function rec(over) {
    seq++;
    var base = {
      id: 'op-prev-' + String(seq).padStart(4, '0'),
      createdAt: NOW - (20 - seq) * 61000,
      updatedAt: NOW - (20 - seq) * 61000 + 2500,
      state: 'complete',
      site: 'example.com',
      sourceHost: 'cdn.example.com',
      filename: 'picture-' + seq + '.jpg',
      filenameKind: 'actual',
      postUrl: 'https://x.com/someone/status/' + (1000000000 + seq),
      output: { type: 'pic', ext: '.jpg', evidence: 'verified_mime', mime: 'image/jpeg', sizeBytes: 184320 + seq * 1000, sizeKind: 'measured' },
      seen: true
    };
    for (var k in over) base[k] = over[k];
    return base;
  }
  var failure = function (stage, category, extra) { return Object.assign({ stage: stage, category: category, code: '', status: null, downloadError: '' }, extra || {}); };

  var records = [];
  if (scenario === 'mixed' || scenario === 'failures' || scenario === 'history-off' || scenario === 'long') {
    records = [
      rec({ filename: 'sunset-over-the-bay.jpg', site: 'pixiv.net' }),
      rec({ state: 'complete', filename: 'loop-animation.gif', site: 'x.com', conversion: 'x_tweet_video_gif', output: { type: 'gif', ext: '.gif', evidence: 'converted_output', mime: 'image/gif', sizeBytes: 2457600, sizeKind: 'measured', frames: 48 } }),
      rec({ state: 'complete', filename: 'clip.mp4', site: 'reddit.com', output: { type: 'video', ext: '.mp4', evidence: 'verified_mime', mime: 'video/mp4', sizeBytes: 9437184, sizeKind: 'measured' } }),
      rec({ state: 'failed', filename: '', site: 'zerochan.net', seen: scenario !== 'failures', output: { type: 'unknown' }, failure: failure('verify', 'invalid_content', { status: 200 }) }),
      rec({ state: 'interrupted', filename: 'partial-download.webm', filenameKind: 'intended', site: 'example.com', seen: scenario !== 'failures', output: { type: 'video', ext: '.webm', evidence: 'filename_hint' }, failure: failure('download', 'download_interrupted', { downloadError: 'NETWORK_FAILED' }) }),
      rec({ state: 'cancelled', filename: 'cancelled-by-user.png', output: { type: 'pic', ext: '.png', evidence: 'filename_hint' }, failure: failure('download', 'cancelled') }),
      rec({ state: 'saving', filename: 'in-progress.jpg', filenameKind: 'intended', output: { type: 'unknown' } })
    ];
  }
  // Every manager state at once (fixture values, not measured transfers): byte progress with and without a total, the preparation
  // and post-transfer stages, a retained local file, an uncertain export and the terminal states.
  var activeJobs = null;
  if (scenario === 'active') {
    records = [
      rec({ state: 'complete', filename: 'harbour-at-night-4k.jpg', site: 'pixiv.net' }),
      rec({ state: 'failed', filename: 'rate-limited-clip.mp4', site: 'reddit.com', output: { type: 'video', ext: '.mp4', evidence: 'filename_hint' }, failure: failure('download', 'http_error', { status: 403, code: 'HTTP_403' }) })
    ];
    activeJobs = [
      { id: 'job-receiving', filename: 'mountain-timelapse-2160p.mp4', state: 'receiving', received: 41943040, total: 104857600, speed: 3145728, error: '' },
      { id: 'job-unknown', filename: 'live-capture.webm', state: 'receiving', received: 5242880, total: null, speed: 1048576, error: '' },
      { id: 'job-resolving', op: 'job-resolving', managed: false, filename: '', state: 'resolving', received: 0, total: null, speed: 0, error: '' },
      { id: 'job-converting', op: 'job-converting', managed: false, filename: 'reddit-hls-video.mp4', state: 'converting', received: 0, total: null, speed: 0, error: '' },
      { id: 'job-validating', filename: 'artwork-original.png', state: 'validating', received: 3355443, total: 3355443, speed: 0, error: '' },
      { id: 'job-exporting', filename: 'gallery-07.webp', state: 'exporting', received: 1153434, total: 1153434, speed: 0, error: '' },
      { id: 'job-queued', filename: 'queued-after-the-others.gif', state: 'queued', received: 0, total: null, speed: 0, error: 'RATE_LIMIT' },
      { id: records[0].id, filename: records[0].filename, state: 'complete', received: 2621440, total: 2621440, speed: 0, error: '' },
      { id: records[1].id, filename: records[1].filename, state: 'failed', received: 0, total: null, speed: 0, error: 'HTTP_403' },
      { id: 'job-retained', filename: 'prepared-but-not-exported.jpg', state: 'failed', received: 2097152, total: 2097152, speed: 0, ready: true, error: 'EXPORT_FAILED' },
      { id: 'job-uncertain', filename: 'could-not-confirm.mp4', state: 'failed', received: 7340032, total: 7340032, speed: 0, ready: true, error: 'EXPORT_UNCERTAIN' },
      { id: 'job-cancelled', filename: 'cancelled-by-user.png', state: 'cancelled', received: 0, total: null, speed: 0, error: 'CANCELLED' }
    ];
  }
  // Several owning sites, a post batch, authors, a long hash name, an unknown site and a "constructor" site value; previews are
  // drawn locally in the page (fixture values, not measured transfers or real site images).
  var groupJobs = null, groupBatches = [];
  if (scenario === 'groups') {
    var t0 = NOW - 40 * 60000, n = 0;
    var job = function (site, filename, over) { n++; return Object.assign({ id: 'job-g' + n, op: 'op-g' + n, site: site, filename: filename, state: 'complete', received: 180000 + n * 37000, total: 180000 + n * 37000, speed: 0, error: '', createdAt: t0 + n * 60000, downloadId: 100 + n }, over || {}); };
    var xa = { site: 'x', id: 'sco_ttie', name: 'sco_ttie' };
    groupBatches = [{ id: 'batch-g1', site: 'x', count: 4, saved: 3, failed: 1, cancelled: 0, skipped: 0, remaining: 0, createdAt: t0 + 9 * 60000, author: xa }];
    groupJobs = [
      job('yandex.ru', 'F-45-153.jpg'),
      job('google.com', 'JSRBIH1m.png'),
      job('anime-pictures', '27a55b65e55cc59880d49cba642adaac.jpg'),
      job('e-shuushuu', 'shuushuu-1121397.png'), job('e-shuushuu', 'shuushuu-1121398.jpg'), job('e-shuushuu', 'shuushuu-1121399.jpg'), job('e-shuushuu', 'shuushuu-1121400.png'),
      job('x', 'GxQ8b1aWAAAzm2c.jpg', { author: xa, postUrl: 'https://x.com/sco_ttie/status/1', batch: 'batch-g1', batchIndex: 0 }),
      job('x', 'GxQ8b1bWYAA4vTe.jpg', { author: xa, postUrl: 'https://x.com/sco_ttie/status/1', batch: 'batch-g1', batchIndex: 1 }),
      job('x', 'GxQ8b1cXEAAp0Lm.mp4', { author: xa, postUrl: 'https://x.com/sco_ttie/status/1', batch: 'batch-g1', batchIndex: 2 }),
      job('x', 'GxQ8b1dWsAA9qXy.jpg', { state: 'failed', error: 'HTTP_403', received: 0, total: null, author: xa, postUrl: 'https://x.com/sco_ttie/status/1', batch: 'batch-g1', batchIndex: 3 }),
      job('reddit', 'AQMU2Fpn7vH3xKk9QeZt1mWc0RrBdYsL4uNjE8aGfTiOpVwXyZ6ZciufW.mp4', { author: { site: 'reddit', id: 'u_artist', name: 'u_artist' } }),
      job('gelbooru', 'da2c3e79ce077a129608778253807658.jpg'), job('gelbooru', 'ab12cd34ef56ab12cd34ef56ab12cd34.png'), job('gelbooru', 'f00dbabe00112233445566778899aabb.gif'),
      job('constructor', 'prototype-test.jpg'),
      job('unknown-site', 'image_1792615603015.jpg', { state: 'receiving', received: 3355443, total: 8388608, speed: 1258291, downloadId: undefined })
    ];
  }
  if (scenario === 'showcase') {
    var sampleTime=Date.UTC(2026,9,23,10), sampleNames=['alpine-lake.jpg','evening-hills.png','ocean-loop.gif','cloud-study.mp4','forest-light.webp','city-in-blue.jpg'];
    groupJobs=sampleNames.map(function(name,i){return {id:'job-g'+(i+1),op:'op-showcase-'+(i+1),site:['x','x','reddit','reddit','pixiv','pixiv'][i],filename:name,state:'complete',received:524288+i*131072,total:524288+i*131072,speed:0,error:'',createdAt:sampleTime-i*60000,downloadId:101+i};});
  }
  if(groupJobs)records=groupJobs.map(function(j){var video=/\.(mp4|webm)$/i.test(j.filename),gif=/\.gif$/i.test(j.filename);return rec({id:j.op,site:j.site,filename:j.filename,author:j.author,postUrl:j.postUrl,state:j.state==='receiving'?'saving':j.state,output:{type:video?'video':gif?'gif':'pic',ext:video?'.mp4':gif?'.gif':'.jpg',evidence:'filename_hint',sizeBytes:j.state==='complete'?j.total:null,sizeKind:j.state==='complete'?'measured':'none'},failure:j.state==='failed'?failure('download','http_error',{status:403,code:'HTTP_403'}):undefined})});
  records.reverse();
  if (scenario === 'long') records.unshift(rec({ filename: 'this-is-an-extremely-long-file-name-that-keeps-going-and-going-for-the-sake-of-the-layout-test-0123456789-0123456789-0123456789.jpg', site: 'a-very-long-subdomain.example-gallery-site.com' }));

  var local = { historyEnabled: scenario !== 'history-off' && scenario !== 'invite' && scenario !== 'dismissed', historyInviteDismissed: scenario === 'dismissed' };
  if(config.lang)local.uiLanguage=config.lang;
  if(config.theme)local.uiTheme=config.theme;
  var listeners = [];
  var tabs = [];

  var stats = null;
  // A locally drawn WebP preview per job (the real worker returns its own cached WebP): never a network image.
  function preview(m) {
    if (!groupJobs || !m || !/^job-g\d+$/.test(m.id) || m.id === 'job-g14') return '';
    var c = document.createElement('canvas'); c.width = c.height = 64; var g = c.getContext('2d'), k = Number(m.id.slice(5));
    var grad = g.createLinearGradient(0, 0, 64, 64); grad.addColorStop(0, 'hsl(' + (k * 47 % 360) + ' 75% 60%)'); grad.addColorStop(1, 'hsl(' + ((k * 47 + 120) % 360) + ' 70% 35%)');
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64); g.fillStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.arc(44, 18, 9, 0, 7); g.fill();
    if(scenario==='showcase'){g.fillStyle='rgba(10,18,50,.6)';g.beginPath();g.moveTo(0,54);g.lineTo(18,27);g.lineTo(35,48);g.lineTo(47,35);g.lineTo(64,57);g.lineTo(64,64);g.lineTo(0,64);g.fill();}
    return c.toDataURL('image/webp', 0.7);
  }
  function reply(action, m) {
    if (scenario === 'error') throw new Error('MESSAGING_DOWN');
    if (activeJobs && (action === 'DOWNLOADS_LIST' || action === 'DOWNLOADS_COMMAND')) return { success: true, paused: false, jobs: activeJobs };
    if (groupJobs && (action === 'DOWNLOADS_LIST' || action === 'DOWNLOADS_COMMAND')) return { success: true, paused: false, jobs: groupJobs.slice().reverse(), batches: groupBatches };
    if (action === 'DEBUG_LIST' || action === 'DEBUG_CLEAR')return {success:true,events:[],retained:0,persisted:0,dropped:0,expired:0};
    if (action === 'THUMBNAIL_GET') return { success: true, data: preview(m) };
    if(scenario==='showcase' && action==='IMAGE_PREVIEW_CHECK'){var selected=groupJobs.find(function(j){return j.id===m.id && j.op===m.op;});return selected?{success:true,id:selected.id,op:selected.op,filename:selected.filename,directory:false,gallery:groupJobs.slice(0,2)}:{success:false};}
    if (action === 'DOWNLOADS_LIST' || action === 'DOWNLOADS_COMMAND') return {success:true,paused:false,jobs:records.map(function(r){return {id:r.id,filename:r.filename || 'media',state:r.state==='saving'?'receiving':r.state==='interrupted'?'failed':r.state,received:r.output.sizeBytes || 0,total:r.state==='saving'?null:r.output.sizeBytes || null,speed:0,error:r.failure?.code || '',ready:false};})};
    if (action === 'FEEDBACK_LIST' || action === 'FEEDBACK_MARK_SEEN' || action === 'FEEDBACK_CLEAR') {
      if (action === 'FEEDBACK_MARK_SEEN') records.forEach(function (r) { r.seen = true; });
      return { success: true, records: records.slice() };
    }
    if (action === 'STATISTICS_LIST' || action === 'STATISTICS_CLEAR') { if (!stats || action === 'STATISTICS_CLEAR') stats = window.ImageSaverFeedback.computeStats(action === 'STATISTICS_CLEAR' ? [] : records); return {success:true, stats:stats, sites:Object.fromEntries([...new Set(records.map(r=>r.site))].map(site=>[site,window.ImageSaverFeedback.computeStats(action==='STATISTICS_CLEAR'?[]:records.filter(r=>r.site===site))])), imported:0}; }
    return undefined;
  }

  window.chrome = {
    runtime: {
      id: 'preview',
      getManifest: function () { return { name: config.name || 'MediaLatch', version: config.version || 'preview' }; },
      getURL: function (p) { return location.origin + '/' + p; },
      sendMessage: function (m) { try { return Promise.resolve(reply(m.action, m)); } catch (e) { return Promise.reject(e); } },
      onMessage: { addListener: function () {}, removeListener: function () {} }
    },
    storage: {
      local: {
        get: function (defaults) { return Promise.resolve(Object.assign({}, defaults || {}, local)); },
        set: function (v) {
          var changes = {};
          Object.keys(v).forEach(function (k) { changes[k] = { oldValue: local[k], newValue: v[k] }; });
          Object.assign(local, v);
          listeners.forEach(function (cb) { cb(changes, 'local'); });
          return Promise.resolve();
        }
      },
      onChanged: { addListener: function (cb) { listeners.push(cb); } }
    },
    tabs: { create: function (o) { tabs.push(o.url); console.log('[preview] tabs.create ' + o.url); return Promise.resolve({ id: 1 }); } }
  };
  // Timing hook for ui/preview/measure.html: the moment the first result row (old or new markup) exists.
  new MutationObserver(function (_, observer) {
    if (document.querySelector('.fb-head, [data-slot="result-item"]')) { window.__listShownAt = performance.now(); observer.disconnect(); }
  }).observe(document, { childList: true, subtree: true });
  // Handles for driving a preview by hand (never used by the extension itself).
  window.__preview = { scenario: scenario, records: records, local: local, tabs: tabs, rec: rec };
})();
