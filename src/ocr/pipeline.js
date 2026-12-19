// Runs OCR over the preprocessing variants and votes (OCR_SPEC §1, §3). Environment-free:
// the browser client and the Node accuracy tests both call this with their own recognize().
import { extractFromTexts } from './extract.js';

const now = () => (globalThis.performance ? performance.now() : Date.now());

/** True when nothing in the form needs attention, so more variants cannot improve the result. */
export function isConfident(extraction) {
  if (extraction.status !== 'ok') return false;
  const formKeys = [
    ...extraction.slots.map((s) => `slot${s.slot}.Total`), 'total.Total',
    ...extraction.plates.map((p) => `plate${p.plate}.time`), 'time.total',
  ];
  return formKeys.every((k) => extraction.fields[k]?.confidence === 'high')
    && extraction.checks.filter((c) => c.id === 'grams-sum' || c.id === 'time-sum').every((c) => c.pass === true);
}

/**
 * @param {Array<{name:string, input:any}>} variants preprocessed images, in OCR_SPEC order
 * @param {(input:any, name:string) => Promise<{text:string, confidence?:number}>} recognize
 * @param {{ earlyExit?: boolean, minVariants?: number, signal?: AbortSignal, onVariant?: (i:number, n:number, name:string) => void }} [opts]
 *   earlyExit: stop after `minVariants` (default 2) when isConfident() — OCR_SPEC §11 mitigation for slow browsers.
 */
export async function runVariants(variants, recognize, { earlyExit = true, minVariants = 2, signal, onVariant } = {}) {
  const texts = [], perVariant = [];
  let extraction = null, parseMs = 0;
  for (let i = 0; i < variants.length; i++) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted');
    onVariant?.(i, variants.length, variants[i].name);
    const t0 = now();
    const r = await recognize(variants[i].input, variants[i].name);
    perVariant.push({ name: variants[i].name, ms: Math.round(now() - t0), confidence: r.confidence ?? null });
    texts.push(r.text ?? '');
    if (earlyExit && texts.length >= minVariants && texts.length < variants.length) {
      const t1 = now();
      extraction = extractFromTexts(texts);
      parseMs += now() - t1;
      if (isConfident(extraction)) break;
      extraction = null;
    }
  }
  if (!extraction) {
    const t1 = now();
    extraction = extractFromTexts(texts);
    parseMs += now() - t1;
  }
  return { extraction, texts, perVariant, parseMs: Math.round(parseMs) };
}
