// Private all-time counters. Compact per-operation contributions make terminal replay idempotent;
// no media addresses, filenames, paths or owning-post links are kept here. Every count also sits in exactly one site bucket
// (a finite service category), so the overall totals always equal the sum of the buckets.
(function (root) {
  const FB = root.ImageSaverFeedback;
  const empty = () => FB.computeStats([]);
  // One finite owning-site list for worker and page (the canonical record lib/sites.js, then the two catch-alls); generic browsing hosts never get their own bucket.
  const SITES = Object.freeze([...root.MediaLatchSites.SITES.map(site => site.id), 'other', 'unattributed']);
  const siteOf = r => root.MediaLatchSites.category(r.site);
  function add(a, b, sign = 1) {
    const out = structuredClone(a);
    for (const k of Object.keys(b)) {
      if (typeof b[k] === 'number') out[k] += sign * b[k];
      else out[k] = add(out[k], b[k], sign);
    }
    return out;
  }
  // Buckets exist for every category. A state from before the buckets keeps its whole count as unattributed: nothing is guessed.
  function sited(s) {
    const previous = s.sites;
    s.sites = Object.fromEntries(SITES.map(id => [id, previous?.[id] || empty()]));
    if (!previous) s.sites.unattributed = structuredClone(s.stats);
    // A removed/grouped bucket cannot be split retrospectively; preserve its counts and ledger replays as unattributed.
    else for (const [id, stats] of Object.entries(previous)) if (!SITES.includes(id)) s.sites.unattributed = add(s.sites.unattributed, stats);
    return s;
  }
  const emptyActivity = () => ({ hourly: {}, daily: {} });
  const fresh = (clearedAt, imported = 0) => sited({ stats: empty(), activity: emptyActivity(), clearedAt, imported });
  const hour = 3600000;
  const hourStart = time => Math.floor(time/hour)*hour;
  const dayKey = time => {
    const date = new Date(time);
    return date.getFullYear()*10000 + (date.getMonth()+1)*100 + date.getDate();
  };
  function activityCutoffs(now) {
    const day = new Date(now);
    day.setDate(day.getDate() - 29);
    return { hourly: hourStart(now) - 23*hour, daily: dayKey(day.getTime()) };
  }
  function pruneActivity(activity, cutoffs) {
    for (const period of ['hourly', 'daily']) for (const key of Object.keys(activity[period])) {
      if (Number(key) < cutoffs[period]) delete activity[period][key];
    }
  }
  function addActivity(activity, e, cutoffs, sign = 1) {
    if (!e.at || !e.stats.success) return;
    const { knownBytes, measuredCount } = e.stats.size;
    for (const [period, start] of [['hourly', hourStart(e.at)], ['daily', e.day]]) {
      if (start < cutoffs[period]) continue;
      if (sign < 0 && !activity[period][start]?.[e.site]) continue;
      const sites = activity[period][start] ??= {};
      const counters = sites[e.site] ??= { count: 0, knownBytes: 0, measuredCount: 0, videoBytes: 0 };
      counters.count += sign;
      counters.knownBytes += sign*knownBytes;
      counters.measuredCount += sign*measuredCount;
      if (e.stats.types.video.total || e.stats.types.gif.total) counters.videoBytes += sign*knownBytes;
      if (!counters.count) delete sites[e.site];
      if (!Object.keys(sites).length) delete activity[period][start];
    }
  }
  // A stored contribution is { site, stats }; the earlier format was the bare stats, counted inside the unattributed bucket.
  function entry(v) {
    if (!v) return null;
    if (typeof v.total === 'number') return { site: 'unattributed', stats: v };
    return v.stats ? { site: SITES.includes(v.site) ? v.site : 'unattributed', stats: v.stats, at: v.at, day: v.day } : null;
  }
  // The only data kept for a contribution that could not be written yet: the finite fields computeStats/siteOf/the clear fence read.
  // No address, filename, path, post link, notice target or download ID; the record is rebuilt through FB.sanitizeRecord on every read.
  const pendingItem = r => ({ id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt, state: r.state, site: siteOf(r), output: { type: r.output.type, evidence: r.output.evidence, sizeBytes: r.output.sizeBytes, sizeKind: r.output.sizeKind }, ...(r.failure ? { failure: { category: r.failure.category } } : {}) });
  const OUTBOX_MAX = 200;
  function apply(s, e, sign) { s.stats = add(s.stats, e.stats, sign); s.sites[e.site] = add(s.sites[e.site], e.stats, sign); }
  function validateBackup(value) {
    const bad = () => { throw Error('BACKUP_INVALID'); };
    function counters(value, model = empty()) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join() !== Object.keys(model).sort().join()) return bad();
      const result = {};
      for (const key of Object.keys(model)) {
        if (typeof model[key] === 'object') result[key] = counters(value[key], model[key]);
        else { if (!Number.isSafeInteger(value[key]) || value[key] < 0) return bad(); result[key] = value[key]; }
      }
      return result;
    }
    function checked(value) {
      const s = counters(value);
      if (s.total !== s.success+s.failed+s.cancelled+s.unknown || s.success !== s.types.pic.total+s.types.video.total+s.types.gif.total+s.types.unknown || s.success !== s.size.measuredCount+s.size.estimatedCount+s.size.missingCount) return bad();
      for (const type of ['pic','video','gif']) if (s.types[type].verified+s.types[type].hinted > s.types[type].total) return bad();
      return s;
    }
    if (value?.format !== 'medialatch-statistics' || value.version !== 1 || !value.sites || typeof value.sites !== 'object' || Array.isArray(value.sites) || Object.keys(value.sites).length > 100 || Object.keys(value.sites).some(site=>!/^[a-z0-9.-]{1,50}$/.test(site))) return bad();
    const stats = checked(value.stats);
    // A removed service keeps its counters as unattributed; a newly added service starts at zero.
    const sites = sited({stats,sites:Object.fromEntries(Object.entries(value.sites).map(([site,s])=>[site,checked(s)]))}).sites;
    const sum = Object.values(sites).reduce((sum, s) => add(sum, s), empty());
    if (JSON.stringify(sum) !== JSON.stringify(stats)) return bad();
    const activity = emptyActivity();
    if (value.activity !== undefined) {
      if (!value.activity || Object.keys(value.activity).sort().join() !== 'daily,hourly') return bad();
      const model = { count: 0, knownBytes: 0, measuredCount: 0, videoBytes: 0 };
      for (const period of ['hourly', 'daily']) {
        const remaining = Object.fromEntries(SITES.map(site=>[site, {
          count: sites[site].success,
          knownBytes: sites[site].size.knownBytes,
          measuredCount: sites[site].size.measuredCount,
        }]));
        const buckets = value.activity[period];
        if (!buckets || typeof buckets !== 'object' || Array.isArray(buckets) || Object.keys(buckets).length > 128) return bad();
        for (const [key, rows] of Object.entries(buckets)) {
          if (!/^-?\d{1,15}$/.test(key) || !rows || typeof rows !== 'object' || Array.isArray(rows) || Object.keys(rows).some(site=>!SITES.includes(site))) return bad();
          activity[period][key] = {};
          for (const [site, row] of Object.entries(rows)) {
            const b = counters(row, model);
            if (b.count === 0 || b.measuredCount > b.count || b.videoBytes > b.knownBytes || (!b.measuredCount && b.knownBytes)) return bad();
            for (const k of Object.keys(remaining[site])) {
              remaining[site][k] -= b[k];
              if (remaining[site][k] < 0) return bad();
            }
            activity[period][key][site] = b;
          }
        }
      }
    }
    return { stats, sites, activity };
  }
  function database(idb) {
    let opening;
    const open = () => opening || (opening = new Promise((resolve, reject) => {
      const req = idb.open('medialatch-statistics', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('totals'); req.result.createObjectStore('operations'); };
      req.onerror = () => { opening = null; reject(req.error); };
      let blocked = false;
      req.onblocked = () => { blocked = true; opening = null; reject(new Error('STATISTICS_BLOCKED')); };
      req.onsuccess = () => { const db = req.result; if (blocked) { db.close(); return; } db.onversionchange = () => { db.close(); opening = null; }; resolve(db); };
    }));
    return {
      async update(fn) {
        const db = await open();
        return new Promise((resolve, reject) => {
          const tx = db.transaction(['totals', 'operations'], 'readwrite');
          const totals = tx.objectStore('totals'), ops = tx.objectStore('operations');
          let result, failure;
          const req = totals.get('current');
          req.onsuccess = () => {
            try { fn(req.result, {
              get: (id, cb) => { const r = ops.get(id); r.onsuccess = () => { try { cb(r.result); } catch (e) { failure = e; tx.abort(); } }; },
              put: (id, value) => ops.put(value, id),
              clear: () => ops.clear(),
              save: (value) => { result = value; totals.put(value, 'current'); },
            }); } catch (e) { failure = e; tx.abort(); }
          };
          tx.oncomplete = () => resolve(result);
          tx.onerror = tx.onabort = () => reject(failure || tx.error || new Error('STATISTICS_STORAGE'));
        });
      },
    };
  }
  function createStatistics(deps) {
    const storage = deps.storage || database(deps.indexedDB || root.indexedDB);
    const now = deps.now || Date.now;
    let initialized = false;
    let chain = Promise.resolve();
    const locked = fn => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };
    async function update(fn) {
      const cutoffs = activityCutoffs(now());
      let needsRetained = false;
      return storage.update((raw, tx) => {
        if (!raw?.activity) { needsRetained = Boolean(raw); throw new Error('STATISTICS_NEEDS_SEED'); }
        pruneActivity(raw.activity, cutoffs);
        fn(sited(raw), tx, cutoffs);
      }).catch(async err => {
        if (err.message !== 'STATISTICS_NEEDS_SEED') throw err;
        // A failed source read leaves the migration retryable. Only ledger-proven operations can backfill a v1 snapshot.
        const legacy = needsRetained ? null : await deps.legacy();
        const retained = needsRetained ? await deps.retained?.() : undefined;
        return storage.update((raw, tx) => {
          const state = sited(raw || fresh(legacy?.clearedAt || 0));
          if (raw?.activity) { pruneActivity(state.activity, cutoffs); fn(state, tx, cutoffs); return; }
          const unique = new Map();
          for (const source of [legacy?.entries, ...(raw ? [retained] : [])]) for (const rec of source || []) {
            const r = FB.sanitizeRecord(rec);
            // The retained sources are ordered from queue fallback to the terminal feedback timestamp.
            if (r && (raw ? r.state === 'complete' : FB.isTerminal(r.state)) && r.createdAt > state.clearedAt) unique.set(r.id, r);
          }
          state.activity = emptyActivity();
          if (!raw) {
            for (const [id, r] of unique) {
              const e = { site: siteOf(r), stats: FB.computeStats([r]), ...(r.state === 'complete' ? { at: r.updatedAt, day: dayKey(r.updatedAt) } : {}) };
              apply(state, e, 1); addActivity(state.activity, e, cutoffs); tx.put(id, e);
            }
            state.imported = unique.size;
            fn(state, tx, cutoffs);
            return;
          }
          const recent = [...unique.values()].filter(r=>r.state === 'complete' && dayKey(r.updatedAt) >= cutoffs.daily);
          let remaining = recent.length;
          if (!remaining) fn(state, tx, cutoffs);
          for (const r of recent) tx.get(r.id, value => {
            const old = entry(value);
            if (old?.stats.success) {
              const e = { ...old, at: r.updatedAt, day: dayKey(r.updatedAt) };
              addActivity(state.activity, e, cutoffs);
              tx.put(r.id, e);
            }
            if (!--remaining) fn(state, tx, cutoffs);
          });
        });
      });
    }
    // Contributions whose write failed wait in a private durable outbox (deps.outbox, chrome.storage.local) so a full browser restart cannot lose them.
    // The IndexedDB contribution stays the only counter and replaces by operation ID, so replaying an item that already landed counts nothing twice.
    // held() is null when the outbox cannot be read: an unreadable store is never overwritten.
    async function held() {
      const map = new Map();
      if (!deps.outbox) return map;
      try {
        const raw = await deps.outbox.get();
        if (raw == null) return map;
        // Unknown versions and oversized stores are preserved rather than interpreted or overwritten.
        if (raw.v !== 1 || !Array.isArray(raw.items) || raw.items.length > OUTBOX_MAX) return null;
        for (const item of raw.items) { const r = FB.sanitizeRecord(item); if (r && FB.isTerminal(item.state)) map.set(r.id, pendingItem(r)); }
        return map;
      } catch (err) { deps.log?.('statistics outbox unreadable', err && err.message); return null; }
    }
    async function keep(map) {
      if (!deps.outbox) return false;
      try { await deps.outbox.set(map.size ? { v: 1, items: [...map.values()] } : null); return true; }
      catch (err) { deps.log?.('statistics outbox unwritable', err && err.message); return false; }
    }
    // One transaction applies every contribution; the clear fence (createdAt <= clearedAt) is the same one a direct record() uses.
    const settle = async batch => {
      let changed = false;
      await update((s, tx, cutoffs) => {
      tx.save(s);
      for (const item of batch.values()) {
        const r = FB.sanitizeRecord(item);
        if (r.createdAt <= s.clearedAt) continue;
        tx.get(r.id, prev => {
          // Replace the earlier contribution in its own bucket; a known site is never downgraded by a replay that lacks it.
          const old = entry(prev), site = siteOf(r), next = { site: site === 'unattributed' && old ? old.site : site, stats: FB.computeStats([r]) };
          if (r.state === 'complete') { next.at = old?.at ?? r.updatedAt; next.day = old?.day ?? dayKey(r.updatedAt); }
          if (old && old.site === next.site && old.at === next.at && JSON.stringify(old.stats) === JSON.stringify(next.stats)) return;
          if (old) { apply(s, old, -1); addActivity(s.activity, old, cutoffs, -1); }
          apply(s, next, 1); addActivity(s.activity, next, cutoffs); tx.put(r.id, next); tx.save(s);
          changed = true;
        });
      }
      });
      return changed;
    };
    // Replays what an earlier worker or browser session left behind. Opt-out is authoritative: while recording is off the waiting items are discarded.
    async function drain() {
      const pending = await held();
      if (!pending || !pending.size) return false;
      if (!await deps.isEnabled()) { await keep(new Map()); return false; }
      const changed = await settle(pending);
      await keep(new Map());
      if (changed) deps.changed?.();
      return true;
    }
    const drained = () => drain().catch(err => deps.log?.('statistics replay failed', err && err.message));
    async function initialize() {
      if (initialized) return;
      await update((s, tx) => tx.save(s));
      initialized = true;
    }
    return {
      prepareActivity: () => initialized ? Promise.resolve() : locked(initialize),
      recover: () => locked(async () => { await initialize(); return drain(); }),
      list: () => locked(async () => { await drained(); return update((s, tx) => tx.save(s)); }),
      backup: () => locked(async () => {
        await drained();
        const s = await update((s, tx) => tx.save(s));
        return { format: 'medialatch-statistics', version: 1, stats: s.stats, sites: s.sites, activity: s.activity };
      }),
      restore: value => locked(async () => {
        const data = validateBackup(value);
        // Replace the snapshot, never add it; old pending/replayed operations cannot count it twice.
        const result = await update((s, tx, cutoffs) => { pruneActivity(data.activity, cutoffs); tx.clear(); tx.save({ ...fresh(Math.max(now(), s.clearedAt + 1)), ...data }); });
        await keep(new Map()); // the fence already rejects every older item; this only releases the stored copies
        deps.changed?.(); return result;
      }),
      record: rec => locked(async () => {
        const r = FB.sanitizeRecord(rec);
        if (!r || !FB.isTerminal(r.state) || !await deps.isEnabled()) return false;
        const pending = await held(), batch = new Map(pending || []);
        batch.set(r.id, pendingItem(r));
        try { await settle(batch); }
        catch (err) {
          // The write failed: the obligation moves to the durable outbox (older items stay), and the caller still sees the failure and retries.
          if (pending && batch.size <= OUTBOX_MAX) await keep(batch);
          throw err;
        }
        if (pending?.size) await keep(new Map());
        deps.changed?.();
        return true;
      }),
      clear: () => locked(async () => {
        const result = await update((s, tx) => { tx.clear(); tx.save(fresh(Math.max(now(), s.clearedAt + 1))); });
        await keep(new Map());
        deps.changed?.();
        return result;
      }),
    };
  }
  root.MediaLatchStatistics = Object.freeze({ createStatistics, add, database, siteOf, SITES, validateBackup });
})(globalThis);
