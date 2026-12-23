// Settings screen view logic (FE-005): field definitions, inline validation messages, filament
// draft checks, formatting. Pure functions (no DOM, no storage) so they are unit-tested.
// Messages follow UX-003: say what is wrong and what to do (REQ-027).

const peso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₱1,234.50, −₱36.71 (true minus, DEF-006); '—' for null/blank/not a number. */
export function formatPeso(v) {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? peso.format(n).replace(/^-/, '\u2212') : '—';
}

/** Number → input text: money keeps 2 dp ("13.00"), others as typed ("3.4"). */
export function toInputText(v, { money = false, dp } = {}) {
  if (v === null || v === undefined) return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  if (money) return n.toFixed(2);
  // At least `dp` decimals ("2.0", "13.5"), never fewer than the stored value has.
  if (dp !== undefined && Number(n.toFixed(dp)) === n) return n.toFixed(dp);
  return String(n);
}

/** "A", "A and B", "A, B and C". */
export function listJoin(names) {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * Reads a typed number. Commas are allowed as thousands separators ("50,919").
 * @returns {{ value: number|null, code: null|'blank'|'nan'|'neg'|'zero'|'ge100' }}
 */
export function parseField(text, { gt0 = false, lt100 = false, optional = false } = {}) {
  const s = String(text ?? '').trim();
  if (s === '') return { value: null, code: optional ? null : 'blank' };
  const clean = s.replace(/,/g, '');
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(clean)) return { value: null, code: 'nan' };
  const n = Number(clean);
  if (!Number.isFinite(n)) return { value: null, code: 'nan' };
  if (n < 0) return { value: n, code: 'neg' };
  if (gt0 && n === 0) return { value: n, code: 'zero' };
  if (lt100 && n >= 100) return { value: n, code: 'ge100' };
  return { value: n, code: null };
}

const MESSAGES = {
  blank: (l) => `${l} is required. Enter a number.`,
  nan: (l) => `${l}: enter a number, like 12.50.`,
  neg: (l) => `${l} can't be negative. Enter 0 or more.`,
  zero: (l) => `${l} must be more than 0.`,
  ge100: (l) => `${l} must be less than 100%.`,
};

/** User-facing message for a parseField code. */
export function fieldMessage(code, label) {
  return code ? MESSAGES[code](label) : null;
}

/** Packaging, markup and fee ranges (storage pricingSettings keys). */
export const RANGES = Object.freeze([
  { key: 'packagingDirect', group: 'packaging', label: 'Direct / local order', pre: '₱', money: true, opts: {} },
  { key: 'packagingCourier', group: 'packaging', label: 'Courier / e-commerce order', pre: '₱', money: true, opts: {} },
  { key: 'markupWholesale', group: 'markups', label: 'Wholesale markup', suf: '×', dp: 1, opts: { gt0: true } },
  { key: 'markupRetail', group: 'markups', label: 'Retail markup', suf: '×', dp: 1, opts: { gt0: true } },
  { key: 'commissionPct', group: 'markups', label: 'Platform commission', suf: '%', dp: 1, opts: { lt100: true } },
  { key: 'taxOpsPct', group: 'markups', label: 'Tax and operations buffer', suf: '%', dp: 1, opts: { lt100: true } },
]);

const PART_LABEL = { min: 'Min', max: 'Max', def: 'Default' };

/**
 * Checks one min / max / default row.
 * @param {{min:string,max:string,def:string}} texts
 * @returns {{ ok: boolean, msgs: string[], bad: {min?:true,max?:true,def?:true}, value?: {min:number,max:number,def:number} }}
 */
export function checkRange(texts, opts = {}, label = '') {
  const msgs = [];
  const bad = {};
  const v = {};
  for (const p of ['min', 'max', 'def']) {
    const r = parseField(texts?.[p], opts);
    if (r.code) {
      bad[p] = true;
      msgs.push(fieldMessage(r.code, `${label ? `${label} ` : ''}${PART_LABEL[p].toLowerCase()}`.replace(/^./, (c) => c.toUpperCase())));
    } else v[p] = r.value;
  }
  if (!bad.min && !bad.max && v.min > v.max) {
    bad.min = true;
    bad.max = true;
    msgs.push(`Min (${String(texts.min).trim()}) can't be more than max (${String(texts.max).trim()}). Lower the min or raise the max.`);
  } else if (!bad.min && !bad.max && !bad.def && (v.def < v.min || v.def > v.max)) {
    bad.def = true;
    msgs.push(`Default (${String(texts.def).trim()}) must be between min and max.`);
  }
  return msgs.length ? { ok: false, msgs, bad } : { ok: true, msgs, bad, value: v };
}

/** Commission max + tax buffer max must stay under 100 % (storage rule, said in plain words). */
export function feesTooHigh(commission, tax) {
  if (!commission || !tax) return null;
  return commission.max + tax.max >= 100 ? 'Commission max plus tax buffer max must be less than 100%. Lower one of them.' : null;
}

/** Machine-and-electricity single fields (watts fields are added per power profile). */
export const MACHINE_FIELDS = Object.freeze([
  { key: 'tariffPerKwh', label: 'Electricity tariff', pre: '₱', suf: '/kWh', money: true, opts: {} },
  { key: 'printerPrice', label: 'Printer price', pre: '₱', money: true, opts: {} },
  { key: 'serviceLifeHours', label: 'Service life', suf: 'hours', opts: { gt0: true } },
]);

/** Auto depreciation per hour: price ÷ life rounded UP to the peso (Q-005); null if not computable. */
export function autoDepreciation(price, life) {
  if (!Number.isFinite(price) || !Number.isFinite(life) || life <= 0 || price < 0) return null;
  return { raw: price / life, up: Math.ceil(price / life) };
}

/** Number of fields with an error, from a Map/Set of field keys → message(s). */
export function countErrors(errors) {
  let n = 0;
  for (const v of errors.values()) if (v && (!Array.isArray(v) || v.length)) n += 1;
  return n;
}

/** Status chip text: "Saved" or "N fields to fix · not saved". */
export function saveStatusText(errorCount) {
  if (!errorCount) return 'Saved';
  return `${errorCount} ${errorCount === 1 ? 'field' : 'fields'} to fix · not saved`;
}

/** A filament as editable text. */
export function materialToDraft(m) {
  return {
    id: m?.id ?? null,
    name: m?.name ?? '',
    spool: m ? toInputText(m.spoolPricePerKg, { money: true }) : '',
    refill: m ? toInputText(m.refillPricePerKg, { money: true }) : '',
    useRefill: Boolean(m?.useRefill),
    powerProfile: m?.powerProfile ?? '',
    floorMaterialId: m?.floorMaterialId ?? null,
    premium: m ? toInputText(m.premiumPct) : '0',
  };
}

/**
 * Validates the filament editor. Returns { ok, errors: { name?, spool?, refill?, premium? }, patch? }.
 * `materials` = current list (names must be unique, case-insensitive).
 */
export function validateMaterialDraft(draft, materials) {
  const errors = {};
  const name = String(draft.name ?? '').trim();
  if (!name) errors.name = 'Enter a filament name.';
  else if (name.length > 60) errors.name = 'Filament name must be 60 characters or fewer.';
  else if (materials.some((m) => m.id !== draft.id && m.name.trim().toLowerCase() === name.toLowerCase())) {
    errors.name = `A filament called “${name}” already exists.`;
  }
  const spool = parseField(draft.spool);
  if (spool.code) errors.spool = fieldMessage(spool.code, 'Spool price');
  const refill = parseField(draft.refill, { optional: true });
  if (refill.code) errors.refill = fieldMessage(refill.code, 'Refill price');
  const prem = parseField(draft.premium);
  if (prem.code) errors.premium = fieldMessage(prem.code, 'Premium');
  if (!draft.powerProfile) errors.powerProfile = 'Choose a power profile.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    errors,
    patch: {
      name,
      spoolPricePerKg: spool.value,
      refillPricePerKg: refill.value,
      useRefill: refill.value === null ? false : Boolean(draft.useRefill),
      powerProfile: draft.powerProfile,
      floorMaterialId: draft.floorMaterialId ?? null,
      premiumPct: prem.value,
    },
  };
}

/** Filaments that use `id` as their price floor (D-007 item 6). */
export function floorUsers(id, materials) {
  return materials.filter((m) => m.floorMaterialId === id);
}

/** Text for the "Can't delete" dialog, or null when the filament can be deleted. */
export function deleteBlockedText(material, materials) {
  const users = floorUsers(material.id, materials);
  if (!users.length) return null;
  const many = users.length > 1;
  const names = listJoin(users.map((u) => u.name));
  return {
    title: `Can't delete ${material.name}`,
    text: `${names} ${many ? 'use' : 'uses'} ${material.name} as ${many ? 'their' : 'its'} price floor, so ${many ? 'their' : 'its'} selling prices depend on it. To delete ${material.name}, first edit ${many ? 'those filaments' : users[0].name} and set Price floor to another filament or None.`,
    firstUser: users[0],
  };
}

const FIELD_NAMES = {
  name: 'name', spoolPricePerKg: 'spool price', refillPricePerKg: 'refill price', premiumPct: 'premium',
  floorMaterialId: 'price floor', powerProfile: 'power profile', tariffPerKwh: 'electricity tariff',
  printerPrice: 'printer price', serviceLifeHours: 'service life', depreciationOverridePerHour: 'depreciation override',
  failedPrintAllowancePct: 'failed-print allowance', roundingStep: 'price rounding', feeMethod: 'fee method',
};

/**
 * Storage validation errors ({path, message}) → readable lines, e.g.
 * "materials[2].spoolPricePerKg: must not be negative" → "Filament 3, spool price: must not be negative".
 */
export function storageErrorLines(errors, { materials = [] } = {}) {
  return (errors ?? []).map((e) => {
    const path = String(e.path ?? '');
    let where = path;
    const m = /^materials\[(\d+)\](?:\.(\w+))?/.exec(path);
    if (m) {
      const i = Number(m[1]);
      const name = materials[i]?.name;
      where = `Filament ${i + 1}${name ? ` “${name}”` : ''}${m[2] ? `, ${FIELD_NAMES[m[2]] ?? m[2]}` : ''}`;
    } else if (/^printerProfiles/.test(path)) {
      const f = /\.(\w+)(?:\[\d+\]\.\w+)?$/.exec(path)?.[1];
      where = `Machine${f ? `, ${FIELD_NAMES[f] ?? f}` : ''}`;
    } else if (/^pricingSettings/.test(path)) {
      const key = path.split('.')[1];
      const range = RANGES.find((r) => r.key === key);
      where = range ? range.label : FIELD_NAMES[key] ?? key ?? 'Pricing';
    } else if (/^quotes\[(\d+)\]/.test(path)) {
      where = `Saved quote ${Number(/^quotes\[(\d+)\]/.exec(path)[1]) + 1}`;
    }
    return where ? `${where}: ${e.message}` : e.message;
  });
}

/** "Last export: never." / "Last export: 18 Dec 2026, 2:05 PM." */
export function lastExportText(ms) {
  if (!ms) return 'Last export: never.';
  return `Last export: ${formatDateTime(ms)}.`;
}

/** "18 Dec 2026, 2:05 PM" in Philippine time (the app's users are in the Philippines). */
export function formatDateTime(ms) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
  }).formatToParts(new Date(ms)).forEach((p) => { parts[p.type] = p.value; });
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} ${String(parts.dayPeriod).toUpperCase()}`;
}

/** "1 quote" / "2 quotes" with a thousands separator (DEF-104). */
export function plural(n, one, many = `${one}s`) {
  return `${Number(n).toLocaleString('en-PH')} ${Number(n) === 1 ? one : many}`;
}

/**
 * Restore confirm text from previewImport counts (DEF-104): correct plurals, and a uid repeated
 * inside the file is reported on its own instead of as "already here".
 */
export function restoreConfirmText(fileName, p) {
  const repeated = p.quotesRepeated ?? 0;
  const inFile = p.quotesNew + p.quotesSkipped + repeated;
  const parts = [
    `“${fileName}” is an Export everything file: settings (${plural(p.materials, 'filament')}) and ${plural(inFile, 'saved quote')}.`,
    'Your settings are replaced.',
    `${plural(p.quotesNew, 'quote')} ${p.quotesNew === 1 ? 'is' : 'are'} added to History`
      + (p.quotesSkipped ? `; ${plural(p.quotesSkipped, 'quote')} already here ${p.quotesSkipped === 1 ? 'is' : 'are'} kept` : '')
      + (repeated ? `; ${plural(repeated, 'quote is', 'quotes are')} listed twice in the file and added once` : '')
      + '.',
    'The same quote is never added twice.',
  ];
  return parts.join(' ');
}

/** Toast text after a restore: "Settings replaced; 1 quote added to History." */
export function restoreDoneText(res) {
  return `Settings replaced; ${plural(res.quotesAdded, 'quote')} added to History.`;
}
