// Native download IDs and session persistence; imported at the original tracking initialization boundary.
const trackedDownloadIds = new Set();

// Every write of the persisted id list, including startup rehydration, runs through one promise chain. The in-memory
// set is the live state and changes synchronously; storage only mirrors it. A reader therefore waits for the writes queued before it and
// then reads the set: it never merges a storage snapshot taken before an in-flight write, which would bring a finished id back.
// A queued update must not await a reader (it would wait for itself).
let trackedIdsChain = Promise.resolve();
function updateTrackedIdsList(update) {
  const step = async () => {
    await hydrateTrackedDownloadIds();
    await reconcileUnavailableDownloads();
    const result = await update();
    await persistTrackedDownloadIds();
    return result;
  };
  const run = trackedIdsChain.then(step, step);
  trackedIdsChain = run.then(() => undefined, () => undefined);
  return run;
}

// Rehydrate tracked download IDs from session storage on service worker activation. A failed read is not evidence that nothing is
// running: every queued operation retries it (one read each) until one succeeds. Until then only ids known to this worker are tracked.
// Ids removed meanwhile stay removed (also in storage, so a later restart cannot resurrect them); ids added meanwhile are kept and persisted.
let trackedIdsHydrated = false;
const trackedIdsRemovedBeforeHydration = new Set();
const unavailableDownloads = new Set();
let trackedIdsRevision = 0;
let trackedIdsDirty = false;
function markTrackedIdsDirty() { trackedIdsDirty = true; trackedIdsRevision++; }
async function persistTrackedDownloadIds() {
  // Until hydration succeeds, a snapshot would erase IDs that are still unknown to this worker.
  if (!trackedIdsHydrated || !trackedIdsDirty) return;
  const storage = chrome.storage?.session || chrome.storage?.local;
  if (!storage?.set) return;
  const revision = trackedIdsRevision;
  const snapshot = [...trackedDownloadIds];
  try {
    await storage.set({ trackedDownloadIds: snapshot });
    if (revision === trackedIdsRevision) trackedIdsDirty = false;
  } catch (e) {
    console.warn('[MediaLatch] Не удалось сохранить trackedDownloadIds:', e);
  }
}
async function reconcileUnavailableDownloads(){
  for(const id of unavailableDownloads)try{
    if(!trackedDownloadIds.has(id)){unavailableDownloads.delete(id);continue;}
    const items=await chrome.downloads.search({id});if(!Array.isArray(items))continue;
    unavailableDownloads.delete(id);
    if(!items.length || ['complete','interrupted'].includes(items[0].state)){trackedDownloadIds.delete(id);markTrackedIdsDirty();}
  }catch(_){}

}
async function hydrateTrackedDownloadIds() {
  if (trackedIdsHydrated) return;
  const storageApi = chrome.storage?.session || chrome.storage?.local;
  if (!storageApi?.get) {
    trackedIdsHydrated = true;
    return;
  }
  try {
    const data = await storageApi.get({ trackedDownloadIds: [] });
    const list = Array.isArray(data.trackedDownloadIds) ? data.trackedDownloadIds : [];
    const ended = new Set();
    for(const id of list)try {
      const items=await chrome.downloads.search({id});
      if(Array.isArray(items) && (!items.length || ['complete','interrupted'].includes(items[0].state)))ended.add(id);
    }catch(_){unavailableDownloads.add(id);} // An unavailable lookup is not proof that the download ended.
    const merged = list.filter(id => !trackedIdsRemovedBeforeHydration.has(id) && !ended.has(id));
    for (const id of trackedDownloadIds) {
      if (!merged.includes(id)) merged.push(id);
    }
    for (const id of merged) trackedDownloadIds.add(id);
    trackedIdsHydrated = true;
    trackedIdsRemovedBeforeHydration.clear();
    if (storageApi.set && (merged.length !== list.length || merged.some((id, i) => id !== list[i]))) {
      markTrackedIdsDirty();
    }
  } catch (e) {}
}
updateTrackedIdsList(() => {});

async function addTrackedDownloadId(id) {
  if (isFileExport(id) || id === undefined || id === null) return;
  trackedDownloadIds.add(id);
  trackedIdsRemovedBeforeHydration.delete(id);
  markTrackedIdsDirty();
  await updateTrackedIdsList(() => {
    trackedDownloadIds.add(id);
    markTrackedIdsDirty();
  });
}

async function removeTrackedDownloadId(id) {
  if (id === undefined || id === null) return;
  trackedDownloadIds.delete(id);
  if (!trackedIdsHydrated) trackedIdsRemovedBeforeHydration.add(id);
  markTrackedIdsDirty();
  await updateTrackedIdsList(() => {
    trackedDownloadIds.delete(id);
    markTrackedIdsDirty();
  });
}

async function isTrackedDownloadId(id) {
  if (id === undefined || id === null) return false;
  return updateTrackedIdsList(() => trackedDownloadIds.has(id));
}

async function getTrackedDownloadCount() {
  return updateTrackedIdsList(() => trackedDownloadIds.size);
}
