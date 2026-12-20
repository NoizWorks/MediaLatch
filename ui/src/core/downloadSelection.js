// @ts-check
import { groupDownloads, jobActions } from './downloads.js';

/** @typedef {{ readonly ids: ReadonlySet<string>, readonly anchorId: string | null }} DownloadSelectionState */

/** @type {DownloadSelectionState} */
export const EMPTY_SELECTION = Object.freeze({ ids: new Set(), anchorId: null });

/** @returns {DownloadSelectionState} */
export function clearSelection() {
  return EMPTY_SELECTION;
}

/**
 * Reconciles selection against current stable job IDs, dropping removed IDs while retaining valid ones across reorders/snapshots.
 * @param {DownloadSelectionState} state
 * @param {Iterable<string>} validIds
 * @returns {DownloadSelectionState}
 */
export function reconcileSelection(state, validIds) {
  if (!state.ids.size && !state.anchorId) return state;
  const valid = validIds instanceof Set ? validIds : new Set(validIds);
  let changed = false;
  /** @type {Set<string>} */
  const next = new Set();
  for (const id of state.ids) {
    if (valid.has(id)) next.add(id);
    else changed = true;
  }
  const nextAnchor = state.anchorId && valid.has(state.anchorId) ? state.anchorId : null;
  if (nextAnchor !== state.anchorId) changed = true;
  if (!changed) return state;
  if (!next.size && !nextAnchor) return EMPTY_SELECTION;
  return { ids: next, anchorId: nextAnchor };
}

/**
 * Toggles a single job ID or selects an inclusive range in the current displayed order when Shift is held.
 * Hidden rows (absent from `displayedIds`) are never included in a Shift range.
 * @param {DownloadSelectionState} state
 * @param {string} id
 * @param {readonly string[]} displayedIds
 * @param {boolean} [shiftKey]
 * @param {boolean} [checked]
 * @returns {DownloadSelectionState}
 */
export function toggleSelectionItem(state, id, displayedIds, shiftKey = false, checked) {
  if (typeof id !== 'string' || !id) return state;
  if (shiftKey) {
    const anchorIndex = state.anchorId ? displayedIds.indexOf(state.anchorId) : -1;
    const targetIndex = displayedIds.indexOf(id);
    if (anchorIndex >= 0 && targetIndex >= 0) {
      const from = Math.min(anchorIndex, targetIndex);
      const to = Math.max(anchorIndex, targetIndex);
      const next = new Set(state.ids);
      for (let i = from; i <= to; i++) {
        const rangeId = displayedIds[i];
        if (rangeId) next.add(rangeId);
      }
      return { ids: next, anchorId: state.anchorId };
    }
  }
  const next = new Set(state.ids);
  const shouldSelect = typeof checked === 'boolean' ? checked : !next.has(id);
  if (shouldSelect) next.add(id);
  else next.delete(id);
  return { ids: next, anchorId: id };
}

/** A Gallery range is inclusive by visible card. An album card always contributes all its matching files.
 * @param {DownloadSelectionState} state
 * @param {string} id
 * @param {readonly (readonly string[])[]} cards
 * @param {boolean} shiftKey
 * @param {boolean} [checked]
 * @returns {DownloadSelectionState}
 */
export function toggleSelectionCard(state, id, cards, shiftKey, checked) {
  const target = cards.findIndex(card => card.includes(id));
  if (target < 0) return state;
  const anchorId = state.anchorId;
  const anchor = shiftKey && anchorId ? cards.findIndex(card => card.includes(anchorId)) : -1;
  const next = new Set(state.ids);
  if (anchor >= 0) {
    for (const card of cards.slice(Math.min(anchor, target), Math.max(anchor, target) + 1)) {
      for (const member of card) next.add(member);
    }
    return { ids: next, anchorId };
  }
  const card = cards[target];
  const select = checked ?? !card.every(member => next.has(member));
  for (const member of card) {
    if (select) next.add(member);
    else next.delete(member);
  }
  return { ids: next, anchorId: card[0] };
}

/**
 * Selects all currently matching jobs, including matching items beyond the rendered Load more window.
 * @param {readonly { id?: string }[]} matchingJobs
 * @returns {DownloadSelectionState}
 */
export function selectAllMatching(matchingJobs) {
  /** @type {Set<string>} */
  const next = new Set();
  for (const job of matchingJobs) {
    if (job && typeof job.id === 'string' && job.id) next.add(job.id);
  }
  return next.size ? { ids: next, anchorId: null } : EMPTY_SELECTION;
}

/**
 * Exact top-to-bottom job IDs currently visible on screen (excluding jobs hidden inside collapsed site or batch groups).
 * @param {{
 *   jobs: import('../../../lib/download_contracts').DownloadJob[],
 *   batches: import('../../../lib/download_contracts').DownloadBatch[],
 *   grouping: string,
 *   gallery: boolean,
 *   focusId?: string,
 *   groupOpen?: Readonly<Record<string, boolean>>
 * }} params
 * @returns {string[]}
 */
export function displayedDownloadIds({ jobs, batches, grouping, gallery, focusId = '', groupOpen }) {
  const groups = groupDownloads(jobs, batches);
  const timelineEntries = groups.flatMap(g => g.entries).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  if (gallery) {
    if (grouping === 'timeline') return timelineEntries.flatMap(e => e.jobs.map(j => j.id));
    return groups.flatMap(g => {
      if (groupOpen && groupOpen['site:' + g.site] === false) return [];
      return [...g.entries.filter(e => !e.batch), ...g.entries.filter(e => e.batch)].flatMap(e => e.jobs.map(j => j.id));
    });
  }
  const hasFocus = (/** @type {readonly { id: string, op?: string | null }[]} */ list) =>
    Boolean(focusId) && list.some(j => (j.op || j.id) === focusId);
  const isBatchOpen = (/** @type {{ batch?: import('../../../lib/download_contracts').DownloadBatch, jobs: import('../../../lib/download_contracts').DownloadJob[] }} */ entry, /** @type {boolean} */ initial) => {
    if (!entry.batch) return true;
    const key = 'batch:' + entry.batch.id;
    if (groupOpen && Object.prototype.hasOwnProperty.call(groupOpen, key)) return Boolean(groupOpen[key]);
    return entry.batch.remaining > 0 || hasFocus(entry.jobs) || initial;
  };
  /** @type {string[]} */
  const out = [];
  if (grouping === 'timeline') {
    timelineEntries.forEach((entry, index) => {
      if (isBatchOpen(entry, index === 0)) {
        for (const j of entry.jobs) out.push(j.id);
      }
    });
    return out;
  }
  groups.forEach((group, index) => {
    const siteKey = 'site:' + group.site;
    const siteOpen = groupOpen && Object.prototype.hasOwnProperty.call(groupOpen, siteKey)
      ? Boolean(groupOpen[siteKey])
      : (group.remaining > 0 || hasFocus(group.jobs) || index === 0);
    if (!siteOpen) return;
    for (const entry of group.entries) {
      if (!entry.batch) {
        for (const j of entry.jobs) out.push(j.id);
      }
    }
    const firstBatch = group.entries.find(e => e.batch);
    for (const entry of group.entries) {
      if (entry.batch && isBatchOpen(entry, entry === firstBatch)) {
        for (const j of entry.jobs) out.push(j.id);
      }
    }
  });
  return out;
}

/**
 * Whether a selected job is eligible for record removal: terminal only, never active, and never an unverified export.
 * @param {any} job
 * @returns {boolean}
 */
export function canRemoveSelectedJob(job) {
  if (!job || typeof job.id !== 'string' || !job.id) return false;
  if (!['complete', 'failed', 'cancelled'].includes(job.state)) return false;
  if (job.error === 'EXPORT_UNCERTAIN') return false;
  const actions = jobActions(job);
  return !actions.includes('cancel') && !actions.includes('checkExport');
}

/**
 * Splits currently selected jobs into eligible removable IDs and ineligible IDs that must remain untouched.
 * @param {readonly any[]} jobs
 * @param {ReadonlySet<string>} selectedIds
 * @returns {{ removableIds: string[], retainedIds: string[] }}
 */
export function partitionSelectedForRemoval(jobs, selectedIds) {
  /** @type {string[]} */
  const removableIds = [];
  /** @type {string[]} */
  const retainedIds = [];
  if (!selectedIds.size) return { removableIds, retainedIds };
  const seen = new Set();
  for (const job of jobs) {
    if (!job || typeof job.id !== 'string' || !selectedIds.has(job.id) || seen.has(job.id)) continue;
    seen.add(job.id);
    if (canRemoveSelectedJob(job)) removableIds.push(job.id);
    else retainedIds.push(job.id);
  }
  return { removableIds, retainedIds };
}

/**
 * Collects de-duplicated validated post operation IDs for selected jobs in display order, plus count of selected operations without a valid post URL.
 * @param {readonly any[]} orderedJobs
 * @param {ReadonlySet<string>} selectedIds
 * @param {Map<string, any>} recordIndex
 * @param {(url: unknown) => string} safePostUrl
 * @returns {{ sourceOps: string[], missingCount: number }}
 */
export function selectedSourceOperations(orderedJobs, selectedIds, recordIndex, safePostUrl) {
  /** @type {string[]} */
  const sourceOps = [];
  const validOps = new Set();
  const missingOps = new Set();
  for (const job of orderedJobs) {
    if (!job || typeof job.id !== 'string' || !selectedIds.has(job.id)) continue;
    const op = String(job.op || job.id);
    const rawUrl = recordIndex.get(op)?.postUrl || job.postUrl;
    if (safePostUrl(rawUrl)) {
      missingOps.delete(op);
      if (!validOps.has(op)) {
        validOps.add(op);
        sourceOps.push(op);
      }
    } else if (!validOps.has(op)) {
      missingOps.add(op);
    }
  }
  return { sourceOps, missingCount: missingOps.size };
}

const ESCAPE_OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-slot="job-info-content"]',
  '[data-slot="folder-limit-info"]',
  '[data-slot="dropdown-menu-content"]',
  '[data-slot="select-content"]',
  '[data-slot="image-preview"]',
  '.ml-post-overlay',
  '.ml-post-link-overlay',
].join(',');

const ESCAPE_TEXT_SELECTOR = [
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"])',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '[role="textbox"]',
  '[role="searchbox"]',
  '[role="combobox"]',
].join(',');

/**
 * True when Escape belongs to a focused text control or an active menu/popover/select/dialog overlay.
 * @param {EventTarget | null} target
 * @param {Document | undefined | null} doc
 * @returns {boolean}
 */
export function isSelectionEscapeBlocked(target, doc) {
  const checkElement = (/** @type {any} */ el) => {
    if (!el || typeof el.closest !== 'function') return false;
    if (el.closest(ESCAPE_TEXT_SELECTOR) || el.closest(ESCAPE_OVERLAY_SELECTOR)) return true;
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-expanded') === 'true' && el.getAttribute('aria-haspopup')) return true;
    return false;
  };
  if (checkElement(target)) return true;
  if (doc) {
    if (checkElement(doc.activeElement)) return true;
    if (typeof doc.querySelector === 'function' && doc.querySelector(ESCAPE_OVERLAY_SELECTOR)) return true;
  }
  return false;
}
