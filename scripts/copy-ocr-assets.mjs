// Copies the tesseract.js worker, WASM core (LSTM builds only) and the English
// model into public/ocr so the site serves them itself (no CDN, REQ-042).
// Runs on postinstall and before build. public/ocr is generated: never edit it by hand.
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'public', 'ocr');

if (!existsSync(join(nm, 'tesseract.js'))) {
  console.log('copy-ocr-assets: node_modules not ready, skipped');
  process.exit(0);
}

const files = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js/LICENSE.md', 'LICENSE-tesseract.js.md'],
  ['tesseract.js-core/LICENSE', 'core/LICENSE-tesseract.js-core'],
  // OCR_SPEC §1: LSTM-only builds. tesseract.js picks relaxed-SIMD, SIMD or plain by browser support.
  ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'core/tesseract-core-relaxedsimd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'core/tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'core/tesseract-core-lstm.wasm.js'],
  // OCR_SPEC §1: @tesseract.js-data/eng 4.0.0_best_int (2.9 MB)
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang/eng.traineddata.gz'],
];

rmSync(out, { recursive: true, force: true });
for (const [from, to] of files) {
  const src = join(nm, from);
  if (!existsSync(src)) {
    console.error(`copy-ocr-assets: missing ${from}`);
    process.exit(1);
  }
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest);
}
console.log(`copy-ocr-assets: ${files.length} files -> public/ocr`);
