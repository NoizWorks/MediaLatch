import '../../../lib/sites.js';
const { SITES } = globalThis.MediaLatchSites;
const BOORU = new Set(SITES.filter(entry => entry.booru).map(entry => entry.id));

/** Calendar days follow local midnight. Hourly keys are absolute, so a repeated DST hour keeps both values. */
export function activityBuckets(activity, period = '7d', now = Date.now(), site = 'all') {
  const hourly = period === '24h', count = hourly ? 24 : period === '30d' ? 30 : 7;
  const start = new Date(now);
  if (hourly) start.setTime(Math.floor(now / 3600000) * 3600000);
  else { start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - count + 1); }
  const first = hourly ? start.getTime() - 23 * 3600000 : start.getTime();
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(first);
    if (hourly) date.setTime(first + i * 3600000); else date.setDate(date.getDate() + i);
    const end = new Date(date);
    if (hourly) end.setTime(end.getTime() + 3600000); else end.setDate(end.getDate() + 1);
    const bucket = { start: date.getTime(), end: end.getTime(), count: 0, bytes: 0, known: 0, videoBytes: 0 };
    const day = date.getFullYear()*10000 + (date.getMonth()+1)*100 + date.getDate();
    const sites = hourly ? activity?.hourly?.[bucket.start] : activity?.daily?.[day];
    for (const [id, row] of Object.entries(sites || {})) {
      if (site !== 'all' && id !== site && !(site === 'booru' && BOORU.has(id))) continue;
      bucket.count += row.count;
      bucket.known += row.measuredCount;
      bucket.bytes += row.knownBytes;
      bucket.videoBytes += row.videoBytes;
    }
    return bucket;
  });
}
