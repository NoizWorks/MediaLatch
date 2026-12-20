const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const root = { structuredClone, console };
vm.createContext(root);
for (const p of ['lib/feedback.js', 'lib/sites.js', 'worker/statistics.js', 'worker/feedback_tracker.js']) vm.runInContext(fs.readFileSync(p, 'utf8'), root);
const FB = root.ImageSaverFeedback;
function memory(initial = {}) {
  let state = initial.state, ops = new Map(initial.ops || []), deny = false;
  return {
    async update(fn) {
      if (deny) throw Error('WRITE_FAILED');
      const next = new Map(ops); let value;
      fn(state && structuredClone(state), { get: (id, cb) => cb(next.get(id)), put: (id, v) => next.set(id, v), clear: () => next.clear(), save: v => { value = v; } });
      state = structuredClone(value); ops = next; return structuredClone(state);
    },
    fail: v => { deny = v; },
    data: () => ({ state, ops }),
  };
}
const rec = (id, createdAt = 10, state = 'complete') => FB.sanitizeRecord({ id, createdAt, updatedAt: createdAt, state, site: 'reddit', filename: 'private.jpg', output: { type: 'pic', ext: '.jpg', mime: 'image/jpeg', evidence: 'verified_mime', sizeBytes: 30, sizeKind: 'measured' } });
(async () => {
  for (const [site, expected] of [['danbooru','danbooru'],['gelbooru','gelbooru'],['pawchive.pw','pawchive'],['generic.example','other'],[undefined,'unattributed'],['unknown-site','unattributed']]) assert.equal(root.MediaLatchStatistics.siteOf({site}),expected);
  {
    const clock=Date.now(), idb=require('./helpers/idb.cjs')(), ST=root.MediaLatchStatistics;
    const photo={...rec('op-bucket-board',clock-36*3600000),updatedAt:clock-2*3600000,site:'danbooru'};
    const pin={...rec('op-bucket-pin',clock-4000),site:'pinterest',output:{type:'video',sizeBytes:31,sizeKind:'measured'}};
    const other={...rec('op-bucket-second-board',clock-3000),site:'gelbooru',output:{type:'pic',sizeBytes:100,sizeKind:'estimated'}};
    const original=FB.computeStats([photo]);
    // v1 stores already hold the private count but lack completion times. A retained job with no ledger entry is not added.
    await ST.database(idb).update((_raw,tx)=>{
      tx.put(photo.id,{site:photo.site,stats:original});
      tx.save({stats:original,sites:{danbooru:original},clearedAt:0,imported:0});
    });
    let retained=[{...photo,updatedAt:clock-1000},pin,photo],reads=0,failRead=true;
    const make=()=>ST.createStatistics({indexedDB:idb,now:()=>clock,legacy:async()=>null,retained:async()=>{reads++;if(failRead)throw Error('READ_FAILED');return retained;},isEnabled:async()=>true});
    const state=make();
    await assert.rejects(state.prepareActivity(),/READ_FAILED/,'queue removal waits for recoverable backfill');
    failRead=false;
    await state.prepareActivity();
    const pre=await state.list();
    assert.equal(pre.stats.success,1);
    assert.equal(Object.values(pre.activity.daily).flatMap(Object.keys).join(),'danbooru');
    assert.equal(Object.keys(pre.activity.hourly)[0],String(Math.floor(photo.updatedAt/3600000)*3600000),'terminal feedback time wins over the later queue cleanup');
    await Promise.all([state.record(pin),state.record(other),state.record({...photo,updatedAt:clock})]);
    const {activityBuckets}=await import('../ui/src/core/activity.js');
    for(const period of ['24h','7d','30d']){
      const sum=site=>activityBucketsFor(site).reduce((a,b)=>[a[0]+b.count,a[1]+b.bytes,a[2]+b.known,a[3]+b.videoBytes],[0,0,0,0]);
      const activity=(await state.list()).activity;
      const activityBucketsFor=site=>activityBuckets(activity,period,clock,site);
      assert.deepEqual(sum('booru'),[2,30,1,0]);
      assert.deepEqual(sum('pinterest'),[1,31,1,31]);
    }
    const saved=(await state.list()).activity;
    retained=[];
    assert.equal(JSON.stringify((await make().list()).activity),JSON.stringify(saved),'aggregate storage is independent of retained queue rows');
    assert.equal(reads,2,'only the unsuccessful seed requires a second source read');
    const backup=await state.backup();
    assert.equal(JSON.stringify(backup.activity),JSON.stringify(saved));
    const invalid=structuredClone(backup),hourly=Object.values(invalid.activity.hourly).find(rows=>rows.pinterest);
    hourly.pinterest.count++;
    await assert.rejects(state.restore(invalid),/BACKUP_INVALID/,'restored buckets cannot exceed the compatible site statistics');
    const {activity,...oldBackup}=backup;
    await state.restore(oldBackup);
    assert.equal((await state.list()).stats.success,3,'legacy statistics backups remain restorable');
    assert.equal(JSON.stringify((await state.list()).activity),'{"hourly":{},"daily":{}}','a legacy backup supplies no dated data');
    await state.clear();await state.record(pin);
    assert.equal(JSON.stringify((await make().list()).activity),'{"hourly":{},"daily":{}}','reset and late completion share one clear fence');
    await state.restore(backup);
    assert.equal(JSON.stringify((await make().list()).activity),JSON.stringify(saved),'backup restores recent aggregates');
  }
  // A proof-only correction replaces the old contribution even while its first delivery is still pending.
  {
    const mem=memory(),stats=root.MediaLatchStatistics.createStatistics({storage:mem,now:()=>1e6,legacy:async()=>null,isEnabled:async()=>true});
    let saved,seq=0,release,releaseComplete;const held=new Promise(r=>release=r),heldComplete=new Promise(r=>releaseComplete=r),delivered=[];
    const tracker=root.ImageSaverFeedbackTracker.createTracker({now:()=>1e6,genId:()=>`op-confirm-${++seq}`,storage:{get:async()=>saved,set:async(k,v)=>{saved=structuredClone(v);}},onFinished:async r=>{delivered.push(r.state);if(delivered.length===1)await held;if(delivered.length===2)await heldComplete;await stats.record(r);}});
    await tracker.ready();const id=await tracker.begin({site:'reddit'});await tracker.fail(id,{stage:'save',code:'EXPORT_UNCERTAIN'});
    const info={id,exportId:'file:job-confirm'},item={id:info.exportId,state:'complete',fileSize:7,filename:'actual.png'},output={type:'pic',mime:'image/png',evidence:'verified_mime'};
    assert.equal(await tracker.confirmExport({...info,exportId:'foreign'},item,output),false);
    assert.equal(await tracker.confirmExport(info,{...item,state:'unknown'},output),false);
    let acknowledged=false;const correction=tracker.confirmExport(info,item,output).then(result=>{acknowledged=true;return result;});
    assert.equal((await tracker.get(id)).state,'complete');assert.equal(acknowledged,false);
    release();for(let i=0;i<20 && delivered.length<2;i++)await new Promise(setImmediate);
    assert.deepEqual(delivered,['failed','complete']);assert.equal(acknowledged,false,'the superseding completion must also be durably delivered');
    releaseComplete();assert.equal(await correction,true);await tracker.flush();
    assert.equal((await stats.list()).stats.total,1);assert.equal((await stats.list()).stats.success,1);
    assert.equal(await tracker.confirmExport(info,item,output),true,'repeated proof acknowledges the same completed operation');
    assert.deepEqual(delivered,['failed','complete'],'idempotent proof does not emit another completion');
    // Session diagnostics can disappear on browser restart; recreate only the same validated operation identity/time.
    const lost='op-confirm-lost';await stats.record({...rec(lost,1e6-1,'failed'),failure:{category:'outcome_unknown'}});
    assert.equal(await tracker.confirmExport({id:lost,createdAt:1e6-1,site:'reddit',exportId:77},{...item,id:77},output),true);
    await tracker.flush();assert.equal((await stats.list()).stats.total,2);assert.equal((await stats.list()).stats.success,2);
    assert.equal((await tracker.get(lost)).downloadId,77);
    const ordinary=await tracker.begin({site:'reddit'});await tracker.fail(ordinary,{stage:'download',code:'NETWORK_FAILED'});
    assert.equal(await tracker.confirmExport({id:ordinary,exportId:77},{...item,id:77},output),false,'ordinary failures are not rewritten by this recovery');
    await tracker.flush();await stats.clear();
    assert.equal(await tracker.confirmExport({id:'op-confirm-preclear',createdAt:1e6-1,site:'reddit',exportId:78},{...item,id:78},output),true);
    await tracker.flush();assert.equal((await stats.list()).stats.total,0,'a reconstituted old operation still respects the clear fence');
  }
  // A queue confirmation may not acknowledge a swallowed session write or failed counter delivery.
  {
    let saved,denySession=false,denyCounters=false,deliveries=0;
    const tracker=root.ImageSaverFeedbackTracker.createTracker({now:()=>1e6,genId:()=> 'op-confirm-write',storage:{get:async()=>saved,set:async(k,v)=>{if(denySession)throw Error('SESSION_FAILED');saved=structuredClone(v);}},onFinished:async()=>{deliveries++;if(denyCounters)throw Error('COUNTERS_FAILED');}});
    await tracker.ready();const id=await tracker.begin({site:'reddit'});await tracker.fail(id,{stage:'save',code:'EXPORT_UNCERTAIN'});await tracker.flush();
    const info={id,exportId:7},item={id:7,state:'complete',fileSize:7,filename:'same.png'};
    denySession=true;await assert.rejects(tracker.confirmExport(info,item),/FEEDBACK_STORAGE_FAILED/);await tracker.flush();
    denySession=false;assert.equal(await tracker.confirmExport(info,item),true);assert.equal(saved.ops[0].state,'complete');
    const second=root.ImageSaverFeedbackTracker.createTracker({now:()=>1e6,genId:()=> 'op-confirm-counters',storage:{get:async()=>null,set:async()=>{}},onFinished:async()=>{deliveries++;if(denyCounters)throw Error('COUNTERS_FAILED');}});
    await second.ready();const next=await second.begin({site:'reddit'});await second.fail(next,{stage:'save',code:'EXPORT_UNCERTAIN'});await second.flush();
    denyCounters=true;await assert.rejects(second.confirmExport({...info,id:next},item),/FEEDBACK_HISTORY_PENDING/);
    assert.equal((await second.get(next)).historyPending,true);
    denyCounters=false;const before=deliveries;assert.equal(await second.confirmExport({...info,id:next},item),true);assert.equal(deliveries,before+1);
  }
  const storage = memory(); let enabled = true, clock = 1e6, legacyReads = 0;
  const deps = { storage, now: () => clock, legacy: async () => { legacyReads++; return { entries: [rec('old-op'), rec('old-op')], clearedAt: 0 }; }, isEnabled: async () => enabled };
  const make = () => root.MediaLatchStatistics.createStatistics(deps);
  let s = make();
  assert.equal((await s.list()).stats.total, 1); assert.equal(legacyReads, 1);
  for (let i = 0; i < 80; i++) await s.record(rec('new-op-' + i));
  assert.equal((await s.list()).stats.total, 81, 'no old 50-entry limit');
  clock += 30 * 86400000; assert.equal((await s.list()).stats.total, 81, 'no seven-day expiration');
  s = make(); await s.record(rec('new-op-2')); assert.equal((await s.list()).stats.total, 81, 'restart replay once');
  await s.record(rec('new-op-2', 10, 'failed')); const updated = (await s.list()).stats;
  assert.equal(updated.total, 81); assert.equal(updated.success, 80); assert.equal(updated.failed, 1);
  enabled = false; await s.record(rec('off-op')); assert.equal((await s.list()).stats.total, 81);
  storage.fail(true); await assert.rejects(s.clear()); storage.fail(false); assert.equal((await s.list()).stats.total, 81);
  await s.clear(); enabled = true; await s.record(rec('new-op-2')); assert.equal((await s.list()).stats.total, 0, 'pre-clear replay never resurrects');
  await s.record(rec('after-clear', clock + 1)); assert.equal((await s.list()).stats.total, 1);
  assert.equal(legacyReads, 1, 'clear/restart do not import old data again');
  assert(!JSON.stringify([...storage.data().ops]).includes('private.jpg'), 'compact dedup ledger has no filename');
  const concurrent = Array.from({ length: 20 }, (_, i) => s.record(rec('concurrent-' + i, clock + 2)));
  await Promise.all(concurrent); assert.equal((await s.list()).stats.total, 21, 'serialized completions do not lose totals');
  const bad = root.MediaLatchStatistics.createStatistics({ ...deps, storage: memory(), legacy: async () => { throw Error('READ_FAILED'); } });
  await assert.rejects(bad.list(), /READ_FAILED/);
  const idb = require('./helpers/idb.cjs')();
  const nativeAdapter = root.MediaLatchStatistics.database(idb);
  const durable = root.MediaLatchStatistics.createStatistics({ ...deps, storage: nativeAdapter, legacy: async () => null });
  await durable.list();
  idb.hold = true;
  let acknowledged = false;
  const commit = durable.record(rec('tx-operation', clock + 3)).then(() => { acknowledged = true; });
  while (!idb.commits.length) await new Promise(r => setImmediate(r));
  assert.equal(acknowledged, false, 'request success is not transaction acknowledgement');
  idb.hold = false; idb.commits.shift()(); await commit;
  idb.fail = true; await assert.rejects(durable.record(rec('aborted-op', clock + 4)), /IDB_ABORT/);
  assert.equal((await durable.list()).stats.total, 1, 'abort commits neither ledger nor counters');
  const resumed = root.MediaLatchStatistics.createStatistics({ ...deps, storage: root.MediaLatchStatistics.database(idb), legacy: async () => null });
  await resumed.record(rec('tx-operation', clock + 3)); assert.equal((await resumed.list()).stats.total, 1, 'IDB adapter survives a fresh service instance');
  // ---- STATISTICS-OUTBOX-01: a contribution that could not be written survives a full browser restart ----
  {
    const bag = new Map(); let readFails = false, writeFails = false, writes = 0, enabledNow = true, t = 1e6;
    const outbox = { get: async () => { if (readFails) throw Error('OUTBOX_READ'); return structuredClone(bag.get('k')); }, set: async v => { if (writeFails) throw Error('OUTBOX_WRITE'); writes++; if (v) bag.set('k', structuredClone(v)); else bag.delete('k'); } };
    const stored = () => (bag.get('k')?.items || []).map(i => i.id).sort();
    const fresh = mem => root.MediaLatchStatistics.createStatistics({ storage: mem, outbox, now: () => t, legacy: async () => null, isEnabled: async () => enabledNow });
    const mem = memory(); let st = fresh(mem); await st.list();
    // a normal save never touches the outbox
    await st.record(rec('out-op-0')); assert.equal(writes, 0, 'a successful write leaves no outbox trace'); assert.equal(stored().length, 0);
    // write failure: the caller still sees the failure, the obligation is durable and holds only aggregate fields
    mem.fail(true); await assert.rejects(st.record(rec('out-op-1')), /WRITE_FAILED/);
    assert.deepEqual(stored(), ['out-op-1']);
    const text = JSON.stringify([...bag.values()]);
    assert(!/private|http|jpg|filename|noticeTarget|downloadId/.test(text), 'the outbox keeps no address, filename or route: ' + text);
    assert.deepEqual(Object.keys(bag.get('k').items[0]).sort(), ['createdAt', 'id', 'output', 'site', 'state', 'updatedAt']);
    assert.deepEqual(Object.keys(bag.get('k').items[0].output).sort(), ['evidence', 'sizeBytes', 'sizeKind', 'type']);
    // browser restart: session state is gone, only the stored outbox and a fresh worker remain
    mem.fail(false); st = fresh(mem); assert.equal(await st.recover(), true); assert.equal((await st.list()).stats.success, 2, 'recovered once next to the earlier save');
    assert.equal(stored().length, 0, 'acknowledged items leave the outbox'); assert.equal(await st.recover(), false); assert.equal((await st.list()).stats.success, 2, 'a second replay counts nothing');
    assert.equal((await st.list()).stats.size.knownBytes, 60, 'recovered item carries the measured size');
    // the tracker retry of the same operation after the outbox already landed it is the same contribution
    mem.fail(true); await assert.rejects(st.record(rec('out-op-2'))); mem.fail(false); await st.record(rec('out-op-2')); await st.record(rec('out-op-2'));
    assert.equal((await st.list()).stats.success, 3, 'retry plus replay is one contribution'); assert.equal(stored().length, 0);
    // duplicate failing IDs and concurrent completions: one item per operation, latest state wins, nothing lost
    mem.fail(true);
    await Promise.allSettled([rec('out-op-3'), rec('out-op-3', 10, 'failed'), ...Array.from({ length: 5 }, (_, i) => rec('out-par-' + i))].map(r => st.record(r)));
    assert.equal(stored().length, 6); assert.equal(bag.get('k').items.find(i => i.id === 'out-op-3').state, 'failed');
    mem.fail(false); st = fresh(mem); assert.equal((await st.list()).stats.total, 9, 'list replays the waiting items before it answers (3 recorded + 6 waiting)');
    assert.equal(stored().length, 0); assert.equal((await st.list()).stats.failed, 1);
    // a replay that fails keeps every item and reports the failure
    mem.fail(true); await assert.rejects(st.record(rec('out-op-4'))); await assert.rejects(fresh(mem).recover(), /WRITE_FAILED/); assert.deepEqual(stored(), ['out-op-4']);
    mem.fail(false);
    // opt-out is authoritative: nothing is queued while off, and waiting items are discarded rather than counted
    enabledNow = false; assert.equal(await st.record(rec('out-off-1')), false); assert.deepEqual(stored(), ['out-op-4']);
    const before = (await mem.update((s, tx) => tx.save(s))).stats.total; assert.equal(await fresh(mem).recover(), false);
    assert.equal(stored().length, 0, 'opt-out releases the waiting items'); assert.equal((await mem.update((s, tx) => tx.save(s))).stats.total, before);
    enabledNow = true;
    // clear and restore fences: an item older than the boundary can never come back, and a failing outbox cannot revive it
    mem.fail(true); await assert.rejects(st.record(rec('out-old-1', 10))); mem.fail(false);
    t += 1000; writeFails = true; await st.clear(); writeFails = false; assert.deepEqual(stored(), ['out-old-1'], 'a failed outbox release leaves the stored copy');
    assert.equal(await fresh(mem).recover(), true); assert.equal(stored().length, 0); assert.equal((await st.list()).stats.total, 0, 'the clear fence rejects the old item');
    mem.fail(true); await assert.rejects(st.record(rec('out-old-2', 10))); mem.fail(false);
    const snapshot = await st.backup(); t += 1000; await st.restore(snapshot); assert.equal(stored().length, 0, 'restore releases stored items'); assert.equal((await st.list()).stats.total, 0);
    // malformed stored data is ignored item by item, never counted and never thrown
    bag.set('k', { v: 1, items: [null, 5, 'x', { id: 'x' }, { id: 'out-bad-1', createdAt: 'z', state: 'complete' }, { id: 'out-bad-2', createdAt: t + 5, state: 'saving' }, { id: 'out-good-1', createdAt: t + 5, state: 'complete', site: 'reddit', output: { type: 'pic', evidence: 'verified_mime', sizeBytes: 7, sizeKind: 'measured' }, url: 'https://example.invalid/private.jpg' }] });
    assert.equal(await fresh(mem).recover(), true); assert.equal((await st.list()).stats.total, 1); assert.equal((await st.list()).stats.size.knownBytes, 7);
    bag.set('k', { v: 1, items: 'nope' }); assert.equal(await fresh(mem).recover(), false); bag.set('k', 42); assert.equal(await fresh(mem).recover(), false);
    bag.delete('k');
    // an unreadable outbox is never overwritten: the direct write still counts, the stored items stay for the next replay
    bag.set('k', { v: 1, items: [{ id: 'out-keep-1', createdAt: t + 9, state: 'complete', site: 'reddit', output: { type: 'pic', evidence: 'verified_mime', sizeBytes: 3, sizeKind: 'measured' } }] });
    readFails = true; assert.equal(await st.record(rec('out-direct-1', t + 9)), true); assert.deepEqual(stored(), ['out-keep-1']);
    mem.fail(true); await assert.rejects(st.record(rec('out-direct-2', t + 9)), /WRITE_FAILED/); assert.deepEqual(stored(), ['out-keep-1'], 'unreadable store untouched on failure too');
    mem.fail(false); readFails = false; assert.equal((await st.list()).stats.total, 3, 'replay applies the kept item (1 + direct + kept)'); assert.equal(stored().length, 0);
    // an unwritable outbox cannot turn a failed write into success or lose the tracker retry
    writeFails = true; mem.fail(true); await assert.rejects(st.record(rec('out-nw-1', t + 9)), /WRITE_FAILED/); assert.equal(stored().length, 0); writeFails = false; mem.fail(false);
    await st.record(rec('out-nw-1', t + 9)); assert.equal((await st.list()).stats.total, 4, 'the retry lands exactly once');
    // the outbox is bounded; items beyond the bound are not stored (the caller still sees the failure)
    mem.fail(true); for (let i = 0; i < 205; i++) await st.record(rec('out-cap-' + String(i).padStart(3, '0'), t + 20)).catch(() => {});
    assert.equal(stored().length, 200); mem.fail(false);
    // Private browsing hosts become a finite aggregate bucket; replay preserves missing-site attribution.
    bag.delete('k'); mem.fail(true);
    await assert.rejects(st.record({ ...rec('out-private', t + 30), site: 'private-gallery.example' }));
    await assert.rejects(st.record({ ...rec('out-no-site', t + 30), site: '' }));
    assert.equal(bag.get('k').items[0].site, 'other'); assert.equal(bag.get('k').items[1].site, 'unattributed');
    assert(!JSON.stringify(bag.get('k')).includes('private-gallery'));
    mem.fail(false); await fresh(mem).recover();
    assert.equal((await st.list()).sites.unattributed.success, 1, 'missing site stays unattributed after replay');
    // A failed acknowledgement cannot cause a STATISTICS_CHANGED -> list -> replay notification loop.
    let changes = 0;
    const notifying = root.MediaLatchStatistics.createStatistics({ storage: mem, outbox, now: () => t, legacy: async () => null, isEnabled: async () => true, changed: () => changes++ });
    mem.fail(true); await assert.rejects(notifying.record(rec('out-loop-1', t + 40))); mem.fail(false); writeFails = true;
    await notifying.list(); assert.equal(changes, 1);
    const counted = (await notifying.list()).stats.total;
    for (let i = 0; i < 5; i++) assert.equal((await notifying.list()).stats.total, counted);
    assert.equal(changes, 1, 'already-counted pending items emit no repeated change event');
    writeFails = false; await notifying.recover();
    // Future versions and oversized payloads are neither replayed nor overwritten.
    for (const raw of [{ v: 2, items: [rec('out-future', t + 50)] }, { v: 1, items: Array.from({ length: 201 }, () => rec('out-large', t + 50)) }]) {
      bag.set('k', raw); const prior = structuredClone(raw);
      assert.equal(await notifying.recover(), false);
      mem.fail(true); await assert.rejects(notifying.record(rec('out-refuse', t + 50))); mem.fail(false);
      assert.equal(JSON.stringify(bag.get('k')), JSON.stringify(prior));
    }
    bag.set('k', { v: 1, items: [{ ...rec('out-invalid', t + 50), state: 'invented' }] });
    assert.equal(await notifying.recover(), false, 'an invalid state never becomes a fabricated failure');
    // without an outbox the previous behavior is unchanged
    const plain = root.MediaLatchStatistics.createStatistics({ storage: memory(), now: () => 1e6, legacy: async () => null, isEnabled: async () => true });
    await plain.list(); assert.equal(await plain.record(rec('out-plain-1')), true); assert.equal(await plain.recover(), false);
  }
  // ---- STATISTICS-BY-SITE-01: site buckets ----
  const { SITES, siteOf, add } = root.MediaLatchStatistics;
  // UA-05: the canonical site record (lib/sites.js) keeps every persisted id and its order, the Booru view group and the folder domains the three lists held separately before
  assert.equal(JSON.stringify(SITES), JSON.stringify(['x', 'reddit', 'pixiv', 'redgifs', 'pawchive', 'zerochan', 'anime-pictures', 'danbooru', 'rule34', 'safebooru', 'gelbooru', 'realbooru', 'xbooru', 'hypnohub', 'tbib', 'curveybooru', 'inkbooru', 'mspabooru', 'scatbooru', 'yakui', 'e621', 'yande.re', 'konachan', 'e-shuushuu', 'sankaku', 'tenor', 'giphy', 'wikimedia', 'vk', 'instagram', 'tiktok', 'pinterest', 'other', 'unattributed']), 'statistics bucket ids and their order (vk, instagram, tiktok appended; nothing reordered)');
  assert.equal(JSON.stringify(root.MediaLatchSites.SITES.filter((site) => site.booru).map((site) => site.id)), JSON.stringify(['danbooru', 'rule34', 'safebooru', 'gelbooru', 'realbooru', 'xbooru', 'hypnohub', 'tbib', 'curveybooru', 'inkbooru', 'mspabooru', 'scatbooru', 'yakui', 'e621', 'yande.re', 'konachan', 'sankaku']), 'the Booru view group');
  assert.equal(JSON.stringify(Object.fromEntries(root.MediaLatchSites.SITES.filter((site) => site.domains).map((site) => [site.id, site.domains]))), JSON.stringify({ x: ['x.com', 'twitter.com', 'twimg.com'], reddit: ['reddit.com', 'redd.it'], pixiv: ['pixiv.net', 'pximg.net'], redgifs: ['redgifs.com'], zerochan: ['zerochan.net'], 'anime-pictures': ['anime-pictures.net'], danbooru: ['donmai.us'], rule34: ['rule34.xxx'], safebooru: ['safebooru.org'], gelbooru: ['gelbooru.com'], realbooru: ['realbooru.com'], xbooru: ['xbooru.com'], hypnohub: ['hypnohub.net'], tbib: ['tbib.org'], curveybooru: ['curveybooru.com'], inkbooru: ['inkbooru.com'], mspabooru: ['mspabooru.com'], yakui: ['yakui.ru'], e621: ['e621.net', 'e926.net', 'e6ai.net'], 'yande.re': ['yande.re'], konachan: ['konachan.com', 'konachan.net'], 'e-shuushuu': ['e-shuushuu.net'], sankaku: ['sankakucomplex.com', 'sankaku.app'], tenor: ['tenor.com'], giphy: ['giphy.com'], wikimedia: ['wikimedia.org', 'wikipedia.org'], vk: ['vk.com', 'vk.ru', 'vkvideo.ru', 'vkuserphoto.ru', 'userapi.com'], instagram: ['instagram.com'], tiktok: ['tiktok.com'], pinterest: ['pinterest.com','pinimg.com'] }), 'folder domains');
  const at = (id, site, createdAt = 10, state = 'complete') => FB.sanitizeRecord({ ...rec(id, createdAt, state), site });
  const reconciled = (state, label) => {
    let sum = FB.computeStats([]);
    for (const id of SITES) sum = add(sum, state.sites[id]);
    same(sum, state.stats, label + ': overall equals the sum of the site buckets for every metric');
    same(Object.keys(state.sites), [...SITES], label + ': every category has a bucket, in the shared order');
  };
  const same = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);
  const total = (state, id) => state.sites[id].total;
  assert.equal(siteOf({site:'danbooru'}),'danbooru','supported boards must have their own bucket');
  assert.equal(siteOf({site:'zerochan'}),'zerochan','supported galleries must have their own bucket');
  assert.equal(siteOf({site:'tenor'}),'tenor','supported GIF services must have their own bucket');
  assert.equal(siteOf({site:'pawchive.pw'}),'pawchive','the admitted Pawchive owner has its own bucket');
  const refused = async () => { throw Error('LEGACY_MUST_NOT_BE_READ'); };
  const make2 = (store, extra = {}) => root.MediaLatchStatistics.createStatistics({ storage: store, now: () => clock, legacy: refused, isEnabled: async () => enabled, ...extra });
  enabled = true;
  {
    // Earlier store: no buckets, bare per-operation contributions. Migration keeps every count whole as unattributed.
    const old = [rec('mig-op-1'), rec('mig-op-2', 10, 'failed'), rec('mig-op-3', 10, 'cancelled')];
    const store = memory({ state: { stats: FB.computeStats(old), clearedAt: 5, imported: 3 }, ops: old.map(r => [r.id, FB.computeStats([r])]) });
    const m = make2(store);
    let snap = await m.list();
    same(snap.stats, FB.computeStats(old), 'migration keeps the overall totals exactly');
    same(snap.sites.unattributed, snap.stats, 'the whole earlier count is unattributed, nothing is guessed');
    assert(SITES.filter(id => id !== 'unattributed').every(id => total(snap, id) === 0));
    assert.equal(snap.clearedAt, 5); assert.equal(snap.imported, 3); reconciled(snap, 'migrated');
    await m.list(); same((await m.list()).sites, snap.sites, 'migration is idempotent');
    await m.record(at('mig-op-1', 'x')); snap = await m.list();
    assert.equal(snap.stats.total, 3, 'replaying an old-format operation does not count it twice');
    assert.equal(total(snap, 'x'), 1); assert.equal(total(snap, 'unattributed'), 2, 'the old contribution left its old bucket'); reconciled(snap, 'old op attributed');
    await m.record(at('mig-op-1', 'x')); same((await m.list()).sites, snap.sites, 'a second replay changes nothing');
    await m.record(at('mig-op-1', 'x', 10, 'failed')); snap = await m.list();
    assert.equal(snap.stats.success, 0); assert.equal(snap.stats.failed, 2); assert.equal(snap.sites.x.failed, 1, 'a correction replaces the contribution inside its bucket'); reconciled(snap, 'corrected');
    await m.record(at('mig-op-1', '', 10, 'complete')); snap = await m.list();
    assert.equal(snap.sites.x.success, 1); assert.equal(total(snap, 'unattributed'), 2, 'a replay without a site never downgrades a known one'); reconciled(snap, 'not downgraded');
    await m.record(at('mig-op-1', 'reddit')); snap = await m.list();
    assert.equal(total(snap, 'x'), 0); assert.equal(total(snap, 'reddit'), 1, 'a corrected site moves the contribution'); reconciled(snap, 'moved');
    await m.record(at('mig-op-2', '', 10, 'cancelled')); snap = await m.list();
    assert.equal(snap.sites.unattributed.failed, 0); assert.equal(snap.sites.unattributed.cancelled, 2, 'an old unattributed operation is replaced in the unattributed bucket'); reconciled(snap, 'old unattributed corrected');
    assert.equal(snap.clearedAt, 5);
    const stored = store.data().ops.get('mig-op-1');
    same(Object.keys(stored).sort(), ['at', 'day', 'site', 'stats'], 'the ledger keeps only bucket time, category and compact counts');
  }
  {
    // Categories: aliases, groups, generic hosts and unknown stay distinct; only finite categories are stored.
    const expected = { x: 'x', reddit: 'reddit', pixiv: 'pixiv', redgifs: 'redgifs', danbooru: 'danbooru', 'yande.re': 'yande.re', zerochan: 'zerochan', tenor: 'tenor', 'pawchive.pw': 'pawchive', wikimedia: 'wikimedia', vk: 'vk', 'example.com': 'other', 'cdn.example.net': 'other', constructor: 'other', 'unknown-site': 'unattributed', '': 'unattributed' };
    for (const [site, id] of Object.entries(expected)) assert.equal(siteOf({ site }), id, 'siteOf ' + (site || '(none)'));
    const store = memory(); const m = make2(store, { legacy: async () => null });
    let n = 0; for (const site of Object.keys(expected)) await m.record(at('cat-op-' + ++n, site));
    const snap = await m.list(); reconciled(snap, 'categories');
    assert.equal(total(snap, 'other'), 3); assert.equal(total(snap, 'unattributed'), 2); assert.equal(total(snap, 'danbooru'), 1); assert.equal(total(snap, 'yande.re'), 1); assert.equal(total(snap, 'pawchive'), 1); assert.equal(total(snap, 'vk'), 1); assert.equal(snap.stats.total, 16);
    const persisted = JSON.stringify([store.data().state, [...store.data().ops]]);
    assert(!/example|constructor|private\.jpg|cdn\./.test(persisted), 'no host, filename or page data is persisted, only categories');
    // a second site reaches its own bucket without touching the first
    const before = structuredClone(snap.sites.reddit); await m.record(at('cat-new', 'x')); same((await m.list()).sites.reddit, before);
    // recording off keeps every bucket
    const kept0 = structuredClone((await m.list()).sites);
    enabled = false; await m.record(at('off-site', 'pixiv')); same((await m.list()).sites, kept0, 'disabled recording preserves every bucket'); enabled = true;
    // a global clear empties every bucket, hidden and legacy ones included; a pre-clear replay never returns
    clock += 1000; const cleared = await m.clear(); reconciled(cleared, 'cleared'); assert.equal(cleared.stats.total, 0);
    assert(SITES.every(id => total(cleared, id) === 0), 'clear empties every site bucket');
    await m.record(at('cat-op-1', 'reddit', 10)); assert.equal((await m.list()).stats.total, 0, 'a pre-clear completion is not counted in any bucket');
    await m.record(at('late-op', 'reddit', clock + 1)); assert.equal(total(await m.list(), 'reddit'), 1);
    store.fail(true); await assert.rejects(m.clear()); store.fail(false);
    const kept = await m.list(); assert.equal(kept.stats.total, 1); assert.equal(total(kept, 'reddit'), 1, 'a failed clear keeps every bucket'); reconciled(kept, 'failed clear');
  }
  {
    // Legacy seed: retained owning-site metadata attributes a record; one without it stays unattributed.
    const legacy = { entries: [at('seed-a', 'x'), at('seed-b', ''), at('seed-c', 'unknown-site')], clearedAt: 0 };
    const m = make2(memory(), { legacy: async () => legacy });
    const snap = await m.list(); reconciled(snap, 'seeded');
    assert.equal(total(snap, 'x'), 1); assert.equal(total(snap, 'unattributed'), 2); assert.equal(snap.imported, 3);
  }
  {
    const idb2 = require('./helpers/idb.cjs')(); const m = make2(root.MediaLatchStatistics.database(idb2), { legacy: async () => null });
    await m.record(at('tx-op-1', 'x')); idb2.fail = true;
    await assert.rejects(m.record(at('tx-op-2', 'reddit')), /IDB_ABORT/);
    idb2.fail = true; await assert.rejects(m.record(at('tx-op-1', 'reddit', 10, 'failed')), /IDB_ABORT/);
    const snap = await m.list(); reconciled(snap, 'aborted');
    assert.equal(snap.stats.total, 1); assert.equal(total(snap, 'x'), 1); assert.equal(total(snap, 'reddit'), 0, 'an aborted transaction changes neither the overall nor any bucket');
    await m.record(at('tx-op-2', 'reddit')); assert.equal(total(await m.list(), 'reddit'), 1, 'the retry after an abort counts exactly once');
  }
  {
    // The category list covers every supported owning site that worker/download_paths.js knows, and RedGIFs inside Reddit is Reddit.
    const ctx = { console, URL }; vm.createContext(ctx);
    vm.runInContext(fs.readFileSync('lib/folder_path.js', 'utf8'), ctx);
    vm.runInContext(fs.readFileSync('lib/sites.js', 'utf8'), ctx);
    vm.runInContext('const FolderPath = globalThis.ImageSaverFolderPath; function isSameOrSubdomain(h, d) { return h === d || h.endsWith("." + d); }' + fs.readFileSync('worker/download_paths.js', 'utf8') + ';globalThis.__rules = FOLDER_SITE_RULES; globalThis.__owner = determineOwningWebsite;', ctx);
    for (const [site] of ctx.__rules) if (site !== 'google' && site !== 'yandex') assert.notEqual(siteOf({ site }), 'other', 'the supported site ' + site + ' has a statistics category');
    const owner = (pageUrl, resolvedUrl = '') => siteOf({ site: ctx.__owner({ pageUrl, resolvedUrl }) });
    assert.equal(owner('https://www.reddit.com/r/gifs/comments/abc/', 'https://thumbs2.redgifs.com/clip.mp4'), 'reddit', 'Reddit-embedded RedGIFs belongs to Reddit');
    assert.equal(owner('https://www.redgifs.com/watch/clip'), 'redgifs');
    assert.equal(owner('https://twitter.com/a/status/1'), 'x'); assert.equal(owner('https://mobile.twitter.com/a/status/1'), 'x'); assert.equal(owner('https://sh.reddit.com/r/a/'), 'reddit');
    assert.equal(owner('https://some.generic.example/post/1', 'https://pbs.twimg.com/a.jpg'), 'other', 'an embedded media host never gives the site');
    assert.equal(owner('', ''), 'unattributed');
  }
  {
    // A user may have loaded the grouped candidate: splitting its buckets cannot discard already counted data.
    const groups={booru:FB.computeStats([at('group-board','danbooru')]),galleries:FB.computeStats([at('group-gallery','zerochan')]),gifs:FB.computeStats([at('group-gif','tenor')])};
    const all=Object.values(groups).reduce((sum,part)=>add(sum,part),FB.computeStats([]));
    const store=memory({state:{stats:all,clearedAt:0,imported:0,sites:groups},ops:Object.entries(groups).map(([site,stats])=>['group-'+site,{site,stats}])});
    const m=make2(store);let snap=await m.list();
    same(snap.stats,all,'splitting grouped counters keeps overall totals');
    same(snap.sites.unattributed,all,'past grouped counts cannot be guessed into individual sites');reconciled(snap,'split groups');
    await m.record(at('group-booru','danbooru'));snap=await m.list();
    assert.equal(snap.stats.total,3);assert.equal(snap.sites.danbooru.total,1);assert.equal(snap.sites.unattributed.total,2);reconciled(snap,'group replay');
    await m.record(at('group-booru','danbooru'));same((await m.list()).stats,snap.stats,'grouped replay stays idempotent');
  }
  const { createStatistics: createUi } = await import(require('node:url').pathToFileURL(require('node:path').resolve('ui/src/core/statistics.js')).href);
  let rejectRead, preferenceEvent, messageEvent;
  const chrome = {
    storage: { local: { get: () => new Promise((_, reject) => { rejectRead = reject; }), set: async () => {} }, onChanged: { addListener: fn => { preferenceEvent = fn; }, removeListener() {} } },
    runtime: { sendMessage: async () => ({ success: true, stats: FB.computeStats([]) }), onMessage: { addListener: fn => { messageEvent = fn; }, removeListener: fn => { if (messageEvent === fn) messageEvent = null; } } },
  };
  const ui = createUi({ chrome });
  preferenceEvent({ historyEnabled: { newValue: true } }, 'local'); rejectRead(Error('OLD_READ'));
  await ui.ready;
  assert.equal(ui.store.getState().enabled, true); assert.equal(ui.store.getState().error, '', 'stale failed read cannot contradict the newer preference');
  ui.dispose(); assert.equal(messageEvent, null, 'page close removes live statistics subscription');
  {
    // Site view: a local selection that survives refreshes, refresh failures and a clear; a missing bucket is never filled from the overall figures.
    const bucket = (success, failed = 0) => FB.computeStats([...Array.from({ length: success }, (_, i) => rec('ui-ok-' + i)), ...Array.from({ length: failed }, (_, i) => rec('ui-bad-' + i, 10, 'failed'))]);
    const snap = (reddit, x) => ({ success: true, imported: 0, stats: add(reddit, x), sites: Object.fromEntries(SITES.map(id => [id, id === 'reddit' ? reddit : id === 'x' ? x : FB.computeStats([])])) });
    let reply = snap(bucket(2), bucket(1, 1)), fail = false, failClear = false, listener, calls = [];
    const chromeSites = {
      storage: { local: { get: async () => ({ historyEnabled: true }), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } },
      runtime: { id:'extension',getURL:p=>`chrome-extension://extension/${p}`,sendMessage: async m => { calls.push(m.action); if (m.action === 'STATISTICS_CLEAR') return failClear ? { success: false } : { ...snap(FB.computeStats([]), FB.computeStats([])), stats: FB.computeStats([]) }; if (fail) throw Error('LOST'); return reply; }, onMessage: { addListener: fn => { listener = fn; }, removeListener() {} } },
    };
    const sc = createUi({ chrome: chromeSites }); await sc.ready;
    let st = sc.store.getState();
    assert.equal(st.site, 'all'); assert.equal(Object.keys(st.sites).length, 18, 'board buckets share a single presentation category (VK, Instagram, TikTok appended)'); assert('instagram' in st.sites && 'tiktok' in st.sites); assert('booru' in st.sites && !('danbooru' in st.sites));
    sc.selectSite('nope'); assert.equal(sc.store.getState().site, 'all', 'an unknown site cannot be selected');
    sc.selectSite('reddit'); assert.equal(sc.store.getState().site, 'reddit'); assert.equal(sc.store.getState().sites.reddit.total, 2);
    const worker={id:chromeSites.runtime.id,url:chromeSites.runtime.getURL('background.js')};
    const beforeBroadcast=calls.length;
    for(const sender of [undefined,{...worker,id:'other'},{id:worker.id},{...worker,tab:{id:1}},{...worker,url:chromeSites.runtime.getURL('offscreen.html')}])listener({action:'STATISTICS_CHANGED'},sender);
    await new Promise(r=>setImmediate(r));
    assert.equal(calls.length,beforeBroadcast,'missing, foreign and non-worker senders cannot refresh statistics');
    reply = snap(bucket(3), bucket(1, 1)); listener({ action: 'STATISTICS_CHANGED' },worker); await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
    st = sc.store.getState(); assert.equal(st.site, 'reddit', 'a refresh keeps the selected site'); assert.equal(st.sites.reddit.total, 3); assert.equal(st.stats.total, 5);
    fail = true; listener({ action: 'STATISTICS_CHANGED' },worker); await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
    st = sc.store.getState(); assert.equal(st.site, 'reddit'); assert.equal(st.error, 'statistics.loadFailed'); assert.equal(st.sites.reddit.total, 3, 'a failed refresh keeps the last good bucket'); assert.equal(st.status, 'ready');
    fail = false; reply = snap(bucket(4), bucket(1, 1)); listener({ action: 'STATISTICS_CHANGED' },worker); await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
    st = sc.store.getState(); assert.equal(st.error, ''); assert.equal(st.site, 'reddit'); assert.equal(st.sites.reddit.total, 4, 'recovery restores the figures under the same selection');
    failClear = true; await sc.clear(); failClear = false; st = sc.store.getState(); assert.equal(st.error, 'statistics.clearFailed'); assert.equal(st.sites.reddit.total, 4, 'a failed clear is an error, never a fabricated zero'); assert.equal(st.site, 'reddit');
    fail = false; reply = snap(FB.computeStats([]), FB.computeStats([])); await sc.clear(); st = sc.store.getState();
    assert.equal(st.cleared, true); assert.equal(st.site, 'reddit', 'clear is global and keeps the view'); assert(Object.values(st.sites).every(s => s.total === 0) && st.stats.total === 0, 'clear empties every view');
    assert.equal(calls.filter(a => a === 'STATISTICS_CLEAR').length, 2); sc.dispose();
    // Group every board metric for display without rewriting the worker's detailed snapshot.
    const boards = [at('board-a', 'danbooru'), at('board-b', 'gelbooru', 10, 'failed'), at('board-c', 'e621')];
    reply = { success: true, stats: FB.computeStats(boards), sites: Object.fromEntries(SITES.map(id => [id, FB.computeStats(boards.filter(r => r.site === id))])) };
    const untouched = JSON.stringify(reply);
    const grouped = createUi({ chrome: chromeSites }); await grouped.ready;
    same(grouped.store.getState().sites.booru, reply.stats, 'Booru combines every metric across board sites');
    assert.equal(grouped.store.getState().sites.booru.total, 3); assert.equal(grouped.store.getState().sites.booru.failed, 1);
    grouped.selectSite('booru'); assert.equal(grouped.store.getState().site, 'booru');
    assert.equal(JSON.stringify(reply), untouched, 'presentation grouping never mutates individual stored counters'); grouped.dispose();
    // a snapshot without buckets (or with broken ones) leaves only the all-sites view
    reply = { success: true, stats: bucket(2), sites: { reddit: { total: 'x' }, x: null } };
    const bare = createUi({ chrome: chromeSites }); await bare.ready;
    assert.deepEqual(Object.keys(bare.store.getState().sites), [], 'malformed buckets are dropped'); bare.selectSite('reddit'); assert.equal(bare.store.getState().site, 'all'); assert.equal(bare.store.getState().stats.total, 2); bare.dispose();
  }
  console.log('Statistics: migration, unlimited counters, restart dedup, correction, opt-out, atomic failures, clear boundary, privacy and concurrency PASS');
})().catch(e => { console.error(e); process.exitCode = 1; });
