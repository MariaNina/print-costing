import js from '@eslint/js';
import globals from 'globals';

// Import boundaries from ARCHITECTURE §3 (no-restricted-imports).
const boundary = (patterns) => ({ 'no-restricted-imports': ['error', { patterns }] });

export default [
  { ignores: ['dist/', 'release/', 'public/ocr/', 'node_modules/', 'test-results/', 'playwright-report/', 'coverage/'] },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser },
    },
  },
  {
    files: ['scripts/**', '*.config.js', 'tests/**', 'local/**'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  { files: ['local/**/*.cjs'], languageOptions: { sourceType: 'commonjs', globals: globals.node } },
  { files: ['src/sw/sw.js', 'src/sw/sw-kill.js'], languageOptions: { sourceType: 'script', globals: globals.serviceworker } },
  {
    files: ['src/engine/**'],
    rules: boundary([
      { group: ['**/storage/**', '**/ocr/**', '**/ui/**', '**/log/**', '**/export/**', '**/app/**', 'dexie', 'tesseract.js', 'jspdf'], message: 'engine/ is pure: only its own files and decimal.js.' },
    ]),
  },
  {
    files: ['src/ocr/**'],
    rules: boundary([
      { group: ['**/storage/**', '**/ui/**', '**/export/**', 'dexie', 'jspdf'], message: 'ocr/ may use tesseract.js, log and engine parseDuration only.' },
      { group: ['**/engine/*', '!**/engine/index.js'], message: 'Import the engine only through engine/index.js.' },
    ]),
  },
  {
    files: ['src/storage/**'],
    rules: boundary([
      { group: ['**/engine/**', '**/ui/**', '**/ocr/**', '**/export/**', 'tesseract.js', 'jspdf'], message: 'storage/ may use dexie and log only.' },
    ]),
  },
  // SEC-04 #4: imported data is never evaluated as code.
  { files: ['src/storage/**'], rules: { 'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error' } },
  {
    files: ['src/export/**'],
    rules: boundary([
      { group: ['**/storage/**', '**/ocr/**', '**/ui/**', 'dexie', 'tesseract.js'], message: 'export/ may use jspdf, engine result types and log.' },
      { group: ['**/engine/*', '!**/engine/index.js'], message: 'Import the engine only through engine/index.js.' },
    ]),
  },
  {
    files: ['src/ui/**', 'src/app/**'],
    rules: boundary([
      { group: ['**/engine/*', '!**/engine/index.js'], message: 'Use the engine public entry (engine/index.js).' },
      { group: ['**/storage/db.js', 'dexie'], message: 'UI goes through storage repos, never db.js or Dexie directly.' },
    ]),
  },
  {
    files: ['src/log/**'],
    rules: boundary([
      { group: ['**/engine/**', '**/ui/**', '**/ocr/**', '**/export/**', '**/app/**', 'dexie', 'tesseract.js', 'jspdf'], message: 'log/ may use the storage log table only.' },
    ]),
  },
];
