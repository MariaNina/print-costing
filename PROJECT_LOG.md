# Project Log — print-costing

> Single source of truth for status, plan and history. Read this before resuming work.

## Current Status
_Last updated: 2026-12-19 16:40 (UTC+08)_

- **Phase:** Phase 4 Build — scaffold in place (OPS-002 part 1)
- **State:** Scaffold builds and passes lint, Vitest (2/2), Playwright Chromium (1/1) and `npm run package`. Modules are empty placeholders for their owners. CI/Release workflows written but never run (no GitHub repo yet).
- **Last commit:** `9698d15` on `main` — not pushed (no remote)
- **Next up:** owners fill `src/engine`, `src/storage`, `src/ocr`, `src/ui`, `src/export`, `src/log` on `feat/<TASK-ID>-…` branches; Eren tests `run.bat` on the Windows PC.
- **Blockers:** GitHub not connected (repo, first push, Pages settings, deploy test all wait for the owner's go). LICENSE not chosen yet.

## Plan
- [x] 1. OPS-002 scaffold: layout, tooling, tests, workflows, run.bat, packaging
- [ ] 2. Test `run.bat` + `serve.cjs` on the Windows PC (no admin): start, port busy, close stops it ← current
- [ ] 3. Owner creates GitHub repo + approves first push; re-check action pins; Pages/environment/ruleset settings
- [ ] 4. First PR → CI green; first `v*` tag → Pages deploy + Release zip (OPS-002 part 2 / OPS-003)

## Key Project Facts
- **Stack:** Node 24 LTS (`.node-version`), Vite 8, Tailwind 3.4 + DaisyUI 4.12 (themes `sukat`, `sukat-dark`), SweetAlert2 11 (ESM build + bundled CSS), Dexie 4, decimal.js 10, jsPDF 4, tesseract.js 7.0.0 + @tesseract.js-data/eng 1.0.0 (`4.0.0_best_int`), ESLint 10 flat config, Vitest 5, Playwright 1.66. All versions exact (`-E`), `package-lock.json` committed.
- **Run / build / test (PowerShell: use `npm.cmd`):** `npm ci` · `npm run dev` · `npm run lint` · `npm test` · `npm run build` · `npx playwright install chromium` then `npm run test:e2e -- --project=chromium` (or `--project=msedge` on Windows) · `npm run package` → `release/print-costing-vX.Y.Z-local.zip` + `.sha256`.
- **OCR files:** `scripts/copy-ocr-assets.mjs` copies worker, the 3 LSTM `.wasm.js` cores (relaxed-SIMD, SIMD, plain) and `eng.traineddata.gz` into `public/ocr/` on postinstall and prebuild. `public/ocr/` is git-ignored; never edit by hand.
- **CSP:** meta tag injected only in production build (`vite.config.js` plugin). Playwright smoke test asserts it plus no console errors and no requests to other origins.
- **Service worker:** `public/sw.js` is a stub (no fetch handler); registered only in production at the base path. Real precache/update prompt comes later.
- **Import boundaries:** enforced in `eslint.config.js` with `no-restricted-imports` per module.
- **npm 11 install scripts:** `allowScripts` in package.json denies `core-js` and `tesseract.js` postinstall (donation banners only). Our own postinstall still runs.
- **Gotchas:** if Playwright's browser download is blocked, set `PW_CHROMIUM_PATH` to an installed Chromium executable. `local/run.bat` must stay CRLF (`.gitattributes`).
- **Public repo hygiene:** no team names, task folders or company names in code; exports/logs patterns ignored (SEC-09).

## Change Log
<!-- Newest first. One entry per change set / commit / push. -->

### 2026-12-19 16:40 — API-002: costing engine (Squidward, API-002)
- **Commit:** `b5280c6` on `feature/API-002-costing-engine` · pushed: yes · PR: https://github.com/MariaNina/print-costing/pull/1 (open, not merged)
- **Changed:** `src/engine/` costing.js, validate.js, duration.js, settings.js, decimal.js, index.js (343 lines); `tests/unit/engine.test.js`.
- **Why:** pure costing engine per API_CONTRACT v1.1.0 (D-007, D-008: slot useRefill, net profit for direct/e-commerce, 0 g slots ignored for power, plate-time tolerance 1 min/plate).
- **Notes:** lint 0 problems; Vitest 88 passed / 0 failed / 0 skipped; Playwright Chromium 1 passed / 0 failed / 0 skipped. ENGINE_VERSION 1.1.0. Serena not reachable from the cloud clone.

### 2026-12-19 00:35 — DB-002: browser storage layer (Sandy, DB-002)
- **Commit:** `cbfcff6` on `feature/DB-002-storage-layer` · pushed: yes · PR to `main` (not merged)
- **Changed:** `src/storage/` — `constants.js`, `defaults.js` (seed), `db.js` (Dexie v1 stores), `migrate.js` (shared pure steps), `validate.js` (settings rules + cross-checks), `quote-shape.js` (quote shape/limits), `backup.js` (safe read, validate, export format), `storage.js` (API), `index.js` (public entry, `getStorage()`); tests in `tests/unit/storage/` + v1 full-backup fixture; ESLint `no-eval`/`no-implied-eval`/`no-new-func` on `src/storage`.
- **Why:** persisted settings and quotes for all screens; saved quotes keep their snapshot (AC-004); import hardened per SEC-001 SEC-04; D-007 (4) auto-save, (5) export everything / merge quotes by uid, (6) floor-delete guard.
- **Notes:** Lint 0 problems; Vitest 80 passed / 0 failed / 0 skipped (78 storage + 2 smoke), Node 22 container. Storage keeps the DATA_DICTIONARY shape (numeric ids, `tariffPerKwh`, ranges `{min,max,def}`, `roundingStep` 0 = none); the engine contract (API_CONTRACT §3) uses string ids, `tariffPerKWh`, `default`, `priceRounding` null — a storage→engine settings adapter is still needed (owner to decide: UI/app layer). Quote `createdAt` is exported as epoch ms (only `exportedAt` is ISO with offset).

### 2026-12-19 00:10 — OPS-002: project scaffold (Eren, OPS-002)
- **Commit:** `9698d15` (main) · pushed: no (no remote yet)
- **Changed:** full scaffold per ARCHITECTURE §3: Vite + Tailwind/DaisyUI Sukat3D theme, deps, placeholder modules, ESLint boundaries, Vitest + Playwright smoke tests, CSP meta, SW stub, .gitignore/.gitattributes, ci.yml + release.yml (from DEVOPS_PLAN), run.bat + serve.cjs, make-local-zip.
- **Why:** base for all module owners before feature work (Phase 4).
- **Files:** whole tree (see `git show --stat 9698d15`)
- **Notes:** Verified in a Linux container with Node 24.22.3 / npm 11.19.1: lint 0 problems; Vitest 2 passed / 0 failed / 0 skipped; Playwright 1 passed / 0 failed / 0 skipped (Chromium via PW_CHROMIUM_PATH); package OK, sha256 verified; serve.cjs fallback tested (200 / 404 outside base / 302 on `/`). `run.bat` itself not yet run on Windows. Deploy job untested until GitHub is connected. LICENSE left out for the owner to choose.
