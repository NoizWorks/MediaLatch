// @ts-check
import { createStore } from './store.js';
import '../../../lib/sites.js';
const SITES = /** @type {readonly {id:string,domains?:readonly string[]}[]} */ (Reflect.get(globalThis,'MediaLatchSites').SITES);
/** @param {{chrome: import('../../../lib/download_contracts').DownloadsChrome}} dependencies */
export function createDownloads({ chrome }) {
    const store = createStore(/** @type {import('../../../lib/download_contracts').DownloadsViewState} */ ({ jobs: [], batches: [], paused: false, status: 'loading', error: '', busy: false, pendingBatch: '', pendingAction: '', retryOutcome: null, filters: {status:'all',q:'',media:'all'}, removingIds: [], dismissedIds: [] }));
    let disposed = false, requestingCommands = false, transferOnly = false;
    const view=createStore(store.getState());
    const syncView=store.subscribe(()=>{if(!transferOnly)view.setState(store.getState());});
    /** @type {Map<string,import('../../../lib/download_contracts').DownloadJob>} */
    let byId=new Map();
    /** @type {Promise<void> | null} */
    let current = null;
    /** @type {Promise<void> | null} */
    let next = null;
    /** @type {import('../../../lib/download_contracts').DownloadJob[]} */
    let lastJobs = [];
    /** @type {Set<string>} */
    const removed = new Set();
    /** Reads the list once more. A call during a read queues one more read (shared by all such callers) and resolves when that
     * read has finished, so a caller always awaits a result that started after its call.
     * @returns {Promise<void>} */
    function load() {
        if (disposed)
            return Promise.resolve();
        if (!current) {
            current = read().finally(() => { current = null; });
            return current;
        }
        if (!next)
            next = current.then(() => { next = null; return load(); });
        return next;
    }
    async function read() {
        try {
            const r = await chrome.runtime.sendMessage({ action: 'DOWNLOADS_LIST' });
            if (!r?.success || !Array.isArray(r.jobs))
                throw Error();
            lastJobs = r.jobs;
            byId=new Map(lastJobs.map(j=>[j.id,j]));
            for (const id of removed)
                if (!byId.has(id))
                    removed.delete(id);
            const removing = new Set(store.getState().removingIds);
            if (!disposed)
                store.setState({ jobs: r.jobs.filter(j => !removed.has(j.id) && !removing.has(j.id)), paused: r.paused === true, batches: Array.isArray(r.batches) ? r.batches : [], status: 'ready', error: store.getState().error === 'downloads.unavailable' ? '' : store.getState().error });
        }
        catch (_) {
            if (!disposed)
                store.setState({ status: 'error', error: store.getState().error === 'downloads.commandFailed' ? 'downloads.commandFailed' : 'downloads.unavailable' });
        }
    }
    /** @param {import('../../../lib/download_contracts').DownloadNotice} m
     * @param {{id?:string;tab?:unknown;url?:string}} [sender] */
    const changed = (m,sender) => {
        if(m?.action !== 'DOWNLOADS_CHANGED' || requestingCommands)return;
        const c=m.change;
        const worker=!!sender && typeof chrome.runtime.id==='string' && sender.id===chrome.runtime.id && !sender.tab && (!sender.url || sender.url===chrome.runtime.getURL?.('background.js'));
        const previous=c?.job && byId.get(c.job.id);
        if(worker && !current && previous && c?.job && Array.isArray(c.batches) && typeof c.paused==='boolean'){
            const next={...c.job,...(previous.op===c.job.op && previous.postUrl && !c.job.postUrl?{postUrl:previous.postUrl}:{})};
            const state=store.getState();
            byId.set(next.id,next);
            lastJobs=lastJobs.map(j=>j===previous?next:j);
            const removing=state.removingIds.length?new Set(state.removingIds):null;
            transferOnly=c.transferOnly===true && previous.op===next.op && previous.state===next.state && ['receiving','exporting'].includes(next.state) && previous.total===next.total && c.paused===state.paused;
            try{
                if(!disposed)store.setState({jobs:(removed.size || state.removingIds.length ? lastJobs.filter(j=>!removed.has(j.id) && !removing?.has(j.id)) : lastJobs),...(transferOnly?{}:{batches:c.batches,paused:c.paused})});
            }finally{transferOnly=false;}
        }else void load();
    };
    chrome.runtime.onMessage?.addListener(changed);
    /** retryFailed: every failed job that has the validated Retry action (never an uncertain export), each through the worker's own retry
     * command; the outcome counts which were accepted and which were refused, and the list is read again either way.
     * @param {import('../../../lib/download_contracts').DownloadCommand | 'clearFinished' | 'retryBatch' | 'retryFailed' | 'retrySite' | 'removeMany'} command
     * @param {string | string[]} [id] @param {string} [op] */
    async function command(command, id, op) {
        if (disposed || store.getState().busy)
            return;
        const selectedJobs = store.getState().jobs.slice();
        const targets = command === 'clearFinished' ? selectedJobs.filter(j => ['complete','failed','cancelled'].includes(j.state) && j.error!=='EXPORT_UNCERTAIN')
            : command === 'retryBatch' ? selectedJobs.filter(j => j.batch === id && jobActions(j).includes('retry'))
            : command === 'retrySite' ? selectedJobs.filter(j => downloadSite(j.site) === id && jobActions(j).includes('retry'))
            : command === 'retryFailed' ? selectedJobs.filter(j => jobActions(j).includes('retry')) : [];
        const ids = command==='removeMany' ? (Array.isArray(id)?id:[])
            : ['clearFinished','retryBatch','retryFailed','retrySite'].includes(command) ? targets.map(j=>j.id) : [typeof id==='string'?id:undefined];
        /** @type {Map<string,import('../../../lib/download_contracts').DownloadJob>} */
        const selectedById=new Map();
        if(command==='clearFinished')for(const job of selectedJobs)if(!selectedById.has(job.id))selectedById.set(job.id,job);
        const selectedIds=new Set(ids);
        store.setState({busy:true,error:'',retryOutcome:null,pendingAction:command,...(['cancelBatch','retryBatch'].includes(command)?{pendingBatch:String(id)}:{}),...(command==='clearFinished'?{removingIds:targets.flatMap(j=>[j.id,j.op].filter(Boolean)),jobs:selectedJobs.filter(j=>!selectedIds.has(j.id))}:{})});
        requestingCommands = true;
        try {
            const failedIds=/** @type {string[]} */([]); let refused=0;
            // At most four in flight; every response settles before exposing the final list, including partial refusals.
            for(let offset=0;offset<ids.length;offset+=4)await Promise.all(ids.slice(offset,offset+4).map(async selected=>{
                try {
                    const r=await chrome.runtime.sendMessage({action:'DOWNLOADS_COMMAND',command:(command==='clearFinished'||command==='removeMany')?'remove':(command==='retryBatch' || command==='retryFailed' || command==='retrySite')?'retry':command,id:selected,...(command==='markPublished'?{op}:{})});
                    if(!r?.success)throw Error();
                    if(command==='clearFinished') {
                        const cleared=/** @type {string} */(selected);removed.add(cleared);
                        if(!disposed)store.setState((/** @type {import('../../../lib/download_contracts').DownloadsViewState} */s)=>({dismissedIds:[...new Set([...s.dismissedIds,selectedById.get(cleared)?.op || cleared])]}));
                    }
                } catch(_) {refused++;if(selected)failedIds.push(selected);}
            }));
            requestingCommands = false;
            if(command==='removeMany'){await load();return {failedIds,removedCount:ids.length-refused};}
            if(command==='retryFailed'||command==='retrySite'){if(!disposed)store.setState({retryOutcome:{retried:ids.length-refused,refused}});await load();return;}
            if(refused)throw Error();
            if (command !== 'clearFinished')
                await load();
            return true;
        }
        catch (_) {
            if (!disposed)
                store.setState({ error: command === 'cancelBatch' ? 'downloads.batchCancelFailed' : command === 'retryBatch' ? 'downloads.batchRetryFailed' : 'downloads.commandFailed' });
            // a refused click may already have stored the intent (a later write failed): show the committed state, so the action stays accurate and can be repeated
            if (command === 'cancelBatch' || command === 'retryBatch')
                await load();
            return false;
        }
        finally {
            requestingCommands = false;
            if (command === 'clearFinished') {
                if (!disposed)
                    store.setState({ removingIds: [], jobs: lastJobs.filter(j => !removed.has(j.id)) });
                await load();
            }
            if (!disposed)
                store.setState({ busy: false, pendingBatch: '', pendingAction: '' });
        }
    }
    /** @param {{status?:string,q?:string,media?:string}} patch */
    function setFilters(patch) {
        if(disposed)return;
        const before=store.getState().filters;
        store.setState({filters:{status:typeof patch.status==='string' && ['all','active','failed','complete'].includes(patch.status)?patch.status:before.status,q:typeof patch.q==='string'?patch.q.slice(0,200):before.q,media:['all','image','video'].includes(patch.media || '')?patch.media:before.media}});
    }
    function visible() {
        const {jobs,filters}=store.getState();
        const q=filters.q.trim().toLocaleLowerCase();
        return jobs.filter(j=>matchesFilter(j,filters,q));
    }
    return { store, view, job: (/** @type {string} */ id)=>byId.get(id), load, command, setFilters, visible, dispose() { disposed = true; syncView(); chrome.runtime.onMessage?.removeListener(changed); } };
}

/** Bound DOM work without dropping searchable history, active work or a notification target.
 * @param {import('../../../lib/download_contracts').DownloadJob[]} jobs @param {number} limit @param {string} focus */
export function historyWindow(jobs, limit, focus = '') {
    const sorted=jobs.slice().sort((a,b)=>(b.createdAt || 0)-(a.createdAt || 0)), shown=new Set();
    let finished=0;
    for (const j of sorted) {
        if (!['complete','failed','cancelled'].includes(j.state) || (j.op || j.id)===focus || finished++ < limit) shown.add(j.batch || j.id);
    }
    // Keep the producer's display order and every file of a selected post.
    return jobs.filter(j=>shown.has(j.batch || j.id));
}

/** Operation records by id, the first of a repeated id winning as `records.find` did; one pass replaces a scan per job.
 * @param {{id:string}[]} records */
export function recordsById(records) {
    const byId=new Map();
    for (const r of records) if(!byId.has(r.id))byId.set(r.id,r);
    return byId;
}

/** The jobs a filter keeps, judged with the output evidence of their operation record.
 * @param {any[]} jobs @param {Map<string,any>} byId @param {{status:string,q:string,media?:string}} filters */
export function matchingJobs(jobs, byId, filters) {
    const q=filters.q.trim().toLocaleLowerCase();
    return jobs.filter(j=>matchesFilter(j,filters,q,byId));
}

/** The domains of a job's service group; the group is resolved once, not once per listed service.
 * @param {unknown} site */
function siteDomains(site) {
    const id=downloadSite(site);
    return SITES.find(s=>s.id===id)?.domains || [];
}

/** @param {any} job @param {{status:string,q:string,media?:string}} filters @param {string} q @param {Map<string,any>} [byId] */
function matchesFilter(job,filters,q,byId) {
    const output=byId ? byId.get(job.op || job.id)?.output : job.output;
    return (filters.status==='all' || filters.status==='active' && !['complete','failed','cancelled'].includes(job.state) || job.state===filters.status)
        && (!filters.media || filters.media==='all' || mediaType(job.filename,output?.type)===filters.media)
        && (!q || [job.filename,job.author?.name,job.author?.id,job.author?.name?'@'+job.author.name:'',job.author?.id?'@'+job.author.id:'',job.site,...siteDomains(job.site)].filter(Boolean).join(' ').toLocaleLowerCase().includes(q));
}

/** Presentation-only predicate, shared with historical operation rows.
 * @param {any} job @param {{status:string,q:string,media?:string}} filters */
export function matchesDownload(job,filters) {
    return matchesFilter(job,filters,filters.q.trim().toLocaleLowerCase());
}

/** @param {string | undefined} filename @param {unknown} type @returns {'image'|'video'|'unknown'} */
function mediaType(filename,type) {
    if(type==='pic' || type==='gif')return 'image';
    if(type==='video')return 'video';
    const ext=/\.([a-z0-9]+)$/i.exec(filename || '')?.[1]?.toLowerCase();
    return ['jpg','jpeg','png','gif','webp','avif','bmp','svg'].includes(ext || '')?'image'
        :['mp4','webm','mov','m4v','mkv','avi'].includes(ext || '')?'video':'unknown';
}

/** Presentation grouping from retained output evidence when available, otherwise the filename hint. GIFs belong to Images; unknowns stay in All.
 * @param {any} job @returns {'image'|'video'|'unknown'} */
export function downloadMedia(job) {
    return mediaType(job.filename,job.output?.type);
}

/** The row actions a job has, in display order; the popup and the full manager render the same list.
 * @param {import('../../../lib/download_contracts').DownloadJob & {managed?: boolean, ready?: boolean}} job
 * @returns {('cancel'|'retry'|'checkExport')[]} */
export function jobActions(job) {
    if(job.error==='DELETE_PENDING')return [];
    const managed = job.managed !== false;
    /** @type {('cancel'|'retry'|'checkExport')[]} */
    const out = [];
    if (managed && !['complete', 'failed', 'cancelled'].includes(job.state)) out.push('cancel');
    if (managed && !job.archived && job.state === 'failed' && job.error !== 'EXPORT_UNCERTAIN') out.push('retry');
    if (managed && !job.archived && job.state === 'failed' && job.error === 'EXPORT_UNCERTAIN') out.push('checkExport');
    return out;
}

/** A saved job's actual backend, never today's destination preference. Imported rows carry no filesystem authority.
 * @param {import('../../../lib/download_contracts').DownloadJob} job */
export function folderLocation(job) {
    if(job.archived || job.state!=='complete')return null;
    if(job.location==='directory')return 'directory';
    return typeof job.downloadId==='number' && Number.isSafeInteger(job.downloadId) && job.downloadId>=0?'browser':null;
}

/** Reveal only the exact still-existing browser-owned result. No path, shell command or replacement download is accepted.
 * @param {import('../../../lib/download_contracts').DownloadJob} job @param {any} chrome */
export async function showDownloadInFolder(job, chrome) {
    if(folderLocation(job)!=='browser' || !chrome.downloads?.search || !chrome.downloads?.show)throw Error('FILE_LOCATION_UNAVAILABLE');
    const [item]=await chrome.downloads.search({id:job.downloadId});
    if(!item || item.id!==job.downloadId || item.state!=='complete' || item.exists!==true || item.byExtensionId!==chrome.runtime.id)throw Error('FILE_LOCATION_UNAVAILABLE');
    // shortcut: Chrome's show() returns void; verify file-manager visibility manually when testing a browser/OS change.
    chrome.downloads.show(item.id);
}
/** Existing service IDs and domain aliases share one Downloads group. No media URL or filename is used.
 * @param {unknown} value */
export function downloadSite(value) {
    const raw = typeof value === 'string' ? value.toLowerCase().replace(/^www\./, '') : '';
    if (!raw || raw === 'unknown-site' || !/^[a-z0-9.-]{1,100}$/.test(raw)) return 'unknown-site';
    const site = raw === 'pawchive.pw' ? 'pawchive' : raw;
    return SITES.find(s => s.id === site || s.domains?.some(domain => site === domain || site.endsWith('.' + domain)))?.id || site;
}
/** @typedef {import('../../../lib/download_contracts').DownloadJob} Job */
/** @typedef {import('../../../lib/download_contracts').DownloadBatch} Batch */
/** @typedef {{id:string,createdAt:number,site:string,batch?:Batch,jobs:Job[],remaining:number}} Entry */
/** @typedef {{site:string,createdAt:number,entries:Entry[],jobs:Job[],remaining:number,failed:number}} SiteGroup */
/** One group per owning site, promoted only by a new download request (not progress or a late batch member).
 * @param {Job[]} jobs @param {Batch[]} batches @returns {SiteGroup[]} */
export function groupDownloads(jobs, batches) {
    const terminal = new Set(['complete', 'failed', 'cancelled']);
    /** @type {Map<string|undefined,Job[]>} */
    const byBatch = new Map();
    for (const j of jobs) { const list = byBatch.get(j.batch); if (list) list.push(j); else byBatch.set(j.batch, [j]); }
    const shown = new Map(batches.filter(b => b.remaining > 0 || byBatch.has(b.id)).map(b => [b.id, b]));
    const ordinal = (/** @type {Job} */ j) => typeof j.batchIndex === 'number' && Number.isSafeInteger(j.batchIndex) && j.batchIndex >= 0 ? j.batchIndex : Number.MAX_SAFE_INTEGER;
    /** @type {Entry[]} */
    const entries = [...shown.values()].map(batch => ({id:'batch-' + batch.id,createdAt:batch.createdAt,site:downloadSite(batch.site),batch,
        jobs:(byBatch.get(batch.id) || []).slice().sort((a,b) => ordinal(a)-ordinal(b) || (a.createdAt || 0)-(b.createdAt || 0) || a.id.localeCompare(b.id)),remaining:batch.remaining}));
    for (const job of jobs) if (!job.batch || !shown.has(job.batch)) entries.push({id:'job-' + job.id,createdAt:job.createdAt || 0,site:downloadSite(job.site),jobs:[job],remaining:terminal.has(job.state)?0:1});
    /** @type {Map<string,SiteGroup>} */
    const groups = new Map();
    for (const entry of entries) {
        let group = groups.get(entry.site);
        if (!group) { group = {site:entry.site,createdAt:entry.createdAt,entries:[],jobs:[],remaining:0,failed:0}; groups.set(entry.site,group); }
        group.createdAt = Math.max(group.createdAt,entry.createdAt);
        group.entries.push(entry);group.jobs.push(...entry.jobs);group.remaining += entry.remaining;
        group.failed += entry.batch ? entry.batch.failed : entry.jobs.filter(j => j.state === 'failed').length;
    }
    for (const group of groups.values()) group.entries.sort((a,b) => b.createdAt-a.createdAt);
    return [...groups.values()].sort((a,b) => b.createdAt-a.createdAt || a.site.localeCompare(b.site));
}

/** Measured complete files retained for export; excludes receiving bytes, cache and unrelated origin storage.
 * @param {import('../../../lib/download_contracts').DownloadJob[]} jobs */
export function preparedStorage(jobs) {
    let count=0,bytes=0,unknown=0;
    for (const j of jobs) if (j.ready) {count++;if(Number.isSafeInteger(j.total) && Number(j.total)>=0)bytes+=Number(j.total);else unknown++;}
    return {count,bytes,unknown};
}
