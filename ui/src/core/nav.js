// Section navigation of the full extension page. Deep links: popup.html#<section>, popup.html?section=<section>,
// popup.html?op=<operation id> (opens the Downloads section; the results list expands that operation).

export const SECTIONS = Object.freeze(['downloads', 'history', 'storage', 'posting', 'saving', 'notifications', 'embed', 'updates', 'debug', 'about']);
// Sections served by the explicit "Save settings" button; the others apply immediately.
export const SETTINGS_SECTIONS = Object.freeze(['saving', 'embed']);
export const DEFAULT_SECTION = 'history';

/**
 * Chooses the section from a URL (query ?op= wins, then ?section=, then #hash). Unknown values fall back.
 * @returns {string}
 */
export function sectionFromLocation(loc) {
  try {
    const params = new URLSearchParams((loc && loc.search) || '');
    if (params.get('op')) return 'downloads';
    const q = String(params.get('section'));
    if (SECTIONS.includes(q)) return q;
    const h = String((loc && loc.hash) || '').replace(/^#/, '');
    if (SECTIONS.includes(h)) return h;
  } catch (_) { /* fall through to the default */ }
  return DEFAULT_SECTION;
}

/** The operation id of a ?op= deep link, or ''. */
export function focusIdFromLocation(loc) {
  try { return new URLSearchParams((loc && loc.search) || '').get('op') || ''; } catch (_) { return ''; }
}

const KNOWN_FOR_LINKS = SECTIONS;

/** URL of a section of the full page; an unknown section opens the default one. */
export function pageUrl(chromeApi, section) {
  return chromeApi.runtime.getURL(`popup/popup.html#${KNOWN_FOR_LINKS.includes(section) ? section : 'history'}`);
}

/** Deep link to one operation in the Downloads section (?op= selects it whatever the fragment says). */
export function operationUrl(chromeApi, id) {
  return chromeApi.runtime.getURL(`popup/popup.html?op=${encodeURIComponent(id)}#downloads`);
}

/**
 * Computes the target URL for explicit section navigation, consuming the ?section= query parameter
 * and consuming ?op= when navigating away from the Downloads section, while preserving all other
 * query parameters (e.g. ?draft=, ?previewJob=) and capability flags.
 *
 * @param {{ search?: string, pathname?: string }} loc
 * @param {string} nextSection
 * @returns {string} Target path with query and hash suitable for history.replaceState
 */
export function targetUrlForSection(loc, nextSection) {
  const next = SECTIONS.includes(nextSection) ? nextSection : DEFAULT_SECTION;
  try {
    const rawSearch = ((loc && loc.search) || '').split('#')[0];
    const params = new URLSearchParams(rawSearch);
    params.delete('section');
    if (next !== 'downloads') {
      params.delete('op');
    }
    const pathname = (loc && loc.pathname) || '';
    const searchStr = params.toString();
    return `${pathname}${searchStr ? `?${searchStr}` : ''}#${next}`;
  } catch (_) {
    return `#${next}`;
  }
}
