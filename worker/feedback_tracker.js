// feedback_tracker.js - bounded operation tracker + notifier for UX-02 / UX-04.
// Chrome APIs are injected (deps), so the same code runs in the service worker and in Node tests.
//
// Ownership: only operations created through begin() and downloads attached through attachDownload()
// are tracked. Unknown download IDs are ignored; unrelated user downloads are never searched or stored.
(function (root) {
  const FB = root.ImageSaverFeedback;
  const STORAGE_KEY = 'imageSaverFeedbackV1';

  function createTracker(deps) {
    const now = deps.now || Date.now;
    const log = deps.log || (() => {});
    let ops = [];                       // newest last
    let loaded = false;                 // the stored list was read; until then nothing is written over it
    const deferredOutcomes = new Set();
    let deferred = false;               // a write was skipped while the store was unreadable: due after the first successful read
    let chain = Promise.resolve();      // serializes every mutation (concurrent-safe read-modify-write)
    const pendingNotifications = new Set();

    function locked(fn) {
      const run = chain.then(fn, fn);
      chain = run.then(() => undefined, () => undefined);
      return run;
    }

    const find = (id) => ops.find((o) => o.id === id) || null;
    const findByDownload = (downloadId) => ops.find((o) => o.downloadId === downloadId && !FB.isTerminal(o.state)) ||
      ops.find((o) => o.downloadId === downloadId) || null;

    // A terminal record whose statistics contribution is not yet acknowledged (stored as pending or delivery in flight) is kept
    // past the age and display limits; once acknowledged it returns to ordinary retention.
    const statisticsPending = (o) => o.historyPending === true || inFlightHistory.has(o.id);
    function evict() {
      const before = ops.length;
      const cutoff = now() - FB.LIMITS.retentionMs;
      const evictable = (o) => FB.isTerminal(o.state) && !statisticsPending(o);
      ops = ops.filter((o) => !(evictable(o) && o.updatedAt < cutoff));
      while (ops.length > FB.LIMITS.maxOps) {
        const idx = ops.findIndex(evictable);
        if (idx === -1) break;
        ops.splice(idx, 1);
      }
      return ops.length !== before;
    }

    async function persist(requireWrite = false, retry = false) {
      const evicted = evict();
      let stored = false;
      // A FAILED retry of a write already announced changes nothing the manager shows (unless eviction shrank the list): announcing it would make the manager
      // reload through list(), retry again and loop while the store keeps failing. A retry that lands is announced once (the toolbar badge reads the stored list);
      // deferred is then false, so the reload that follows writes nothing.
      const announce = () => { if (!retry || evicted || stored) try { if (deps.onChange) deps.onChange(); } catch (_) {} };
      // A store that could not be read is never overwritten by the partial in-memory list (it holds operations of this session).
      if (!loaded) { if (requireWrite) throw Error('FEEDBACK_STORAGE_UNAVAILABLE'); deferred = true; announce(); return; }
      try {
        await deps.storage.set(STORAGE_KEY, { v: FB.SCHEMA_VERSION, ops });
        deferred = false;
        stored = true;
      } catch (err) {
        log('persist failed', err && err.message);
        deferred = true; // the memory list is newer than the store: the next access writes it again (gate), not some later change
        if (requireWrite) throw Error('FEEDBACK_STORAGE_FAILED');
      }
      announce();
    }

    function emitNotification(record) {
      if (!deps.notify) return;
      record.notified = true;
      const copy = JSON.parse(JSON.stringify(record));
      const p = Promise.resolve().then(() => deps.notify(copy)).catch((err) => log('notify failed', err && err.message));
      pendingNotifications.add(p);
      p.then(() => pendingNotifications.delete(p));
    }

    function finish(record, state, failure) {
      record.state = state;
      record.updatedAt = now();
      record.failure = failure || null;
      // Persist the obligation with the terminal result, before the statistics promise can outlive this worker.
      if (deps.onFinished) record.historyPending = true;
      if (state === 'failed' || state === 'interrupted') record.seen = false;
      if (!record.notified) emitNotification(record);
      emitFinished(record);
    }

    const inFlightHistory = new Map();
    // UX-03: every terminal record is offered to the history store (deduplicated there by operation id).
    function emitFinished(record) {
      if (!deps.onFinished || !record) return;
      if (inFlightHistory.has(record.id)) return inFlightHistory.get(record.id);
      const copy = JSON.parse(JSON.stringify(record));
      const p = Promise.resolve()
        .then(() => deps.onFinished(copy))
        .then(() => locked(async () => {
          await ready;
          const current = find(record.id);
          if (!current) return;
          if(current.state!==copy.state)return; // A later proven result still needs its own statistics acknowledgement.
          if (current.historyPending) {
            if (current.dismissed) ops=ops.filter(o=>o!==current);
            delete current.historyPending;
            await persist();
          }
        }))
        .catch((err) => {
          log('history failed', err && err.message);
          return locked(async () => {
            await ready;
            const current = find(record.id);
            if (!current) return;
            current.historyPending = true;
            await persist(); // also retries a failed write of the terminal pending marker
          });
        })
        .finally(() => {
          inFlightHistory.delete(record.id);
          const current=find(record.id);
          if(current?.historyPending && current.state!==copy.state)emitFinished(current);
        });
      inFlightHistory.set(record.id,p);
      pendingNotifications.add(p);
      p.then(() => pendingNotifications.delete(p));
      return p;
    }

    function recoverPendingHistory() {
      if (!deps.onFinished) return;
      for (const rec of ops) {
        if (rec.historyPending === true && FB.isTerminal(rec.state)) {
          emitFinished(rec);
        }
      }
    }

    function failureFrom(info, fallbackStage) {
      const stage = FB.STAGES.includes(info && info.stage) ? info.stage : fallbackStage;
      const input = { stage, code: info && info.code, status: info && info.status, downloadError: info && info.downloadError };
      return {
        stage,
        category: FB.classifyFailure(input),
        code: FB.normalizeCode(input.code),
        status: FB.normalizeStatus(input.status),
        downloadError: FB.normalizeCode(input.downloadError)
      };
    }

    // Policy metadata of a patch: only an allowlisted reason and finite bounded numbers are kept; anything else is ignored.
    function applyPolicy(record, patch) {
      const reason = FB.normalizeReason(patch.reason);
      if (reason) record.reason = reason;
      const duration = FB.normalizeSeconds(patch.durationSec);
      if (duration !== null) record.durationSec = duration;
      const threshold = FB.normalizeSeconds(patch.thresholdSec);
      if (threshold !== null) record.thresholdSec = threshold;
    }

    function applyOutput(record, patch) {
      if (!patch || typeof patch !== 'object') return;
      const merged = Object.assign({}, record.output, patch);
      record.output = FB.sanitizeRecord(Object.assign({}, record, { output: merged })).output;
    }

    // ---- hydration + restart reconciliation -------------------------------------------------

    // Reads the stored list. A rejected read is retried before the next tracker call; operations created meanwhile are kept after the
    // stored ones, and only the stored ones are reconciled as left over from an earlier worker.
    async function hydrate() {
      let restored;
      let pruned = false;
      const cutoff = now() - FB.LIMITS.retentionMs;
      try {
        const stored = await deps.storage.get(STORAGE_KEY);
        const list = stored && Array.isArray(stored.ops) ? stored.ops : [];
        const current = new Set(ops.map((o) => o.id));
        restored = list.map(FB.sanitizeRecord).filter((r) => r && !current.has(r.id) && !(FB.isTerminal(r.state) && r.updatedAt < cutoff && r.historyPending !== true));
        if (list.length !== restored.length) pruned = true;
      } catch (err) {
        log('hydrate failed', err && err.message);
        return;
      }
      ops = restored.concat(ops);
      if (evict()) pruned = true;
      loaded = true;
      await reconcile(restored.filter((r) => ops.includes(r)));
      // operations of this worker kept only in memory while the store was unreadable: the merged list is written now, not on some later change
      if (deferred || pruned) await persist();
      recoverPendingHistory();
    }

    // Uses the existing download ID where one is known; never re-downloads.
    async function reconcile(records) {
      let changed = false;
      for (const rec of records) {
        deferredOutcomes.delete(rec.id);
        if (FB.isTerminal(rec.state)) continue;
        if (rec.downloadId === null) {
          if(deps.getFileExportItem){
            let local;try{local=await deps.getFileExportItem(rec.id);}catch(_){deferredOutcomes.add(rec.id);continue;}
            if(local){
              if(local.state==='in_progress')continue;
              if(local.state==='complete'){applyOutput(rec,local.output);setMeasuredSize(rec,local);applyName(rec,local.filename,'actual');finish(rec,'complete',null);}
              else if(local.state==='interrupted' && local.error==='CANCELLED')finish(rec,'cancelled',failureFrom({stage:'save',code:'CANCELLED'},'save'));
              else finish(rec,'failed',failureFrom({stage:'save',code:'EXPORT_UNCERTAIN'},'save'));
              changed=true;continue;
            }
          }
          finish(rec, 'failed', failureFrom({ stage: rec.state === 'converting' ? 'convert' : 'resolve', code: 'WORKER_RESTARTED' }, 'resolve'));
          changed = true;
          continue;
        }
        let item;
        try {
          item = await deps.getDownloadItem(rec.downloadId);
        } catch (_) {
          item = undefined;
        }
        if (item === undefined) { deferredOutcomes.add(rec.id); continue; } // retry only these restored outcomes on the next access
        if (item === null) {
          finish(rec, 'failed', failureFrom({ stage: 'download', code: 'DOWNLOAD_OUTCOME_UNKNOWN' }, 'download'));
        } else if (item.state === 'complete') {
          setMeasuredSize(rec, item);
          applyName(rec, item.filename, 'actual');
          finish(rec, 'complete', null);
        } else if (item.state === 'interrupted') {
          finishInterrupted(rec, item.error);
        }
        changed = true;
      }
      if (changed) await persist();
    }

    // Actual names come from an owned DownloadItem or confirmed directory receipt; requests remain intended.
    function applyName(rec, name, kind) {
      const clean = FB.safeBasename(name);
      if (!clean) return;
      if (kind === 'actual') { rec.filename = clean; rec.filenameKind = 'actual'; }
      else if (rec.filenameKind !== 'actual') { rec.filename = clean; rec.filenameKind = 'intended'; }
    }

    function setMeasuredSize(rec, item) {
      const size = [item && item.fileSize, item && item.totalBytes, item && item.bytesReceived].find((n) => Number.isFinite(n) && n > 0);
      if (size) applyOutput(rec, { sizeBytes: size, sizeKind: 'measured' });
    }

    function finishInterrupted(rec, errorCode) {
      const code = FB.normalizeCode(typeof errorCode === 'string' ? errorCode : '');
      const failure = failureFrom({ stage: 'download', downloadError: code }, 'download');
      if (failure.category === 'cancelled') finish(rec, 'cancelled', failure);
      else finish(rec, 'interrupted', failure);
    }

    const ready = hydrate();
    // One more write attempt per access while a write is still due (a failed store.set or an earlier unreadable store); a failing store is retried by the next access, never in a loop.
    const gate = (fn) => locked(async () => { await ready; if (!loaded) await hydrate(); else if (deferredOutcomes.size) await reconcile(ops.filter(rec=>deferredOutcomes.has(rec.id))); if (loaded && deferred) await persist(false, true); return fn(); });

    // ---- public API -----------------------------------------------------------------------------

    return {
      STORAGE_KEY,
      ready: () => ready,

      /** Creates an operation in state 'resolving'. Returns its correlation ID. */
      begin(info) {
        return gate(async () => {
          const i = info || {};
          const src = FB.safeUrlParts(i.sourceUrl);
          const t = now();
          const record = FB.sanitizeRecord({
            id: String(deps.genId()),
            createdAt: t,
            updatedAt: t,
            state: 'resolving',
            site: i.site,
            author: i.author,
            postUrl: i.postUrl,
            sourceHost: src.host,
            sourceExt: src.ext,
            pageHost: FB.safeHost(i.pageUrl),
            noticeTarget: i.noticeTarget,
            expectedType: i.expectedType,
            conversion: i.conversion
          });
          if (!record) return null;
          ops.push(record);
          await persist();
          return record.id;
        });
      },

      /** Moves a non-terminal operation between resolving/converting/saving and merges safe facts. */
      stage(id, state, patch) {
        return gate(async () => {
          const rec = find(id);
          if (!rec || FB.isTerminal(rec.state)) return false;
          if (['resolving', 'converting', 'saving'].includes(state)) rec.state = state;
          const p = patch || {};
          if (p.conversion && FB.sanitizeRecord(Object.assign({}, rec, { conversion: p.conversion })).conversion === p.conversion) rec.conversion = p.conversion;
          if (p.expectedType) rec.expectedType = FB.sanitizeRecord(Object.assign({}, rec, { expectedType: p.expectedType })).expectedType;
          if (p.site) rec.site = FB.sanitizeRecord(Object.assign({}, rec, { site: p.site })).site || rec.site;
          const author = FB.safeAuthor(rec.site, p.author);
          if (author) rec.author = FB.mergeAuthor(rec.author, author);
          if (p.sourceUrl) {
            const s = FB.safeUrlParts(p.sourceUrl);
            rec.sourceHost = s.host || rec.sourceHost;
            rec.sourceExt = s.ext || rec.sourceExt;
          }
          applyPolicy(rec, p);
          applyOutput(rec, p.output);
          rec.updatedAt = now();
          await persist();
          return true;
        });
      },

      /**
       * Associates the extension's download ID with the operation and applies a terminal state that
       * already arrived (early event) or is already recorded by Chrome. Idempotent for repeated calls.
       */
      attachDownload(id, downloadId, patch) {
        return gate(async () => {
          const rec = find(id);
          if (!rec || FB.isTerminal(rec.state) || !Number.isInteger(downloadId)) return false;
          const owner = findByDownload(downloadId);
          if (owner && owner !== rec && !FB.isTerminal(owner.state)) return false;
          const p = patch || {};
          rec.downloadId = downloadId;
          rec.state = 'saving';
          if (p.fallback === true) {
            rec.fallback = true;
            rec.output = FB.sanitizeRecord(Object.assign({}, rec, { output: {} })).output; // fallback: never inherit primary evidence
            rec.filename = ''; // ... nor the primary file name
            rec.filenameKind = '';
          }
          applyName(rec, p.filename, 'intended');
          applyPolicy(rec, p);
          applyOutput(rec, p.output);
          rec.updatedAt = now();
          const early = deps.peekEarlyTerminal ? deps.peekEarlyTerminal(downloadId) : null;
          if (early && (early.state === 'complete' || early.state === 'interrupted')) {
            await terminal(rec, early.state, early.errorCode);
          } else {
            // The terminal event may have been forwarded before this ID was attached without reaching the
            // early cache (listener still awaiting storage). Ask Chrome about this owned ID only.
            let item;
            try { item = await deps.getDownloadItem(downloadId); } catch (_) { item = undefined; }
            if (item && item.state === 'complete') {
              setMeasuredSize(rec, item);
              applyName(rec, item.filename, 'actual');
              finish(rec, 'complete', null);
            } else if (item && item.state === 'interrupted') {
              finishInterrupted(rec, item.error);
            }
          }
          await persist();
          return true;
        });
      },

      /** Stores the verified owning-post link (known providers only; anything else is ignored, never guessed). */
      setPost(id, url) {
        return gate(async () => {
          const rec = find(id);
          const post = FB.safePostUrl(url);
          if (!rec || FB.isTerminal(rec.state) || !post) return false;
          rec.postUrl = post;
          await persist();
          return true;
        });
      },

      /** Records a failure observed by the pipeline. Ignored once the operation is terminal or a download is accepted. */
      fail(id, info) {
        return gate(async () => {
          const rec = find(id);
          if (!rec || FB.isTerminal(rec.state)) return false;
          if (rec.downloadId !== null && !(info && info.force)) return false; // outcome is decided by download events
          const failure = failureFrom(info, rec.state === 'converting' ? 'convert' : 'resolve');
          finish(rec, failure.category === 'cancelled' ? 'cancelled' : 'failed', failure);
          await persist();
          return true;
        });
      },

      /** Removes a not-yet-downloaded operation that turned out to be a duplicate request. */
      discard(id) {
        return gate(async () => {
          const rec = find(id);
          if (!rec || FB.isTerminal(rec.state) || rec.downloadId !== null) return false;
          ops = ops.filter((o) => o !== rec);
          await persist();
          return true;
        });
      },

      cancel(id) {
        return gate(async () => {
          const rec = find(id);
          if (!rec || FB.isTerminal(rec.state) || rec.downloadId !== null) return false;
          finish(rec, 'cancelled', failureFrom({ stage: 'save', code: 'USER_CANCELED' }, 'save'));
          await persist();
          return true;
        });
      },

      /** chrome.downloads.onChanged terminal state. Unknown, repeated and stale events are ignored. */
      completeFile(id,item,output){
        return gate(async()=>{const rec=find(id);if(!rec || FB.isTerminal(rec.state) || rec.downloadId!==null || item?.state!=='complete' || !(item.fileSize>0))return false;applyOutput(rec,output);setMeasuredSize(rec,item);applyName(rec,item.filename,'actual');finish(rec,'complete',null);await persist();return true;});
      },
      // Worker-only: the manager has rechecked its exact owned export. This corrects one outcome, not a new save attempt.
      async confirmExport(info,item,output){
        const record=await gate(async()=>{
          if(item?.state!=='complete' || !Number.isSafeInteger(item.fileSize) || item.fileSize<=0 || item.id!==info?.exportId)return false;
          let rec=find(info.id);
          if(rec && rec.downloadId!==null && rec.downloadId!==item.id)return false;
          if(rec && FB.isTerminal(rec.state) && rec.state!=='complete' && !(['failed','interrupted'].includes(rec.state) && (rec.failure?.code==='EXPORT_UNCERTAIN' || rec.failure?.category==='outcome_unknown')))return false;
          if(!rec){
            rec=FB.sanitizeRecord({id:info.id,createdAt:info.createdAt,site:info.site,author:info.author,state:'saving',downloadId:Number.isInteger(item.id)?item.id:null,notified:true});
            if(!rec)return false;ops.push(rec);
          }
          if(rec.state!=='complete'){applyOutput(rec,output);setMeasuredSize(rec,item);applyName(rec,item.filename,'actual');finish(rec,'complete',null);}
          await persist(true);return rec;
        });
        if(!record)return false;
        // Await outside the mutation gate: delivery acknowledgements acquire that same gate.
        const pending=record.historyPending && emitFinished(record);
        if(pending){
          await pending;
          const superseding=inFlightHistory.get(record.id);
          if(superseding && superseding!==pending)await superseding;
        }
        if(record.historyPending)throw Error('FEEDBACK_HISTORY_PENDING');
        return true;
      },
      downloadTerminal(downloadId, state, errorCode) {
        return gate(async () => {
          if (!Number.isInteger(downloadId)) return false;
          const rec = ops.find((o) => o.downloadId === downloadId && !FB.isTerminal(o.state));
          if (!rec) return false;
          await terminal(rec, state, errorCode);
          await persist();
          return true;
        });
      },

      markSeen(ids) {
        return gate(async () => {
          if (!Array.isArray(ids) && !(ids instanceof Set)) return false;
          const idList = Array.isArray(ids) ? ids : Array.from(ids);
          const maxOps = FB.LIMITS?.maxOps || 50;
          const idSet = new Set();
          for (const id of idList) {
            if (typeof id === 'string' && id.length > 0 && id.length <= 128) {
              idSet.add(id);
              if (idSet.size >= maxOps) break;
            }
          }
          if (idSet.size === 0) return false;
          let changed = false;
          for (const rec of ops) {
            if (idSet.has(rec.id) && !rec.seen && (rec.state === 'failed' || rec.state === 'interrupted')) {
              rec.seen = true;
              changed = true;
            }
          }
          if (changed) await persist();
          return changed;
        });
      },

      clearFinished(id) {
        return gate(async () => {
          const selected = id !== undefined ? find(id) : null;
          if (selected && !FB.isTerminal(selected.state)) throw Error('INVALID_STATE');
          const previous = ops;
          ops = ops.flatMap(o=>!FB.isTerminal(o.state) || (id!==undefined && o.id!==id)?[o]:o.historyPending===true?[{...o,dismissed:true}]:[]);
          try { await persist(id !== undefined); }
          catch (error) { ops = previous; throw error; }
        });
      },

      list() {
        return gate(async () => {
          if (evict()) await persist();
          recoverPendingHistory();
          return JSON.parse(JSON.stringify(ops.filter(o=>!o.dismissed))).reverse();
        });
      },

      get(id) {
        return gate(async () => {
          if (evict()) await persist();
          const r = find(id);
          return r ? JSON.parse(JSON.stringify(r)) : null;
        });
      },

      /** Synchronous, from memory (0 until hydrated). Used for the toolbar badge. */
      unseenFailureCount() {
        const cutoff = now() - FB.LIMITS.retentionMs;
        return ops.filter((o) => !o.dismissed && (o.state === 'failed' || o.state === 'interrupted') && !o.seen && o.updatedAt >= cutoff).length;
      },

      /** Test helper: waits for queued mutations and in-flight notifications. */
      async flush() {
        await ready;
        await chain;
        while (pendingNotifications.size) await Promise.all([...pendingNotifications]);
      }
    };

    async function terminal(rec, state, errorCode) {
      if (state === 'complete') {
        let item = null;
        try { item = await deps.getDownloadItem(rec.downloadId); } catch (_) {}
        if (item) { setMeasuredSize(rec, item); applyName(rec, item.filename, 'actual'); }
        finish(rec, 'complete', null);
      } else if (state === 'interrupted') {
        finishInterrupted(rec, typeof errorCode === 'string' ? errorCode : '');
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Notifier: at most one notification per finished operation; failures always attempted.
  // ---------------------------------------------------------------------------------------------

  function createNotifier(deps) {
    const log = deps.log || (() => {});

    async function successesEnabled() {
      try {
        const prefs = await deps.getPrefs();
        return !prefs || prefs.notifySuccess !== false;
      } catch (_) {
        return true; // storage failure: keep the documented default
      }
    }

    // UI-LOCALIZATION-01: an explicit deps.lang wins; otherwise the saved preference (deps.getLang), otherwise the browser rule:
    // Russian for a Russian browser UI, English for any other one. A failed preference read falls back to the browser rule.
    async function notificationLanguage() {
      if (deps.lang === 'en' || deps.lang === 'ru') return deps.lang;
      if (typeof deps.getLang === 'function') {
        try {
          const saved = await deps.getLang();
          if (saved === 'en' || saved === 'ru') return saved;
        } catch (_) { /* fall back to the browser language */ }
      }
      let ui = '';
      try { ui = typeof chrome !== 'undefined' && chrome.i18n && chrome.i18n.getUILanguage ? String(chrome.i18n.getUILanguage() || '') : ''; } catch (_) { ui = ''; }
      return /^ru(?:[-_]|$)/i.test(ui) ? 'ru' : 'en';
    }

    // The original viewer shows images/GIF and verified MP4 (played by the browser's own <video>).
    const mp4 = (record) => record.output?.type === 'video' && record.output?.mime === 'video/mp4';
    const previewable = (record) => ['pic', 'gif'].includes(record.output?.type) || mp4(record);
    function noticeMedia(record, lang) {
      const output = record.output || {}, type = ['pic', 'video', 'gif'].includes(output.type) ? output.type : 'unknown';
      const siteLabel = FB.siteLabel(record.site || record.sourceHost || 'MediaLatch');
      const ext = /^\.[a-z0-9]{1,8}$/i.test(output.ext || '') ? output.ext.slice(1).toUpperCase() : '';
      let size = '';
      if (record.state === 'complete' && output.sizeKind === 'measured' && Number.isFinite(output.sizeBytes)) {
        const n = output.sizeBytes, i = n >= 1e9 ? 3 : n >= 1e6 ? 2 : n >= 1e3 ? 1 : 0;
        const value = n / 1000 ** i, digits = i > 1 || (i === 1 && value < 10) ? 1 : 0;
        size = value.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US', {minimumFractionDigits:digits,maximumFractionDigits:digits}) + '\u00a0' + (lang === 'ru' ? ['Б','КБ','МБ','ГБ'] : ['B','KB','MB','GB'])[i];
      }
      return {siteLabel, mediaType:type, subtitle:[output.frameSize && output.mime==='image/png' ? `${output.frameSize} PNG` : siteLabel, output.frameSize ? '' : ext, size].filter(Boolean).join(' · ')};
    }

    // MANAGER-BATCH-NOTICES-01: one card for a post batch. `batch` is the manager's canonical summary (counts only); `record` is a
    // terminal operation of the batch that carries the notice target and is the one the card's Open manager action names. Nothing
    // here reads or waits on the tracker: the caller hands both over.
    async function notifyBatch(batch, record) {
      if (!batch || !record || !FB.isTerminal(record.state) || typeof deps.deliver !== 'function') return false;
      const settled = batch.saved + batch.failed + batch.cancelled + batch.skipped;
      if (!Number.isInteger(batch.count) || batch.count < 1) return false;
      const successEnabled = await successesEnabled();
      // With successes off, clear an earlier error after retry without creating a success card.
      const dismissBatch = !successEnabled && !batch.failed;
      const lang = await notificationLanguage();
      const I18n = root.ImageSaverI18n;
      const text = (key, ru, en, vars) => (I18n ? I18n.t(lang, key, vars) : (lang === 'en' ? en : ru));
      const site = I18n ? I18n.t(lang, 'downloads.batch.site.' + batch.site) : String(batch.site);
      const final = batch.remaining === 0;
      const parts = [];
      // a partly imported Pawchive post never says that all of its files were saved
      if (successEnabled) parts.push(final && batch.saved === batch.count && !batch.partial
        ? text('downloads.batch.allSaved', `Все файлы сохранены (${batch.count})`, `All ${batch.count} files saved`, { count: batch.count })
        : text('downloads.batch.saved', `Сохранено ${batch.saved} из ${batch.count}`, `Saved ${batch.saved} of ${batch.count}`, { saved: batch.saved, count: batch.count }));
      if (batch.failed) parts.push(text('downloads.batch.failed', `ошибок: ${batch.failed}`, `${batch.failed} failed`, { n: batch.failed }));
      if (batch.cancelled) parts.push(text('downloads.batch.cancelled', `отменено: ${batch.cancelled}`, `${batch.cancelled} cancelled`, { n: batch.cancelled }));
      if (batch.skipped) parts.push(text('downloads.batch.skipped', `пропущено: ${batch.skipped}`, `${batch.skipped} skipped`, { n: batch.skipped }));
      if (batch.remaining) parts.push(text('notice.batchRemaining', `осталось: ${batch.remaining}`, `${batch.remaining} remaining`, { n: batch.remaining }));
      if (batch.partial) parts.push(text('downloads.batch.partial', 'часть оригиналов не импортирована', 'some originals not imported'));
      const options = {
        kind: batch.failed ? 'error' : 'success',
        title: FB.sanitizeText([text('downloads.batch.title', `Пост ${site}`, `${site} post`, { site }), FB.authorLabel(batch.site, batch.author)].filter(Boolean).join(' · '), 80),
        message: FB.sanitizeText(parts.join(' · ') || text('downloads.batch.failed', 'ошибок: 0', '0 failed', { n: 0 }), 200),
        actionLabel: text('notice.openManager', 'Открыть менеджер', 'Open manager'),
        dismissLabel: text('notice.dismiss', 'Закрыть уведомление', 'Dismiss notification'),
        successEnabled,
        summaryTitle: text('notice.summaryTitle', 'Результаты загрузок', 'Download results'),
        savedLabel: text('notice.savedCount', 'Сохранено', 'Saved'),
        failedLabel: text('notice.failedCount', 'Ошибок', 'Failed'),
        batch: String(batch.id),
        ...(dismissBatch ? {dismissBatch: true} : !settled ? {updateOnly: true} : {}),
        final,
        canPreview:record.state==='complete' && previewable(record),
        previewLabel:mp4(record)?text('viewer.openVideo','Воспроизвести видео','Play video'):text('viewer.open','Открыть изображение целиком','View full image'),
        previewFailedLabel:text('viewer.failed','Не удалось открыть изображение.','Could not open the image preview.')
      };
      options.compactTitle = !final && successEnabled
        ? text('notice.savingBatch', `Сохранено ${batch.saved} из ${batch.count}…`, `Saving ${batch.saved} of ${batch.count}…`, {saved:batch.saved,count:batch.count})
        : final && batch.saved === batch.count && !batch.partial ? text('downloads.batch.allSaved', `Все файлы сохранены (${batch.count})`, `All ${batch.count} files saved`, {count:batch.count}) : options.summaryTitle;
      options.compactMessage = FB.sanitizeText([FB.siteLabel(batch.site), FB.authorLabel(batch.site, batch.author), ...(batch.saved === batch.count && !batch.partial ? [] : parts.filter(part => part !== (batch.remaining ? text('notice.batchRemaining', `осталось: ${batch.remaining}`, `${batch.remaining} remaining`, {n:batch.remaining}) : null)))].filter(Boolean).join(' · '), 240);
      options.siteLabel = FB.sanitizeText(FB.siteLabel(batch.site), 80); options.mediaType = noticeMedia(record, lang).mediaType; options.badge = String(batch.count);
      options.openLabel = text('notice.openShort', 'Открыть ↗', 'Open ↗');
      try {
        return (await deps.deliver(record, options)) === true;
      } catch (err) {
        log('notice delivery failed');
        return false;
      }
    }

    async function notify(record) {
      if (!record || !FB.isTerminal(record.state) || typeof deps.deliver !== 'function') return false;
      if (record.state === 'cancelled') return false; // the user's own action: no toast
      const isSuccess = record.state === 'complete';
      const successEnabled = await successesEnabled();
      if (isSuccess && !successEnabled) return false;
      // the special notice needs the validated policy explanation of the record itself (reason, measured duration above the fixed threshold)
      const isDurationLimitNotice = isSuccess && FB.durationLimitOf(record) !== null;
      const lang = await notificationLanguage();
      const I18n = root.ImageSaverI18n;
      const text = (key, ru, en, vars) => (I18n ? I18n.t(lang, key, vars) : (lang === 'en' ? en : ru));
      const s = FB.summarize(record, lang);
      const message = isDurationLimitNotice
        ? text('notice.durationMessage', 'Анимация превышает лимит GIF в 30 секунд. Сохранено исходное видео MP4.', 'The animation exceeds the 30-second GIF limit. Its source MP4 was saved.')
        : (isSuccess
          ? s.lines.slice(1, 4).join(' · ') // the first line names the resource, which the title already does
          : [s.explanation, s.nextStep].filter(Boolean).join(' '));
      const site = FB.siteLabel(record.site || record.sourceHost || 'MediaLatch');
      const title = isDurationLimitNotice
        ? text('notice.durationTitle', 'Сохранено как MP4', 'Saved as MP4')
        : (isSuccess ? text('notice.saved', `${site}: сохранено`, `${site}: saved`, { site }) : `MediaLatch: ${s.title}`);
      const options = {
        kind: isSuccess ? 'success' : 'error',
        title: FB.sanitizeText([title, FB.authorLabel(record.site, record.author)].filter(Boolean).join(' · '), 80),
        message: FB.sanitizeText(message || s.stateLabel, 200),
        contextMessage: isSuccess ? undefined : text('notice.details', 'Нажмите, чтобы открыть подробности', 'Click to open the details'),
        actionLabel: text('notice.openManager', 'Открыть менеджер', 'Open manager'),
        dismissLabel: text('notice.dismiss', 'Закрыть уведомление', 'Dismiss notification')
      };
      // Every eligible result reaches the page's one coalesced card; dropping successes would undercount it.
      const author = FB.authorLabel(record.site, record.author);
      if (author) options.authorLabel = author;
      options.successEnabled = successEnabled;
      options.summaryTitle = text('notice.summaryTitle', 'Результаты загрузок', 'Download results');
      options.savedLabel = text('notice.savedCount', 'Сохранено', 'Saved');
      options.failedLabel = text('notice.failedCount', 'Ошибок', 'Failed');
      if (options.contextMessage === undefined) delete options.contextMessage;
      options.canPreview=isSuccess && previewable(record);
      options.previewLabel=mp4(record)?text('viewer.openVideo','Воспроизвести видео','Play video'):text('viewer.open','Открыть изображение целиком','View full image');
      options.previewFailedLabel=text('viewer.failed','Не удалось открыть изображение.','Could not open the image preview.');
      options.compactTitle = isDurationLimitNotice || !isSuccess ? options.title : FB.sanitizeText([text('notice.savedShort', 'Сохранено', 'Saved'), author].filter(Boolean).join(' · '), 80);
      options.compactMessage = isDurationLimitNotice || !isSuccess ? options.message : noticeMedia(record, lang).subtitle;
      if (record.output?.frameSize || /^VIDEO_FRAME_/.test(record.failure?.code || '')) options.frameCapture = true;
      options.siteLabel = FB.sanitizeText(site, 80); options.mediaType = noticeMedia(record, lang).mediaType;
      options.openLabel = text('notice.openShort', 'Открыть ↗', 'Open ↗');
      try {
        return (await deps.deliver(record, options)) === true;
      } catch (err) {
        log('notice delivery failed'); // Page unavailable: manager and failure badge remain.
        return false;
      }
    }
    notify.batch = notifyBatch;
    return notify;
  }
  root.ImageSaverFeedbackTracker = Object.freeze({ STORAGE_KEY, createTracker, createNotifier });
})(typeof globalThis !== 'undefined' ? globalThis : self);
