// Browser OCR client (ARCHITECTURE §4–6, OCR_SPEC §1). readScreenshot() never throws for a bad
// image: it returns an Extraction whose fields are blank so the form can open (REQ-010).
import { createWorker } from 'tesseract.js';
import { validateImageFile } from './intake.js';
import { runVariants } from './pipeline.js';
import { blankExtraction } from './extract.js';
import { VARIANTS } from './preprocess.js';

export const OCR_TIMEOUT_MS = 20_000; // ARCH §6

export const MESSAGES = Object.freeze({
  timeout: 'Could not read the screenshot in time. Type the values, or try a sharper screenshot.',
  cancelled: 'Reading cancelled.',
  error: "Couldn't read this screenshot. Type the values.",
});

/**
 * tesseract.js options: every file comes from the site itself (REQ-042, SEC-01, SEC-17).
 * @param {string} baseUrl the app base path, e.g. import.meta.env.BASE_URL ('/print-costing/')
 */
export function tesseractOptions(baseUrl) {
  const base = String(baseUrl || '/').replace(/\/?$/, '/');
  return {
    workerPath: `${base}ocr/worker.min.js`,
    corePath: `${base}ocr/core`,
    langPath: `${base}ocr/lang`,
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none', // the service worker caches the model; no second copy in IndexedDB
  };
}

export const TESSERACT_PARAMS = Object.freeze({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });

const idle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 0));

/**
 * @param {{ baseUrl?: string, timeoutMs?: number, log?: (level:string, message:string, data?:object) => void,
 *           variantNames?: string[], earlyExit?: boolean }} [opts]
 */
export function createOcrClient({
  baseUrl = import.meta.env?.BASE_URL ?? '/',
  timeoutMs = OCR_TIMEOUT_MS,
  log = () => {},
  variantNames = VARIANTS.map((v) => v.name),
  earlyExit = true,
} = {}) {
  let tess = null;   // Promise<tesseract worker>
  let prep = null;   // preprocess Worker
  let seq = 0;
  const retired = new WeakSet(); // tesseract workers that reset() has terminated or will terminate

  const getTesseract = () => {
    if (!tess) {
      const t0 = performance.now();
      tess = (async () => {
        const w = await createWorker('eng', 1, tesseractOptions(baseUrl));
        await w.setParameters(TESSERACT_PARAMS);
        log('INFO', 'OCR engine ready', { ms: Math.round(performance.now() - t0) });
        return w;
      })();
      tess.catch(() => { tess = null; });
    }
    return tess;
  };

  const getPrep = () => {
    if (!prep) prep = new Worker(new URL('./preprocess.worker.js', import.meta.url), { type: 'module' });
    return prep;
  };

  const preprocess = (blob) => new Promise((resolve, reject) => {
    const id = ++seq;
    const w = getPrep();
    const onMsg = (e) => {
      if (e.data.id !== id) return;
      w.removeEventListener('message', onMsg);
      w.removeEventListener('error', onErr);
      if (e.data.ok) resolve(e.data); else reject(new Error(e.data.error));
    };
    const onErr = (e) => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); reject(new Error(e.message || 'preprocess failed')); };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    w.postMessage({ id, blob, variantNames });
  });

  /** Stop everything in flight; the next read (or warmUp) starts fresh workers. */
  const reset = async () => {
    const t = tess; tess = null;
    prep?.terminate(); prep = null;
    if (t) {
      try {
        const w = await t;
        retired.add(w);
        await w.terminate();
      } catch { /* already gone */ }
    }
  };

  /** Load the engine and model in idle time so the first screenshot does not pay for it (ARCH §6). */
  const warmUp = () => new Promise((resolve) => idle(() => { getTesseract().then(() => resolve(true), () => resolve(false)); getPrep(); }));

  /**
   * @param {Blob|File} file
   * @param {{ onProgress?: (p:{step:number, steps:number, label:string, progress:number}) => void, signal?: AbortSignal }} [opts]
   * @returns {Promise<object>} Extraction (see extract.js)
   */
  async function readScreenshot(file, { onProgress = () => {}, signal } = {}) {
    const t0 = performance.now();
    const check = await validateImageFile(file);
    if (!check.ok) {
      log('WARN', 'Screenshot refused', { code: check.code, size: file?.size ?? null });
      return blankExtraction('rejected', check.message, { error: check.code });
    }
    log('INFO', 'Screenshot received', { type: check.type, size: check.size, width: check.width, height: check.height });
    const image = { type: check.type, width: check.width, height: check.height, size: check.size };

    let timer = null, onAbort = null;
    const stop = new Promise((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
      onAbort = () => resolve('cancelled');
      if (signal?.aborted) resolve('cancelled');
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    const inner = new AbortController();

    const work = (async () => {
      onProgress({ step: 1, steps: 3, label: 'Preparing image', progress: 0 });
      const pre = await preprocess(file);
      const worker = await getTesseract();
      const variants = pre.variants.map((v) => ({ name: v.name, input: v.blob }));
      const { extraction, perVariant, parseMs } = await runVariants(variants, async (input) => {
        // DEF-M001: tesseract.js reads a Blob with a FileReader (a separate task) before it posts the
        // job, and its post is an async function, so a reset() in that gap made an unhandled
        // "Cannot read properties of null (reading 'postMessage')". Read the bytes here, check for
        // a cancel, then hand over a Uint8Array, which tesseract posts without leaving this task.
        const bytes = input instanceof Blob ? new Uint8Array(await input.arrayBuffer()) : input;
        if (inner.signal.aborted || retired.has(worker)) throw new Error('aborted');
        const { data } = await worker.recognize(bytes);
        return { text: data.text, confidence: data.confidence };
      }, {
        earlyExit,
        signal: inner.signal,
        onVariant: (i, n) => onProgress({ step: 2, steps: 3, label: 'Reading text', progress: i / n }),
      });
      onProgress({ step: 3, steps: 3, label: 'Checking numbers', progress: 1 });
      return { extraction, perVariant, parseMs, pre };
    })();

    try {
      const outcome = await Promise.race([work, stop]);
      if (outcome === 'timeout' || outcome === 'cancelled') {
        inner.abort();
        work.catch(() => {});
        await reset();
        idle(() => getTesseract().catch(() => {}));
        log(outcome === 'timeout' ? 'WARN' : 'INFO', outcome === 'timeout' ? 'OCR timed out' : 'OCR cancelled', { ms: Math.round(performance.now() - t0) });
        return blankExtraction(outcome, MESSAGES[outcome], { image });
      }
      const { extraction, perVariant, parseMs, pre } = outcome;
      extraction.image = { ...image, darkTheme: pre.dark, panel: pre.box };
      extraction.timings = {
        totalMs: Math.round(performance.now() - t0), preprocessMs: pre.ms, parseMs,
        ocrMs: perVariant.reduce((a, v) => a + v.ms, 0), variants: perVariant,
      };
      log('INFO', 'OCR finished', {
        ms: extraction.timings.totalMs, status: extraction.status, missing: extraction.missing,
        checks: extraction.checks.filter((c) => c.id === 'grams-sum' || c.id === 'time-sum').map((c) => `${c.id}:${c.pass}`),
      });
      return extraction;
    } catch (err) {
      await reset();
      log('ERROR', 'OCR failed', { error: String(err?.message || err) });
      return blankExtraction('error', MESSAGES.error, { image });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return { readScreenshot, warmUp, terminate: reset };
}
