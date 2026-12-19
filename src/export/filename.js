// Export file names and dates (DESIGN_SPEC §11.5, SEC-001 SEC-06 #6). Dates are Philippine time.
const TZ = 'Asia/Manila';

/** YYYY-MM-DD in Philippine time. */
export function dateStamp(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** "19 Dec 2026, 9:10 PM" in Philippine time (as History shows dates). */
export function dateTimeText(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
  }).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} ${String(p.dayPeriod).toUpperCase()}`;
}

/**
 * `sukat3d-<item-slug>-YYYY-MM-DD.<ext>`: slug lowercase a–z, 0–9 and "-", at most 40 characters;
 * no usable name → `sukat3d-quote-…`. The fixed prefix means a Windows reserved name (CON, NUL…)
 * can never be the whole file name.
 */
export function exportFileName(itemName, ext, date) {
  const slug = String(itemName ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return `sukat3d-${slug || 'quote'}-${dateStamp(date)}.${ext}`;
}
