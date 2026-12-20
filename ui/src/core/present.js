// Presentation helpers shared by the popup and the full page: texts, row parts, statistics wording and clipboard
// access. Pure functions of an allow-listed record (ImageSaverFeedback.sanitizeRecord); no DOM, no chrome.
// UI-LOCALIZATION-01: text functions take the interface language (Russian by default for older callers) and
// translates through the shared catalogue (lib/i18n.js); records keep no text, so old records follow the selected language.
import { I18n, translator } from './i18n.js';

const byteFormats = new Map();
const timeFormats = new Map();
const dateTimeFormats = new Map();

/** Remaining duration; keep hours unbounded for downloads lasting longer than a day. */
export function formatDuration(seconds, lang = 'ru') {
  const total = Math.max(0, Math.ceil(seconds));
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60;
  return translator(lang).t(hours ? 'downloads.duration.hours' : total >= 60 ? 'downloads.duration.minutes' : 'downloads.duration.seconds', { hours, minutes, seconds: total % 60 });
}

/** Decimal bytes with localized units; large KB values do not carry redundant decimals. */
export function formatBytes(n, lang = 'en') {
  if (!Number.isFinite(n) || n < 0) return translator(lang).t('stats.size.unknown');
  const ru = lang === 'ru', unit = ru ? ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'] : ['B', 'KB', 'MB', 'GB', 'TB'];
  let index = n >= 1e12 ? 4 : n >= 1e9 ? 3 : n >= 1e6 ? 2 : n >= 1e3 ? 1 : 0;
  let value = n / 1000 ** index;
  if (index === 1 && Math.round(value) >= 1000) { index = 2; value = n / 1e6; }
  const digits = index > 1 || (index === 1 && value < 10) ? 1 : 0;
  const locale = I18n.locale(lang), key = locale + ':' + digits;
  let formatter = byteFormats.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    byteFormats.set(key, formatter);
  }
  return `${formatter.format(value)}\u00a0${unit[index]}`;
}

/** Short states shown as an icon in the row. */
export const PENDING_STATES = Object.freeze(['resolving', 'converting', 'saving']);

// Russian texts kept as constants for the regression tests; the pages translate the keys 'report.retryHint' and 'report.privacy'.
export const RETRY_HINT = translator('ru').t('report.retryHint');
export const REPORT_PRIVACY = translator('ru').t('report.privacy');

// Failure texts (UI-COMPLETION-01). The shared taxonomy in lib/feedback.js (classifyFailure/categoryText) explains every category;
// these few manager/resolver codes have no category of their own there, so they get their own catalogue texts here.
const CODE_TEXT = Object.freeze({
  STORAGE_QUOTA: ['failure.storageQuota.title', 'failure.storageQuota.text', 'failure.storageQuota.next'],
  PREPARED_FILE_MISSING: ['failure.preparedMissing.title', 'failure.preparedMissing.text', 'failure.preparedMissing.next'],
  SOURCE_EXPIRED: ['failure.sourceExpired.title', 'failure.sourceExpired.text', 'failure.sourceExpired.next'],
  BATCH_LIMIT: ['failure.batchLimit.title', 'failure.batchLimit.text', 'failure.batchLimit.next'],
  DIRECTORY_ACCESS_REQUIRED: ['failure.directory.title', 'saving.directoryAccess', ''],
  DIRECTORY_WRITE_FAILED: ['failure.directory.title', 'saving.directoryWriteFailed', ''],
  EXPORT_UNCERTAIN: ['failure.uncertain.title', 'saving.exportUncertain', ''],
  // Cloud destinations: the same texts the Storage section shows, each with the supported next step; the prepared file is kept where the job allows an export retry.
  ...Object.fromEntries(['CLOUD_MFA_REQUIRED','CLOUD_LOGIN_INVALID','CLOUD_CHANNEL_INVALID','CLOUD_CHANNEL_DENIED','CLOUD_CHANNEL_LIMIT','CLOUD_FILE_TOO_LARGE','CLOUD_MEDIA_REJECTED','CLOUD_NOT_CONFIGURED', 'CLOUD_NOT_CONNECTED', 'CLOUD_RECONNECT_REQUIRED', 'CLOUD_ACCOUNT_CHANGED', 'CLOUD_AUTH_FAILED', 'CLOUD_QUOTA', 'CLOUD_RATE_LIMIT', 'CLOUD_UNAVAILABLE', 'CLOUD_PROTOCOL',
    'CLOUD_UPLOAD_FAILED', 'CLOUD_FOLDER_FAILED', 'CLOUD_UNSUPPORTED', 'INVALID_DESTINATION'].map((code) => [code, ['failure.cloud.title', 'cloud.error.' + code, 'failure.cloud.next']])),
});
// Manager codes that name an existing category of the shared taxonomy.
const CODE_CATEGORY = Object.freeze({ HTTP_ERROR: 'server_error', INCOMPLETE_BODY: 'network', EXPORT_FAILED: 'download_interrupted' });

function codeText(code, lang) {
  const keys = CODE_TEXT[code];
  if (!keys) return null;
  const { t } = translator(lang);
  return { title: t(keys[0]), explanation: t(keys[1]), nextStep: keys[2] ? t(keys[2]) : '' };
}

/**
 * Localized { title, explanation, nextStep, code } for a download-manager error code. Chrome download interruption reasons
 * (FILE_*, NETWORK_*, SERVER_*, USER_*, CRASH) are classified as download errors; an unknown code is explained as undetermined
 * and kept visible as the code itself.
 */
export function jobFailure(FB, code, lang = 'ru') {
  const c = String(code || '');
  const own = codeText(c, lang);
  if (own) return { ...own, code: c };
  const http = /^HTTP_(\d{3})$/.exec(c);
  const status = http ? Number(http[1]) : null;
  const category = CODE_CATEGORY[c] || FB.classifyFailure(http ? { status } : /^(FILE|NETWORK|SERVER|USER)_|^CRASH$/.test(c) ? { downloadError: c } : { code: c });
  return { ...FB.categoryText(category, status, lang, c), code: c };
}

/**
 * FB.summarize, with the code texts above for a failed/interrupted record whose code has one, so the row and details say the
 * same as the manager card (a storage-quota failure is recorded under download_interrupted, for example). The structured
 * category, stage, status and code lines are left as recorded.
 */
export function summarize(FB, record, lang = 'ru') {
  const summary = FB.summarize(record, lang);
  const own = record.failure && hasReport(record) ? codeText(record.failure.code, lang) : null;
  return own ? { ...summary, ...own } : summary;
}

/**
 * Row texts shared by the popup list and the history: the saved basename is the main text; result, site, type and (for an
 * unconfirmed name) the naming caveat are secondary. Records without a name (older records, failures before naming) keep
 * the previous summary line as the main text. Original names and extensions are shown as they are; sites use display labels.
 */
export function rowParts(FB, record, lang = 'ru', grouped = false) {
  const { t } = translator(lang);
  const summary = summarize(FB, record, lang);
  const author = FB.authorLabel(record.site, record.author);
  const siteLabel = FB.siteLabel(record.site || record.sourceHost || t('row.siteUnknown'));
  const site = [siteLabel, author].filter(Boolean).join(' · ');
  const type = record.output.type !== 'unknown'
    ? ' · ' + t(record.output.type === 'pic' ? 'type.pic' : record.output.type === 'gif' ? 'type.gif' : 'type.video') + (record.output.ext ? ' ' + record.output.ext : '')
    : '';
  if (!record.filename) return { name: '', meta: '', compact: '', legacy: `${summary.title} — ${site}${type}`, author, beforeAuthor: `${summary.title} — ${siteLabel}`, afterAuthor: type };
  const caveat = record.filenameKind === 'actual' ? '' : ` · ${t('row.intended')}`;
  const size = record.state === 'complete' && Number.isFinite(record.output.sizeBytes) ? ` · ${record.output.sizeKind === 'measured' ? '' : '≈ '}${formatBytes(record.output.sizeBytes, lang)}` : '';
  // Keep plain text for summaries; structured parts let the username be a link without parsing display text.
  const beforeAuthor = summary.title + (!grouped && siteLabel ? ' · ' + siteLabel : ''), afterAuthor = size + caveat;
  return { name: record.filename, meta: `${summary.title} — ${site}${type}${caveat}`, compact: beforeAuthor + (author ? ' · ' + author : '') + afterAuthor, legacy: '', author, beforeAuthor, afterAuthor };
}

export function filenameLine(record, lang = 'ru') {
  if (!record.filename) return '';
  return translator(lang).t(record.filenameKind === 'actual' ? 'filename.actual' : 'filename.intended', { name: record.filename });
}

function formatDate(ts, locale, formats, options) {
  try {
    const date = new Date(ts);
    if (Number.isNaN(date.getTime())) return date.toLocaleString();
    const key = locale || 'ru-RU';
    if (typeof key !== 'string') return new Intl.DateTimeFormat(key, options).format(date);
    let formatter = formats.get(key);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(key, options);
      if (formats.size >= 8) formats.delete(formats.keys().next().value);
      formats.set(key, formatter);
    }
    return formatter.format(date);
  } catch (_) {
    return '';
  }
}

const timeOptions = { hour: '2-digit', minute: '2-digit' };
const dateTimeOptions = { day: '2-digit', month: '2-digit', ...timeOptions };

export function formatTime(ts, locale) {
  return formatDate(ts, locale, timeFormats, timeOptions);
}

export function formatDateTime(ts, locale) {
  return formatDate(ts, locale, dateTimeFormats, dateTimeOptions);
}

/** Writes to the clipboard only on an explicit click; throws when no clipboard is available. */
export async function copyText(text, nav) {
  if (!nav || !nav.clipboard || typeof nav.clipboard.writeText !== 'function') throw new Error('CLIPBOARD_UNAVAILABLE');
  await nav.clipboard.writeText(text);
}

/** Whether a failed or interrupted result offers the retry hint and the bug report. */
export function hasReport(record) {
  return record.state === 'failed' || record.state === 'interrupted';
}

/** The bug-report text for a record (allow-listed fields only; notes are sanitized by the report builder). The report format is
 *  the same in every interface language. */
export function buildReportText(FB, record, notes, env, now) {
  return FB.buildReport(record, { notes: notes || '', env: { version: env.version, browser: env.browser }, ...(Number.isFinite(now) ? { now } : {}) });
}

/** A canonical profile from confirmed account metadata; preview hosts and display names never select its destination. */
export function authorProfileUrl(FB, site, value) {
  return FB.authorProfileUrl(site, value);
}

/** The validated owning-post URL of a record, or ''. */
export function postUrlOf(FB, record) {
  return FB.safePostUrl(record.postUrl) || '';
}

/**
 * The all-time statistics view. `stats` are the aggregate counters (or records to count); state: 'loading' | 'error' | 'ok';
 * `enabled` is the recording preference. Unknown or estimated metadata is shown as such: types are "verified" only with verified
 * evidence, sizes are summed only from measured values and the coverage is stated. Texts are in `lang`.
 */
export function statsView(FB, records, state, enabled, lang = 'ru') {
  const { t } = translator(lang);
  const view = { note: t('statistics.scope'), disabledNote: '', state: 'ok', message: '', tiles: [], types: [], sizeText: '' };
  if (!enabled) view.disabledNote = t('statistics.disabled');
  if (state === 'loading') { view.state = 'loading'; view.message = t('stats.loading'); return view; }
  if (state === 'error' || !records) { view.state = 'error'; view.message = t('statistics.loadFailed'); return view; }
  const s = Array.isArray(records) ? FB.computeStats(records) : records;
  const confirmed = s.success + s.failed;
  view.highlights = [
    {key:'saved',label:t('stats.savedTotal'),value:s.success},
    {key:'pic',label:t('stats.type.pic'),value:s.types.pic.total},
    {key:'video',label:t('stats.type.video'),value:s.types.video.total},
    {key:'gif',label:t('stats.type.gif'),value:s.types.gif.total},
    {key:'rate',label:t('stats.successRate'),value:confirmed ? (s.failed ? Math.min(99.9, Math.round(s.success / confirmed * 1000) / 10) : 100) : null},
  ];
  view.rateDefinition = t('stats.rateDefinition');
  if (!s.total) {
    view.state = 'empty';
    view.message = t('statistics.empty');
    return view;
  }
  view.tiles = [
    { key: 'total', label: t('statistics.total'), value: s.total },
    { key: 'success', label: t('stats.success'), value: s.success },
    { key: 'failed', label: t('stats.failed'), value: s.failed },
    { key: 'cancelled', label: t('stats.cancelled'), value: s.cancelled },
    { key: 'unknown', label: t('stats.unknown'), value: s.unknown },
  ];
  const typeRow = (key, label, v) => ({ key, label, value: v.total, verified: v.verified, hinted: v.hinted, detail: t('stats.typeDetail', { verified: v.verified, hinted: v.hinted }) });
  view.types = [
    typeRow('pic', t('stats.type.pic'), s.types.pic),
    typeRow('video', t('stats.type.video'), s.types.video),
    typeRow('gif', t('stats.type.gif'), s.types.gif),
    { key: 'unknown', label: t('stats.type.unknown'), value: s.types.unknown, detail: '' },
  ];
  const knownBytes = Number.isFinite(s.size?.knownBytes) && s.size.knownBytes >= 0 ? s.size.knownBytes : null;
  const rawCovered = Number.isFinite(s.size?.measuredCount) && s.size.measuredCount > 0 && knownBytes !== null ? s.size.measuredCount : 0;
  const covered = Math.min(s.success, rawCovered);
  view.volume = covered ? formatBytes(knownBytes, lang) : t('stats.size.unknown');
  view.volumePartial = covered > 0 && covered < s.success;
  view.sizeText = t('stats.size.text', {
    size: covered ? (view.volumePartial ? t('stats.size.atLeast', { size: view.volume }) : view.volume) : t('stats.size.unknown'),
    covered,
    success: s.success,
    estimated: s.size?.estimatedCount ? t('stats.size.estimated', { n: s.size.estimatedCount }) : '',
    missing: s.size?.missingCount ? t('stats.size.missing', { n: s.size.missingCount }) : '',
  });
  return view;
}

/** Resolve the current saved Link previews preference only when the user copies this operation. */
export async function sourceLink(op, env) {
  const reply = await env.chrome.runtime.sendMessage({action:'SOURCE_LINK_GET',op,kind:'post'});
  if (!reply?.success || typeof reply.url !== 'string' || !reply.url) throw Error('SOURCE_UNAVAILABLE');
  return reply.url;
}
export async function copySourceLink(op, env) { await copyText(await sourceLink(op,env),env.navigator); }
