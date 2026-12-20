// Private, durable acquisition queue. Only completely validated local files reach the browser exporter.
// Post batches (MANAGER-BATCH-PROGRESS-01/02) live in the same private record: { jobs, paused, batches }. A batch is one proven "Save all"
// list of an X, Reddit or VK post, or the proven multi-file list of a Pixiv artwork or a Pawchive post: a bounded array of slots, one per
// proven downloadable item, each with exactly one state:
//   pending (proven, not started) | active (operation begun or job in progress) | saved | failed | cancelled | skipped
// A slot with a job takes its state from that job, written by save() on every job change, so repeated events, retries and restarts
// cannot count it twice: only a job in 'complete' (the browser finished the file, or the chosen folder confirmed the write) is saved.
// A slot without a job is settled by the worker (preparation failure, refusal, duplicate). Batch data never authorizes a fetch.
// MANAGER-BATCH-CANCEL-01: "Cancel remaining" persists `cancel` (a timestamp) on the batch BEFORE anything is stopped. From then on its unstarted slots are
// cancelled, no operation can bind to it and a late enqueue of an operation that was already preparing is refused (the operation ends cancelled, no
// job, no export); its own queued/receiving/exporting jobs are cancelled through the per-job path, where a confirmed completed export still wins.
(function (root) {
  const terminal = new Set(['complete', 'cancelled', 'failed']);
  const SLOT_STATES = new Set(['pending', 'active', 'saved', 'failed', 'cancelled', 'skipped']);
  const open = s => s === 'pending' || s === 'active';
  const MAX_SLOTS = 100, MAX_BATCHES = 20;
  // The finite set of services a batch can belong to (also the type DownloadBatch.site and the labels downloads.batch.site.*).
  const BATCH_SITES = ['x', 'reddit', 'pixiv', 'pawchive', 'vk', ...(root.MediaLatchSites?.GENERIC_INLINE_DOMAINS || [])];
  const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
  // A job whose result is a private receipt (a chosen folder or a cloud account) rather than a native browser download.
  const viaReceipt = j => Boolean(j.directoryId || j.destination);
  // Advisory identity only: exact signed source + proven post, never the acquisition origin or fetch authority.
  const sourceKey = async j => {
    const post=root.ImageSaverFeedback?.safePostUrl(j.postUrl);
    if(!post || !/^https?:/.test(j.source || '') || typeof crypto==='undefined' || !crypto.subtle)return '';
    try{return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([j.source,post]))))].map(b=>b.toString(16).padStart(2,'0')).join('');}catch{return '';}
  };
  const sameDestination = (a,b) => a.directoryId===b.directoryId && ['provider','account','issuer','root'].every(k=>a.destination?.[k]===b.destination?.[k]) && (a.destination?.delivery || 'document')===(b.destination?.delivery || 'document');
  // Browser receipts have absolute paths; other exporters report a path relative to the captured destination.
  function relativeReceiptName(job) {
    if (!job.actualFilename) return '';
    if (viaReceipt(job)) return job.actualFilename;
    const actual = job.actualFilename.replace(/\\/g,'/');
    const folder = job.filename.slice(0,job.filename.lastIndexOf('/')+1);
    const relative = folder + actual.split('/').at(-1);
    return actual===relative || actual.endsWith('/'+relative) ? relative : '';
  }
  function routedFolder(job) {
    if(job.archived || job.state!=='complete')return '';
    const relative=relativeReceiptName(job);
    if(!relative || /[:\\\x00-\x1f]/.test(relative) || relative.split('/').some(part=>!part || part==='.' || part==='..'))return '';
    return relative.slice(0,Math.max(0,relative.lastIndexOf('/')));
  }
  function historyRecord(j) {
    if (!j || typeof j.id !== 'string' || !/^job-[a-zA-Z0-9-]{1,80}$/.test(j.id) || !terminal.has(j.state) || typeof j.filename !== 'string' || !j.filename || j.filename.length > 512 || /[\\/\x00-\x1f]/.test(j.filename) || !Number.isSafeInteger(j.createdAt) || j.createdAt < 0 || !(j.total === null || Number.isSafeInteger(j.total) && j.total >= 0)) throw Error('BACKUP_INVALID');
    return { id:j.id, state:j.state, filename:j.filename, createdAt:j.createdAt, total:j.total, ...(root.MediaLatchSites?.SITES.some(site=>site.id===j.site) ? {site:j.site} : {}), ...authorFields(j) };
  }
  function validateHistory(value) {
    if (value?.format !== 'medialatch-history' || value.version !== 1 || !Array.isArray(value.jobs) || value.jobs.length > 50000) throw Error('BACKUP_INVALID');
    const jobs=value.jobs.map(historyRecord);
    if (new Set(jobs.map(j=>j.id)).size !== jobs.length) throw Error('BACKUP_INVALID');
    return jobs;
  }
  const authorOf = (site, value) => root.ImageSaverFeedback?.safeAuthor(site, value);
  const authorFields = value => { const author = authorOf(value.site, value.author); return author && !value.authorConflict ? {author} : {}; };
  const cleanBatches = list => (Array.isArray(list) ? list : []).filter(b => b && typeof b.id === 'string' && ID.test(b.id) && BATCH_SITES.includes(b.site) && Number.isFinite(b.createdAt) && Array.isArray(b.slots) && b.slots.length >= 1 && b.slots.length <= MAX_SLOTS)
    .map(b => ({id: b.id, site: b.site, createdAt: b.createdAt, ...authorFields(b), ...(b.authorConflict === true ? {authorConflict: true} : {}), ...(b.partial === true ? {partial: true} : {}), ...(Number.isFinite(b.cancel) && b.cancel > 0 ? {cancel: b.cancel} : {}), slots: b.slots.map(s => ({s: SLOT_STATES.has(s?.s) ? s.s : 'failed', ...(typeof s?.op === 'string' && ID.test(s.op) ? {op: s.op} : {}), ...(typeof s?.job === 'string' && ID.test(s.job) ? {job: s.job} : {}), ...(typeof s?.actualFilename==='string' && s.actualFilename.length<=512 ? {actualFilename:s.actualFilename} : {})}))}));
  const postFields = value => { const postUrl=root.ImageSaverFeedback?.safePostUrl(value.postUrl);return postUrl?{postUrl}:{}; };
  const slotOfJob = j => j.state === 'complete' ? 'saved' : j.state === 'failed' ? 'failed' : j.state === 'cancelled' ? 'cancelled' : 'active';
  const publicBatch = b => { const n = {saved: 0, failed: 0, cancelled: 0, skipped: 0, remaining: 0}; for (const s of b.slots) n[open(s.s) ? 'remaining' : s.s]++; return {id: b.id, site: b.site, ...authorFields(b), count: b.slots.length, ...n, ...(b.partial ? {partial: true} : {}), ...(b.cancel ? {cancelRequested: true} : {}), createdAt: b.createdAt}; };
  function database(idb) {
    let opening, order = new Map(), nextOrder = 0;
    const open = () => opening || (opening = new Promise((resolve, reject) => {
      const r = idb.open('medialatch-downloads', 2);
      r.onupgradeneeded = () => {
        const legacy=r.result.objectStoreNames.contains('jobs');
        const meta = legacy ? r.transaction.objectStore('jobs') : r.result.createObjectStore('jobs');
        const records = r.result.createObjectStore('records');
        if(!legacy)return;
        const old = meta.get('current');
        old.onsuccess = () => {
          const value = old.result;
          for (const [index, job] of (value?.jobs || []).entries()) records.put({job,index},job.id);
          meta.put({paused:value?.paused === true,batches:value?.batches || [],nextOrder:value?.jobs?.length || 0},'current');
        };
      };
      let blocked=false;
      r.onblocked = () => {blocked=true;opening=null;reject(Error('STORAGE_BLOCKED'));};
      r.onerror = () => { opening = null; reject(r.error); };
      r.onsuccess = () => {if(blocked){r.result.close();return;}r.result.onversionchange = () => { r.result.close(); opening = null; }; resolve(r.result); };
    }));
    return {
      get: () => open().then(db => new Promise((resolve,reject) => {
        const tx=db.transaction(['jobs','records'],'readonly'),meta=tx.objectStore('jobs').get('current'),rows=tx.objectStore('records').getAll();
        tx.oncomplete=()=>{
          const sorted=rows.result.sort((a,b)=>a.index-b.index);
          order=new Map(sorted.map(row=>[row.job.id,row.index]));nextOrder=meta.result?.nextOrder || 0;
          resolve({jobs:sorted.map(row=>row.job),paused:meta.result?.paused === true,batches:meta.result?.batches || []});
        };
        tx.onabort=tx.onerror=()=>reject(tx.error || Error('STORAGE_FAILED'));
      })),
      // One job and its batch counts commit together; progress never rewrites completed history.
      set: (value,delta) => open().then(db => new Promise((resolve,reject) => {
        const tx=db.transaction(['jobs','records'],'readwrite'),records=tx.objectStore('records'),next=delta ? order : new Map(order),added=new Map();let ordinal=nextOrder;
        if(!delta){const live=new Set(value.jobs.map(j=>j.id));for(const id of next.keys())if(!live.has(id)){records.delete(id);next.delete(id);}}
        for(const id of delta?.remove || [])records.delete(id);
        for(const job of delta?.upsert || (delta ? [] : value.jobs)){
          if(!next.has(job.id))added.set(job.id,ordinal++);
          records.put({job,index:next.get(job.id) ?? added.get(job.id)},job.id);
        }
        tx.objectStore('jobs').put({paused:value.paused,batches:value.batches,nextOrder:ordinal},'current');
        tx.oncomplete=()=>{for(const id of delta?.remove || [])next.delete(id);for(const [id,index] of added)next.set(id,index);order=next;nextOrder=ordinal;resolve();};
        tx.onabort=tx.onerror=()=>reject(tx.error || Error('STORAGE_FAILED'));
      }))
    };
  }
  function createManager(d) {
    let jobs = [], batches = [], chain = Promise.resolve(), running = false, paused = false;
    const retryAlarm = 'medialatch-download-retry'; let armedRetry = null;
    d.alarms?.onAlarm?.addListener(({name}) => { if(name===retryAlarm){armedRetry=null;void ensureReady().then(pump).catch(e=>d.error?.(e));} });
    const waiting = new Map(), controllers = new Map(), finishing = new Map();
    const progress = new Map();
    const lock = fn => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
    // Every operation that ever served a batch slot, for as long as this worker lives (seeded from the restored record): a notice of one of
    // them belongs to its batch's card even after a restart or a retry gave the slot a newer operation (MANAGER-BATCH-NOTICES-01).
    const memberOps = new Set();
    // Operations that tried to bind to a batch whose cancellation was already accepted: their late enqueue is refused as well (this worker only; a restart ends every preparation).
    const fenced = new Set();
    const fence = op => { fenced.add(op); if (fenced.size > 500) fenced.delete(fenced.values().next().value); };
    // A queued job that the accepted cancellation of its batch covers, unless the user retried it after that (an explicit new intent).
    const covered = j => { const b = j.batch && batches.find(x => x.id === j.batch.id); return Boolean(b && b.cancel && !(j.retriedAt >= b.cancel)); };
    const remember = op => { if (!op) return; memberOps.add(op); if (memberOps.size > 2000) memberOps.delete(memberOps.values().next().value); };
    // A job decides its slot; everything is written in one record so a slot and its job can never disagree on disk.
    const syncBatches = (changed=jobs) => {
      for (const j of changed) {
        const slot = j.batch && batches.find(b => b.id === j.batch.id)?.slots[j.batch.i];
        if (!slot) continue;
        slot.s = slotOfJob(j); slot.job = j.id;
        if (j.op) slot.op = j.op;
        if (j.artifact?.kind === 'zip' && slot.s === 'saved') slot.actualFilename = relativeReceiptName(j);
        else delete slot.actualFilename;
      }
    };
    // d.batchChanged(summary): once per saved change of a batch's slot counts (MANAGER-BATCH-NOTICES-01), never for a write that failed.
    // The counts are the canonical slot counts; the last announced counts per batch also seed from a restored record, so a restart
    // announces only what its reconciliation changed.
    const announced = new Map();
    const countKey = p => [p.saved, p.failed, p.cancelled, p.skipped, p.remaining, JSON.stringify(p.author)].join('/');
    const announce = () => {
      for (const id of [...announced.keys()]) if (!batches.some(b => b.id === id)) announced.delete(id);
      for (const b of batches) { const p = publicBatch(b), key = countKey(p); if (announced.get(b.id) === key) continue; announced.set(b.id, key); try { d.batchChanged?.(p); } catch (_) {} }
    };
    const save = async (delta,initial=false,transferOnly=false) => { syncBatches(delta ? delta.upsert || [] : jobs); await d.store.set({jobs, paused, batches},delta); for (const b of batches) for (const s of b.slots) remember(s.op); d.changed?.(!initial && delta?.upsert?.length===1 && !delta.upsert[0].deleting ? {job:publicJob(delta.upsert[0]),paused,batches:batches.map(view),...(transferOnly?{transferOnly:true}:{})} : undefined); announce(); };
    const slotAt = (id, i) => batches.find(b => b.id === id)?.slots[i];
    const companionParent = job => slotAt(job.batch?.id, 0);
    const companionName = job => {
      const actual = companionParent(job)?.actualFilename;
      if (!actual || !/\.zip$/i.test(actual)) throw Error('COMPANION_SOURCE_UNAVAILABLE');
      const filename = actual.slice(0,-4) + job.companionSuffix;
      const paths = root.ImageSaverFolderPath;
      if (filename.length>paths.LIMITS.relativePath || filename.split('/').some(p=>!p || paths.normalizeSegment(p)!==p ||
        new TextEncoder().encode(p).byteLength>paths.LIMITS.segmentBytes)) throw Error('INVALID_FILENAME');
      return filename;
    };
    // `keep` is the one step that survives a refused write (bindSlot): it is re-applied in the same lock turn as the rollback, before anything queued behind this write can run.
    const edit = (fn, keep) => lock(async () => { const old = JSON.stringify(batches); if (!fn()) return false; try { await save({}); } catch (e) { batches = JSON.parse(old); keep?.(); throw e; } return true; });
    const patch = (j, p, transfer=false) => lock(async () => { const old = {...j}; Object.assign(j, p, {updatedAt: Date.now()}); try { await save({upsert:[j]},false,transfer&&old.total===j.total); } catch(e) { for(const key of Object.keys(p))if(!Object.hasOwn(old,key))delete j[key]; Object.assign(j, old); syncBatches(); throw e; } });
    const publicJob = j => ({id:j.id, op:j.op, ...(j.archived ? {archived:true} : {}), filename:(j.actualFilename || j.filename).split(/[\\/]/).pop(), state:j.deleting?'failed':j.state, received:j.received, total:j.total, speed:j.speed, ...(j.manualPublication?{manualPublication:true}:{}),...(j.state==='failed' && j.error==='EXPORT_UNCERTAIN' && j.destination?.provider==='telegram'?{telegramChannel:j.destination.root}:{}), ...(j.destination?.provider==='google_drive' && j.state==='exporting' && Number.isSafeInteger(j.uploaded) ? {uploaded:j.uploaded} : {}), ...(j.state==='receiving' && Number.isFinite(j.speedAt) ? {speedAt:j.speedAt} : {}), error:j.deleting?'DELETE_PENDING':j.error, downloadId:!j.deleting&&Number.isInteger(j.downloadId)?j.downloadId:null, ...(j.deleting?{}:!j.archived && j.directoryId?{location:'directory'}:!j.archived && j.destination?{location:'cloud',cloud:j.destination.provider}:!j.archived && Number.isSafeInteger(j.downloadId) && j.downloadId>=0?{location:'browser'}:{}), createdAt:j.createdAt, ...(Number.isSafeInteger(j.previousSavedAt)?{previousSavedAt:j.previousSavedAt}:{}), ready:!j.deleting&&!!j.prepared, ...(!j.deleting && !j.archived && (j.prepared || j.state==='complete') && typeof j.mime==='string' && j.mime.length<=100 && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(j.mime)?{verifiedMime:j.mime}:{}), ...(j.site ? {site:j.site} : {}), ...authorFields(j), ...postFields(j), ...(j.batch ? {batch:j.batch.id,batchIndex:j.batch.i} : {})});
    const settle = (j, error) => { const w = waiting.get(j.id); if(w) { waiting.delete(j.id); error ? w.reject(error) : w.resolve(j.downloadId); } };
    async function removeTerminalStaging(id, keepFrame) {
      try { if(keepFrame)await d.remove(id,true);else await d.remove(id); return true; }
      catch(e) { try { d.error?.(e); } catch(_) {} return false; }
    }
    // Removal owed for bytes that are no longer prepared: a failure is kept as its own durable obligation (never as prepared bytes) and retried after a restart.
    async function discardStaging(j) { const removed = await removeTerminalStaging(j.id, j.state==='failed' && root.MediaLatchFrameFiles?.jobId(j.source)===j.id); if (removed) delete j.cleanup; else j.cleanup = true; return removed; }
    async function purge(j) {
      if(j.prepared!==false || j.cleanup || root.MediaLatchFrameFiles?.jobId(j.source)===j.id)await d.remove(j.id);
      await d.forget?.(j);
      await lock(async()=>{
        const old=jobs; jobs=jobs.filter(x=>x!==j);
        try{await save({remove:[j.id]});}catch(e){jobs=old;throw e;}
      });
    }
    let restoring;
    async function restore(stored) {
      if (!restoring) {
        jobs = stored?.jobs || []; paused = stored?.paused === true; batches = cleanBatches(stored?.batches);
        for (const b of batches) { announced.set(b.id, countKey(publicBatch(b))); for (const s of b.slots) remember(s.op); }
        restoring = {index: 0, step: 'prepare', cleanedTerminal: false, changed: new Set()};
      }
      // Keep successful startup steps in memory: a later transient failure must not replay earlier feedback or exports.
      for (; restoring.index < jobs.length; restoring.index++, restoring.step = 'prepare') {
        const j = jobs[restoring.index];
        if (j.deleting) {
          try{await purge(j);restoring.index--;}
          catch(e){try{d.error?.(e);}catch(_){}}
          continue;
        }
        if (j.archived) continue;
        // Canonical terminal history needs no cleanup or metadata normalization.
        if(restoring.step==='prepare' && (j.state==='complete' || j.state==='cancelled') && j.prepared===false && j.source==='' && j.exportUrl==='' && typeof j.sourceKey==='string' && !j.cleanup && !Object.hasOwn(j,'shareSource'))continue;
        const before={...j};
        try {
        if (restoring.step === 'prepare') {
          if(!j.sourceKey)j.sourceKey=await sourceKey(j);
          if(j.exportUrl && !j.previewOp)j.previewOp=j.op;
          restoring.cleanedTerminal = false;
          delete j.shareSource; // Removed direct-media sharing metadata; keep the download and its acquisition source.
          if (j.cleanup) await discardStaging(j);
          if (j.state==='complete' || j.state==='cancelled') {
            if((j.prepared || j.source || j.exportUrl) && !(await removeTerminalStaging(j.id)))continue;
            j.prepared=false;j.source='';j.exportUrl='';continue;
          }
          if (j.state==='failed')continue;
          if (j.state==='queued' && covered(j)) {
            // an accepted cancellation is honoured at startup: nothing of a cancelled batch is revived
            j.state='cancelled';j.error='CANCELLED';j.prepared=false;j.source='';j.exportUrl='';
            await discardStaging(j);try{await d.failed?.(j);}catch(_){}continue;
          }
          restoring.step = 'queued-attempt';
        }
        if (restoring.step === 'queued-attempt') {
          if(j.state==='queued' && d.recoverAttempt)j.op=await d.recoverAttempt(j);
          restoring.step = 'reconcile';
        }
        if (restoring.step === 'reconcile') {
          if (j.state === 'exporting') {
            // An export intent is persisted before the API call: reconcile its exact local URL, never blindly export twice.
            const item = await d.search(j.downloadId, j.exportUrl);
            if (item) {
              j.downloadId = item.id; j.state = item.state === 'complete' ? 'complete' : ['interrupted','unknown'].includes(item.state) ? 'failed' : 'exporting'; j.error = item.error || '';
              if(viaReceipt(j) && item.state==='interrupted' && item.error==='CANCELLED')j.state='cancelled';
              if(j.state==='complete'){j.actualFilename=item.filename;if(item.manualPublication)j.manualPublication=true;}
            }
            else { j.state = 'failed'; j.error = 'EXPORT_UNCERTAIN'; }
          } else {
            if(j.prepared) {
              try { if(!(await d.verify(j))) {j.prepared=false;j.state='failed';j.error='PREPARED_FILE_MISSING';} }
              // A failed read proves nothing about complete bytes; retain them for an explicit local retry.
              catch (_) {j.state='failed';j.error='STORAGE_FAILED';}
            }
            if(j.state!=='queued' && j.state!=='failed') { await d.stop?.(j.id); j.state = 'failed'; j.error = 'WORKER_RESTARTED'; }
          }
          restoring.step = 'cleanup';
        }
        if (restoring.step === 'cleanup') {
          if(!j.prepared && j.state==='failed')await discardStaging(j);
          restoring.cleanedTerminal = (j.state === 'complete' || j.state === 'cancelled') && await removeTerminalStaging(j.id);
          if(restoring.cleanedTerminal)j.prepared=false;
          restoring.step = 'feedback-attempt';
        }
        const failedDirectory = viaReceipt(j) && (j.state==='failed' || j.state==='cancelled');
        if (restoring.step === 'feedback-attempt') {
          if(!failedDirectory && j.downloadId && d.recoverAttempt)j.op=await d.recoverAttempt(j);
          restoring.step = 'attach';
        }
        if (restoring.step === 'attach') {
          // A failed directory receipt is terminal; only an explicit retry may start a new feedback attempt.
          if(failedDirectory)await d.failed?.(j);
          else if(j.downloadId)await d.attach?.(j,j.downloadId);
          restoring.step = 'complete';
        }
        if (j.downloadId && !failedDirectory && j.state === 'complete') await d.complete?.(j,await d.search(j.downloadId,j.exportUrl));
        if(restoring.cleanedTerminal){j.source='';j.exportUrl='';}
        } finally {
          // Restore only changes top-level job fields; keep dirty rows across either reconciliation or persistence retries.
          const keys=Object.keys(j);
          if(keys.length!==Object.keys(before).length || keys.some(k=>!Object.hasOwn(before,k) || j[k]!==before[k]))restoring.changed.add(j);
        }
      }
      // A restart ends every unfinished preparation of the previous worker: nothing resumes a post resolution against a new page.
      syncBatches();
      for (const b of batches) for (const s of b.slots) if (open(s.s) && !jobs.some(j => j.id === s.job)) s.s = s.s === 'pending' ? (b.cancel ? 'cancelled' : 'skipped') : 'failed';
    }
    // Resume failed reconciliation; after it completes, retry only the final startup write.
    let restored, ready;
    function ensureReady() {
      if (!ready) {
        const read = restoring ? Promise.resolve() : Promise.resolve().then(() => d.store.get());
        const attempt = read.then(stored => {
          if (!restored) restored = restore(stored).catch(error => { restored = null; throw error; });
          return restored;
        }).then(async () => {
          await save({upsert:[...restoring.changed]},true);
          restoring.changed.clear();
          // Reconcile accepted exports before cancelling still-open members of cancelled batches.
          for (const j of jobs) if (!terminal.has(j.state) && covered(j)) await cancelJob(j).catch(() => {});
          void pump();
          d.initialized?.();
        });
        ready = attempt;
        void attempt.catch(() => { if (ready === attempt) ready = null; });
      }
      return ready;
    }
    void ensureReady();

    async function completeExport(j, item) {
      const reconciled=j.state==='failed' && j.error==='EXPORT_UNCERTAIN';
      if(reconciled){
        await patch(j,{downloadId:item.id});
        // Keep recheck available until the same operation's feedback/statistics confirmation is acknowledged.
        if(await d.confirm?.(j,item)===false)throw Error('EXPORT_UNCERTAIN');
      }
      await patch(j, {state:'complete', downloadId:item.id, error:'', received:j.total, speed:0, actualFilename:item.filename,...(item.manualPublication?{manualPublication:true}:{})});
      await d.complete?.(j, item);
      await d.remove(j.id); await patch(j, {prepared:false, source:'', fallbackUrl:'', exportUrl:''});
    }
    async function finishExport(j, signal) {
      while(true) {
        const item = await d.search(j.downloadId, j.exportUrl);
        if (!item) throw Error('EXPORT_UNCERTAIN');
        if(item.state === 'complete') {
          await completeExport(j, item);
          return;
        }
        if(item.state === 'interrupted') throw Error(item.error || 'EXPORT_FAILED');
        if(item.state === 'unknown') throw Error('EXPORT_UNCERTAIN');
        // A cloud upload reports the bytes the provider holds: shown as it moves (at most about once per second or per percent), never as completion.
        if(j.destination && Number.isSafeInteger(item.bytesReceived) && item.bytesReceived>(j.uploaded||0) && (item.bytesReceived-(j.uploaded||0)>=j.total/100 || Date.now()-(j.updatedAt||0)>=1000)) await patch(j,{uploaded:Math.min(j.total,item.bytesReceived)},true);
        if(signal.aborted) { await d.cancelExport(j.downloadId); throw Error('CANCELLED'); }
        await d.sleep(500);
      }
    }
    async function run(j) {
      const controller = new AbortController(); controllers.set(j.id, controller);
      let finished;finishing.set(j.id,new Promise(resolve=>{finished=resolve;}));
      let acceptedId=null, exportAt=0;
      // Journal-only phase timings (numbers); a reporting failure never touches the job.
      const timing=t=>{try{d.timing?.(j,t);}catch(_){}};
      try {
        if (j.state==='queued' && j.companionSuffix) {
          const filename = companionName(j);
          if (filename!==j.filename) await patch(j,{filename});
        }
        if(j.state==='exporting') {
          const item=await d.search(j.downloadId,j.exportUrl);if(!item)throw Error('EXPORT_UNCERTAIN');
          const op=d.recoverAttempt?await d.recoverAttempt(j):j.op;
          await patch(j,{downloadId:item.id,op});await d.attach?.(j,item.id);settle(j);
          if(controller.signal.aborted || covered(j))throw Error('CANCELLED');
          await d.resume?.(j.downloadId,j.exportUrl);
        }
        if(j.state !== 'exporting') {
          const wasPrepared = j.prepared;
          if(!j.prepared) {
            await patch(j, {state:'receiving', received:0, total:null, speed:0, speedAt:null, error:''});
            timing({queueMs:Math.max(0,Date.now()-(j.createdAt||Date.now()))}); // admission wait: created -> this transfer starts
            progress.set(j.id, p => patch(j,p,Object.keys(p).every(key=>['received','total','speed','speedAt'].includes(key))));
            const staged = await d.stage(j, controller.signal, p => patch(j, p));
            progress.delete(j.id);
            if(controller.signal.aborted) throw Error('CANCELLED');
            const sourceFilename=j.sourceFilename || j.filename;
            const filename=staged.converted===true?sourceFilename.replace(/(\.[^./\\]+)?$/,staged.mime==='image/png'?'.png':'.jpg'):sourceFilename;
            const delivery=staged.converted===true || j.converted===true ? {converted:staged.converted===true,sourceFilename,filename} : {};
            await patch(j, {prepared:true, state:'ready', received:staged.size, total:staged.size, mime:staged.mime, speed:0, fallbackUsed:staged.fallbackUsed===true, ...delivery});
          }
          if(wasPrepared && !(await d.verify(j))) throw Error('PREPARED_FILE_MISSING');
          const url = await d.fileUrl(j.id,j.mime,j);
          await patch(j, {state:'exporting', exportUrl:url, previewOp:j.op, ...(j.destination ? {uploaded:0} : {})});
          if(controller.signal.aborted) throw Error('CANCELLED');
          exportAt=Date.now();
          try {
            acceptedId = await d.export(url, j.filename, j);
            await patch(j, {downloadId:acceptedId});
          }catch(e){
            const item=await d.search(acceptedId,j.exportUrl);
            if(!item)throw Error(acceptedId!==null?'EXPORT_UNCERTAIN':e.message);
            acceptedId=item.id;await patch(j,{downloadId:item.id});
          }
          await d.attach?.(j, acceptedId);
          if(!j.directoryId)settle(j);
        }
        await finishExport(j, controller.signal);
        if(exportAt)timing({exportMs:Date.now()-exportAt});
        settle(j);
      } catch(e) {
        let cancelled = controller.signal.aborted || e.message === 'CANCELLED';
        if(j.state==='complete'){settle(j);d.error?.(e);return;}
        if(j.state==='exporting' && (acceptedId!==null || j.downloadId!==undefined)) {
          let item=await d.search(acceptedId ?? j.downloadId,j.exportUrl);
          if(item?.state==='in_progress') {
            if(!cancelled)throw e;
            await d.cancelExport(item.id);
            // Cancellation can finish with a remote commit or an unproven write; the earlier snapshot is no longer authoritative.
            item=await d.search(item.id,j.exportUrl);
          }
          if(item?.state==='complete') {await patch(j,{downloadId:item.id});await d.attach?.(j,item.id);await finishExport(j,controller.signal);settle(j);return;}
          if(item?.state==='unknown' || cancelled && (!item || item.state==='in_progress')){e=Error('EXPORT_UNCERTAIN');cancelled=false;}
          if(!item && acceptedId!==null)throw Error('EXPORT_UNCERTAIN');
        }
        let finalBackoff={};
        if(!cancelled && !j.prepared && e.message==='RATE_LIMIT') {
          const retries=(j.retries||0)+1;
          const retryAt=Number.isFinite(e.retryAt)?Math.min(Date.now()+86400000,Math.max(Date.now(),e.retryAt)):Date.now()+Math.min(60000,5000*2**(retries-1));
          if(retries<=3){await patch(j,{state:'queued',retries,retryAt,error:'RATE_LIMIT',speed:0});return;}
          finalBackoff={retries,retryAt}; // persist the final origin cooldown atomically with failure, including across worker restarts
        }
        await patch(j, {...finalBackoff,state:cancelled ? 'cancelled' : 'failed', error:cancelled ? 'CANCELLED' : (/^[A-Z][A-Z0-9_]{1,47}$/.test(e.message) ? e.message : 'DOWNLOAD_FAILED'), speed:0});
        if(cancelled || !j.prepared || e.message==='PREPARED_FILE_MISSING') { await discardStaging(j); await patch(j,{prepared:false,...cancelled?{source:'',fallbackUrl:'',exportUrl:''}:{}}); }
        settle(j, Error(j.error));
        await d.failed?.(j);
      } finally { controllers.delete(j.id); progress.delete(j.id); finishing.delete(j.id); finished(); }
    }
    async function pump() {
      if(running) return;
      running = true;
      d.activity?.(true);
      const work = new Map();
      const origin = j => {try{return new URL(j.source).origin;}catch(_){return j.id;}};
      let stopped=false;
      try {
        while(true) {
          const step=await lock(async()=>{
            const pending=jobs.filter(j=>!controllers.has(j.id) && !covered(j) &&
              (j.state==='exporting' || j.state==='queued' && (!j.companionSuffix || !open(companionParent(j)?.s))));
            const active=jobs.filter(j=>controllers.has(j.id));
            const cooling=jobs.filter(j=>j.retryAt>Date.now() && (j.state==='queued' || j.state==='failed' && j.error==='RATE_LIMIT'));
            const retryAt=paused ? Infinity : Math.min(...cooling.filter(a=>pending.some(j=>j.state==='queued' && origin(a)===origin(j))).map(j=>j.retryAt));
            if(d.alarms && retryAt!==armedRetry) try { if(Number.isFinite(retryAt))await d.alarms.create(retryAlarm,{when:Math.max(retryAt,Date.now()+30000)});else await d.alarms.clear(retryAlarm);armedRetry=retryAt; } catch(e) { d.error?.(e); }
            // Accepted exports need only reconciliation; pause and source backoff govern new acquisition.
            const j=active.length<3 ? pending.find(j=>j.state==='exporting') || (!paused ? pending.find(j=>
              !(j.retryAt>Date.now()) && active.filter(a=>origin(a)===origin(j)).length<2 &&
              !cooling.some(a=>origin(a)===origin(j))) : null) : null;
            if(j){
              work.set(j.id,run(j).catch(e=>{settle(j,e);paused=true;void save().catch(()=>{});d.error?.(e);}).finally(()=>work.delete(j.id)));
              return 'start';
            }
            if(!work.size && (paused || !pending.length)){stopped=true;running=false;d.activity?.(controllers.size>0 || jobs.some(j=>j.state==='exporting'));return 'stop';}
            return 'wait';
          });
          if(step==='stop')break;
          await (step==='start' ? d.sleep(1000) : Promise.race([...work.values(),d.sleep(1000)]));
        }
      } catch(e) {
        const current=jobs.find(j=>j.state==='exporting' || j.state==='receiving' || j.state==='validating');
        if(current)settle(current,e);
        paused=true;await save().catch(()=>{});d.error?.(e);
      }
      finally { await Promise.allSettled(work.values()); if(!stopped){running = false; d.activity?.(controllers.size>0 || jobs.some(j=>j.state==='exporting'));} }
    }
    async function enqueue(options, meta = {}) {
      await ensureReady();
      // A cloud destination is an explicit, validated object (never an overloaded directory id) captured by the save; a local job keeps the string directory.
      if (meta.destination != null && !root.MediaLatchCloud?.validDestination(meta.destination)) throw Error('INVALID_DESTINATION');
      if (options.fallbackUrl && (meta.companion || typeof options.fallbackUrl!=='string' || !root.MediaLatchSources.allows(options.fallbackUrl,meta.selectedPage))) throw Error('INVALID_SOURCE');
      const j = {id:root.MediaLatchFrameFiles?.jobId(options.url) || 'job-'+d.id(), op:meta.op || null, ...( ['auto','png','jpeg'].includes(meta.imageConversion) ? {imageConversion:meta.imageConversion} : {}), site:/^[a-z0-9.-]{1,50}$/.test(meta.site || '') ? meta.site : '', ...authorFields(meta), ...postFields(meta), source:options.url, selectedPage:meta.selectedPage || '', filename:options.filename, expectedMime:meta.mime || '', ...(Number.isSafeInteger(meta.maxBytes) && meta.maxBytes>0 ? {maxBytes:meta.maxBytes} : {}), directoryId:meta.destination ? '' : meta.directoryId || '', ...(meta.destination ? {destination:{...meta.destination}} : {}), createdAt:Number.isSafeInteger(meta.createdAt) && meta.createdAt>0?meta.createdAt:Date.now(), state:'queued', received:0, total:null, speed:0, prepared:false, error:''};
      let pair, sidecar;
      if (options.fallbackUrl && options.fallbackUrl!==j.source) j.fallbackUrl=options.fallbackUrl;
      if (meta.companion) {
        const {entries, companion:{suffix, value, op}} = meta;
        const text = JSON.stringify(value);
        if (!BATCH_SITES.includes(j.site) || !Array.isArray(entries) || !/\.zip$/i.test(j.filename) ||
            typeof suffix !== 'string' || !/^\.[a-z0-9]{1,24}\.json$/.test(suffix) ||
            typeof text!=='string' || new TextEncoder().encode(text).byteLength>65536) throw Error('INVALID_ARTIFACT');
        pair = {id:'batch-'+d.id(),site:j.site,createdAt:j.createdAt,...authorFields(j),slots:[{s:'active'},{s:'active'}]};
        j.batch = {id:pair.id,i:0};
        j.artifact = {kind:'zip',entries:[...entries]};
        if (meta.artworkMetadata) j.artworkMetadata = meta.artworkMetadata;
        sidecar = {...j,id:'job-'+d.id(),op:op || null,source:'',sourceKey:'',filename:j.filename.slice(0,-4)+suffix,
          expectedMime:'application/json',maxBytes:65536,artifact:{kind:'json',text},companionSuffix:suffix,batch:{id:pair.id,i:1}};
        delete sidecar.artworkMetadata;
      }
      j.sourceKey=await sourceKey(j);
      if (/^[a-f0-9]{64}$/.test(meta.inlineKey || '') && /^[a-f0-9]{32}$/.test(meta.inlineAttempt || '') && Number.isInteger(meta.inlineTotal) && meta.inlineTotal>0 && meta.inlineTotal<=MAX_SLOTS) {
        Object.assign(j,{inlineKey:meta.inlineKey,inlineAttempt:meta.inlineAttempt,inlineTotal:meta.inlineTotal});
        if(['mp4','gif'].includes(meta.inlineFormat))j.inlineFormat=meta.inlineFormat;
      }
      let resolve, reject; const result = new Promise((a,b) => {resolve=a;reject=b;});
      await lock(async()=> {
        // Resolve the live slot under the lock: a failed batch edit can replace the slot objects before enqueue runs.
        const slot = meta.op && batches.flatMap(b => b.slots.map((s, i) => ({b, s, i}))).find(x => x.s.op === meta.op && !x.s.job && open(x.s.s));
        // a preparation that finished after "Cancel remaining" was accepted never becomes a job: its operation ends cancelled
        if (meta.op && (fenced.has(meta.op) || (slot && slot.b.cancel))) { try { await d.failed?.({op:meta.op,state:'cancelled'}); } catch (_) {} throw Error('CANCELLED'); }
        if (slot && pair) throw Error('INVALID_BATCH');
        if (slot) j.batch = {id:slot.b.id, i:slot.i};
        const prior=j.sourceKey && jobs.findLast(x=>x.state==='complete' && !x.archived && x.sourceKey===j.sourceKey && sameDestination(x,j));
        if(prior)j.previousSavedAt=prior.createdAt;
        const added = sidecar ? [j,sidecar] : [j], oldBatches = batches.slice();
        if (pair) { batches.push(pair); trimBatches(); }
        jobs.push(...added);
        try {await save({upsert:added});}
        catch(e){jobs.splice(-added.length);batches=oldBatches;if(slot){delete slot.s.job;slot.s.s='active';}throw e;}
        waiting.set(j.id,{resolve,reject}); meta.onAdmitted?.();
      });
      void pump(); return result;
    }
    // The per-job cancellation, shared by the row action and by "Cancel remaining": a running transfer is aborted cooperatively, a queued job is cancelled at
    // once, an export is reconciled (a file the browser already finished stays saved; an uncertain one is reported as such).
    async function cancelJob(j) {
      const id = j.id;
      const c=controllers.get(id); if(c) {c.abort();await d.abort?.(id);return;}
      if(j.state==='exporting') {
        const wasRunning=running;running=true;d.activity?.(true);
        try{const work=run(j);controllers.get(id).abort();await work;}
        finally{if(!wasRunning)running=false;d.activity?.(running || controllers.size>0 || jobs.some(j=>j.state==='exporting'));if(!paused)void pump();}
        return;
      }
      if(j.state !== 'queued') throw Error('INVALID_STATE');
      await patch(j,{state:'cancelled',error:'CANCELLED',source:root.MediaLatchFrameFiles?.jobId(j.source)===id?j.source:'',fallbackUrl:'',exportUrl:''}); settle(j,Error('CANCELLED'));
      try { await d.remove(id); if(j.prepared || j.source)await patch(j,{prepared:false,source:''}); }
      finally { await d.failed?.(j); }
    }
    async function cancelBatch(id) {
      if (typeof id !== 'string' || !ID.test(id)) throw Error('BATCH_NOT_FOUND');
      let stamp = 0;
      // the intent is persisted (and the unstarted slots settled) in one write before any job is touched; a refused write leaves everything as it was.
      // A batch with nothing left to cancel (it finished while the click was on its way) is not an error: its committed counts already say what happened.
      const applied = await edit(() => {
        const b = batches.find(x => x.id === id);
        if (!b) throw Error('BATCH_NOT_FOUND');
        if (!b.slots.some(s => open(s.s))) return false;
        // every accepted click renews the intent: it covers whatever is unfinished now, including a file the user retried after an earlier click
        b.cancel = Math.max(Date.now(), (b.cancel || 0) + 1);
        stamp = b.cancel;
        for (const s of b.slots) if (s.s === 'pending') s.s = 'cancelled';
        return true;
      });
      if (!applied) return;
      let failure = null;
      const targets = jobs.filter(x => x.batch?.id === id && !terminal.has(x.state) && !(x.retriedAt >= stamp));
      // all running work is signalled at once (a slow reply of one cleanup must not delay the others), queued jobs are cancelled next, the cleanups of running work last
      for (const j of targets) controllers.get(j.id)?.abort();
      for (const j of [...targets.filter(x => x.state === 'queued' && !controllers.has(x.id)), ...targets.filter(x => !(x.state === 'queued' && !controllers.has(x.id)))]) {
        try { await cancelJob(j); } catch (e) { if (e.message !== 'INVALID_STATE') failure = failure || e; }
      }
      if (failure) throw failure;
    }
    const jobCommands=new Map();
    async function command(action,id,op) {
      if(!['retry','remove','checkExport','markPublished'].includes(action))return commandNow(action,id);
      // Two pages may act on the same failed job; recheck its state after the earlier command commits.
      const previous=jobCommands.get(id)||Promise.resolve(),work=previous.catch(()=>{}).then(()=>commandNow(action,id,op));jobCommands.set(id,work);
      try{return await work;}finally{if(jobCommands.get(id)===work)jobCommands.delete(id);}
    }
    async function commandNow(action, id, op) {
      await ensureReady();
      if(action === 'cancelBatch') return cancelBatch(id);
      if(action === 'pause') { await lock(async()=> {const old=paused;paused=!paused;try{await save({});}catch(e){paused=old;throw e;}}); if(!paused) void pump(); return; }
      // A terminal row may still be cleaning up/reporting its old attempt.
      if(['retry','remove','checkExport','markPublished'].includes(action))await finishing.get(id);
      const j = jobs.find(j=>j.id===id); if(!j) throw Error('JOB_NOT_FOUND');
      if(j.deleting && action!=='remove')throw Error('INVALID_STATE');
      if(action === 'cancel') {
        await cancelJob(j);
      } else if(action === 'markPublished') {
        if(j.state!=='failed' || j.error!=='EXPORT_UNCERTAIN' || j.archived || j.destination?.provider!=='telegram' || !op || j.op!==op)throw Error('INVALID_STATE');
        const item=await d.markPublished(j);
        if(item?.state!=='complete' || item.id!=='cloud:'+j.id)throw Error('EXPORT_UNCERTAIN');
        await completeExport(j,item);
      } else if(action === 'checkExport') {
        if(j.state !== 'failed' || j.error !== 'EXPORT_UNCERTAIN' || j.archived)throw Error('INVALID_STATE');
        if(!j.exportUrl)throw Error('EXPORT_UNCERTAIN');
        // Only reconcile the owned result; never start another export while the earlier outcome is uncertain.
        const item=await d.search(j.downloadId,j.exportUrl);
        if(item?.state!=='complete')throw Error('EXPORT_UNCERTAIN');
        await completeExport(j,item);
      } else if(action === 'retry') {
        if(j.state !== 'failed' || j.archived) throw Error('INVALID_STATE');
        if(j.exportUrl) {
          const item=await d.search(j.downloadId,j.exportUrl);
          if(item?.state==='unknown')throw Error('EXPORT_UNCERTAIN');
          if(item?.state==='complete' && j.error==='EXPORT_UNCERTAIN'){await completeExport(j,item);return;}
          if(item && item.state!=='interrupted') {await patch(j,{state:'exporting',downloadId:item.id,error:''});void pump();return;}
          if(!item && j.error==='EXPORT_UNCERTAIN')throw Error('EXPORT_UNCERTAIN');
        }
        if(j.prepared && !(await d.verify(j))) {
          await discardStaging(j);await patch(j,{prepared:false,error:'PREPARED_FILE_MISSING',exportUrl:''});
          await d.failed?.(j);
          throw Error('PREPARED_FILE_MISSING');
        }
        if(j.companionSuffix) companionName(j);
        if(!j.prepared && !j.companionSuffix && !/^https?:/.test(j.source) && root.MediaLatchFrameFiles?.jobId(j.source)!==j.id) throw Error('SOURCE_EXPIRED');
        const op=await d.newAttempt?.(j);
        try {
          await patch(j,{state:'queued',error:'',downloadId:null,exportUrl:'',previewOp:'',retryAt:j.error==='RATE_LIMIT'?j.retryAt||0:0,retries:0,retriedAt:Date.now(),op:op || j.op,cleanup:false});
        } catch(error) {
          // The queue rolled back; the newly created feedback attempt must not stay resolving forever.
          if(op && op!==j.op)try{await d.failed?.({...j,op,state:'failed',error:'STORAGE_FAILED'});}catch(reportError){d.error?.(reportError);}
          throw error;
        }
        void pump();
      } else if(action === 'remove') {
        if(!terminal.has(j.state) || j.error==='EXPORT_UNCERTAIN')throw Error('INVALID_STATE');
        if(!j.deleting){
          // Clear the feedback fallback before committing removal so it cannot reappear on restart.
          await d.dismiss?.(j);
          await patch(j,{deleting:true});
        }
        await purge(j);
      } else throw Error('INVALID_COMMAND');
    }
    // Batch API (worker only). openBatch: after the document proved the whole list; `partial` (Pawchive) only says that the post declares
    // originals the site has not imported: the count stays the proven downloadable items, never a guessed number of missing files.
    // bindSlot: the operation that serves a slot.
    // settleSlot: the result of a slot that never had a job. closeBatch: nothing proven stays unstarted after the loop ended.
    function trimBatches() {
      while (batches.length > MAX_BATCHES) {
        const index = batches.findIndex(b => !b.slots.some(s => open(s.s)) &&
          !(b.slots[0]?.actualFilename && jobs.some(j=>j.batch?.id===b.id && j.companionSuffix && j.state==='failed')));
        if (index < 0) break;
        batches.splice(index,1);
      }
    }
    async function openBatch(site, count, partial = false) {
      await ensureReady();
      if (!BATCH_SITES.includes(site) || !Number.isSafeInteger(count) || count < 1 || count > MAX_SLOTS) throw Error('INVALID_BATCH');
      const b = {id: 'batch-' + d.id(), site, createdAt: Date.now(), ...(partial === true ? {partial: true} : {}), slots: Array.from({length: count}, () => ({s: 'pending'}))};
      await edit(() => { batches.push(b); trimBatches(); return true; });
      return b.id;
    }
    // A batch may name an author only when every observed author agrees; conflicting owners stay unlabelled.
    const setAuthor = async (op, value) => {
      await ensureReady();
      await edit(() => {
        const b = batches.find(b => b.slots.some(s => s.op === op));
        const author = b && authorOf(b.site, value);
        if (!author || b.authorConflict) return false;
        if (b.author && !globalThis.ImageSaverFeedback.sameAuthor(b.author, author)) { delete b.author; b.authorConflict = true; }
        else b.author = globalThis.ImageSaverFeedback.mergeAuthor(b.author, author);
        return true;
      });
    };
    const bindStep = ({id, i}, op) => () => { if (batches.find(b => b.id === id)?.cancel) { if (ID.test(String(op))) fence(op); return false; } const s = slotAt(id, i); if (!s || !open(s.s) || s.job || !ID.test(String(op))) return false; s.op = op; s.s = 'active'; return true; };
    // A running preparation never loses its batch because the write of its binding was refused: the binding stays in memory (a later save stores it) and the caller still sees the
    // error. The preparation stays in the batch through pruning, its late enqueue is refused or joins its slot, and a failure before the queue settles that slot instead of
    // becoming an unrelated save. keepSlot is the same step for a caller whose bindSlot call failed for any other reason.
    const keepStep = (ref, op) => () => { if (bindStep(ref, op)()) remember(op); };
    const bindSlot = async (ref, op) => { await ensureReady(); await edit(bindStep(ref, op), keepStep(ref, op)); };
    const keepSlot = async (ref, op) => { await ensureReady(); await lock(keepStep(ref, op)); };
    const settleSlot = async ({id, i}, state) => { await ensureReady(); await edit(() => { const s = slotAt(id, i); if (!s || !open(s.s) || s.job || !['saved', 'failed', 'cancelled', 'skipped'].includes(state)) return false; s.s = state; return true; }); };
    const closeBatch = async id => { await ensureReady(); await edit(() => { let any = false; const b = batches.find(x => x.id === id); for (const s of b?.slots || []) if (s.s === 'pending') { s.s = b.cancel ? 'cancelled' : 'skipped'; any = true; } return any; }); };
    // Committed read for the producers: has "Cancel remaining" been accepted for this batch? (After pending writes and their rollback.)
    const stopped = async ref => { await ensureReady(); return lock(() => Boolean(batches.find(b => b.id === ref?.id)?.cancel)); };
    // A notice reads committed counts after pending writes and their rollback, never tentative slot changes.
    const batchSummary = async id => { await ensureReady(); return lock(() => { const b = batches.find(x => x.id === id); return b ? {...publicBatch(b), ops: b.slots.filter(s => !open(s.s) && s.op).map(s => s.op)} : null; }); };
    const slotInfo = ({id, i}) => { const s = slotAt(id, i); return s ? {state: s.s, op: s.op, job: s.job} : null; };
    // A batch is shown while a slot is unfinished or one of its rows (a job, or the operation row of a failed preparation) still exists.
    // `cancelRequested` is the historical intent; `cancelling` says that work it covers is still unfinished (a preparation, or a job the user did not retry since).
    const cancelling = b => Boolean(b.cancel) && b.slots.some(s => open(s.s) && (!s.job || (() => { const j = jobs.find(x => x.id === s.job); return Boolean(j) && !terminal.has(j.state) && covered(j); })()));
    const view = b => (cancelling(b) ? {...publicBatch(b), cancelling: true} : publicBatch(b));
    const pruneBatches = async (rowOps = new Set()) => { await ensureReady(); await lock(async () => {
      const keep = b => b.slots.some(s => open(s.s) || (s.job && jobs.some(j => j.id === s.job)) || (s.op && rowOps.has(s.op)));
      const next = batches.filter(keep); if (next.length === batches.length) return;
      const old = batches; batches = next; try { await save({}); } catch (e) { batches = old; throw e; }
    }); return batches.map(view); };
    const batchPosition = op => { const b = batches.find(b => b.slots.some(s => s.op === op)); return b ? {batch:b.id,batchIndex:b.slots.findIndex(s => s.op === op)} : null; };
    async function backupHistory() {
      await ensureReady();
      return lock(() => {
        const records=jobs.filter(j=>!j.deleting&&terminal.has(j.state));
        if (records.length>50000) throw Error('BACKUP_TOO_LARGE');
        return {format:'medialatch-history',version:1,jobs:records.map(j=>historyRecord({...publicJob(j),total:j.total ?? null}))};
      });
    }
    async function restoreHistory(value) {
      const records=validateHistory(value);
      await ensureReady();
      return lock(async()=>{
        const existing=new Set(jobs.map(j=>j.id)), added=records.filter(j=>!existing.has(j.id));
        if (!added.length) return 0;
        const old=jobs;
        // Archive rows are history only: no native ID, source, retry authority, receipt or statistics replay.
        jobs=[...jobs,...added.map(j=>({...j,op:'archive-'+j.id.slice(4),archived:true,received:j.state==='complete'?(j.total || 0):0,speed:0,error:'',prepared:false,source:'',exportUrl:'',downloadId:null}))];
        try { await save(); } catch(error) { jobs=old; throw error; }
        return added.length;
      });
    }
    async function inlineStatus(key,attempt) {
      if(!/^[a-f0-9]{64}$/.test(key || '') || attempt!==undefined && !/^[a-f0-9]{32}$/.test(attempt))return null;
      await ensureReady();
      await chain;
      let selected=attempt,selectedKnown=attempt!==undefined,found=false,total,saved=0,active=false,failed=false,uncertain=false;
      for(let i=jobs.length-1;i>=0;i--){
        const j=jobs[i];
        if(j.archived || j.inlineKey!==key)continue;
        if(!selectedKnown){selected=j.inlineAttempt;selectedKnown=true;}
        if(j.inlineAttempt!==selected)continue;
        found=true;total=j.inlineTotal;
        if(j.state==='complete' && (!j.inlineFormat || j.mime===(j.inlineFormat==='gif'?'image/gif':'video/mp4')))saved++;
        if(!terminal.has(j.state))active=true;
        if(j.state==='failed' || j.state==='cancelled')failed=true;
        if(j.error==='EXPORT_UNCERTAIN')uncertain=true;
      }
      if(!found)return null;
      return {state:saved===total?'saved':active?'saving':uncertain?'unknown':failed?'failed':'unknown',saved,total};
    }
    // The thumbnail ownership predicate (same readiness/write barriers and exact id/op/state as list()), without materializing every public job.
    const previewStates=new Set(['ready','exporting','complete']);
    async function retainedOriginals(mimes,limit,refs,skip=0) {
      await ensureReady();await chain;
      const rows=[];
      for(let i=jobs.length-1;i>=0&&rows.length<limit;i--){
        const j=jobs[i];
        if(j.deleting || j.archived || j.state!=='complete' || !mimes.has(j.mime) || refs && refs.get(j.id)!==j.op)continue;
        if(skip){skip--;continue;}
        rows.push({...publicJob(j),previewOp:j.previewOp || j.op});
      }
      return rows;
    }
    return {backupHistory,restoreHistory,inlineStatus,retainedOriginals,async ownsPreview(id,op){await ensureReady();await chain;return jobs.some(j=>!j.deleting && j.id===id && j.op===op && previewStates.has(j.state));},async previewJobs(){await ensureReady();await chain;return jobs.map(j=>({id:j.id,op:j.previewOp || j.op}));},get ready(){return ensureReady();}, enqueue, command, openBatch, setAuthor, bindSlot, keepSlot, settleSlot, closeBatch, stopped, slotInfo, batchSummary, isBatchOp: op => memberOps.has(op), pruneBatches, batchPosition, batchOf(op) { return batchPosition(op)?.batch; }, activityCount(){return jobs.filter(j=>!terminal.has(j.state)).length;}, previewOperation(id,op){const j=jobs.find(j=>j.id===id && j.op===op);return j?(j.previewOp || j.op):null;}, preview(id,op){const j=jobs.find(j=>!j.deleting && j.id===id && j.op===op && j.state==='complete');return j?{mime:j.mime,directory:!!j.directoryId,...(j.destination?{cloud:true}:{})}:null;}, routedFolder(id,op){const job=jobs.find(j=>j.id===id && j.op===op);return job?routedFolder(job):"";}, output(id){
      const j=jobs.find(j=>j.downloadId===id);if(!j?.mime)return null;
      return {mime:j.mime,evidence:'verified_mime',type:j.mime.startsWith('video/')?'video':j.mime==='image/gif'?'gif':'pic',sizeBytes:j.total,sizeKind:'measured'};
    },async drain(){await ensureReady();while(running)await d.sleep(100);}, async progress(id,p){await progress.get(id)?.(p);}, async list(){await ensureReady();await chain;return {jobs:jobs.map(publicJob).reverse(),paused,batches:batches.map(view)};}};
  }
  root.MediaLatchDownloads = {database, createManager, validateHistory};
})(globalThis);
