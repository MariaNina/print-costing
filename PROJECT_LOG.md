# Project Log — print-costing

> Single source of truth for status, plan and history. Read this before resuming work.

## Current Status
_Last updated: 2026-12-19 23:40 (UTC+08)_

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

### 2026-12-19 23:40 — FE-004: result actions + PR #7 review fixes (Patrick, FE-004)
- **Commit:** see branch `feature/FE-004-result-actions` · pushed: yes · PR: https://github.com/MariaNina/print-costing/pull/8 (open, not merged)
- **Changed:** `src/export/` (new): `text.js` Copy prices text, `csv.js` CSV (UTF-8 BOM, CRLF, RFC 4180, formula-safe text cells, money as plain numbers), `filename.js` (`sukat3d-<slug>-YYYY-MM-DD.<ext>`, PHT dates), `pdf.js` branded A4 PDF with jsPDF (lazy `import()` chunk, `doc.text()` + vector shapes only), `pdf-text.js`, `fonts/inter-pdf.js` (Inter subset with ₱, tabular digits; built by `scripts/make-pdf-font.py`; OFL in `fonts/OFL.txt`), `stubs/unused-jspdf-dep.js`; `src/app/quote-draft.js` (storage draft: inputs, extracted, resolved, results, summary); `src/ui/download.js` (download + clipboard with execCommand fallback); `src/ui/screens/result.js` action bar (Copy · PDF · CSV · Save; phones ⋯ More menu), default-prices alert, Save → "Saved" until the quote changes; `src/app/quote-session.js` saved marker; `src/ui/screens/new-quote.js` and `src/app/quote-model.js` review fixes; `vite.config.js` (stub html2canvas/dompurify/canvg, chunk warning 600 kB); `THIRD_PARTY_NOTICES.md` (Inter). Tests: `tests/unit/export/*`, `tests/unit/app/quote-draft.test.js`, `tests/unit/ui/new-quote-read.test.js`, `tests/unit/ui/download.test.js`, `tests/helpers/sample01.js`, `tests/e2e/result-actions.spec.js`, quantity cap in `quote-model.test.js`.
- **Why:** FE-004 / REQ-039 (Save quote, Copy prices, Export PDF, Export CSV) and Mikasa's PR #7 non-blocking items 1, 3, 4, 5, 6.
- **Deferred:** PR #7 item 2 (`quote-settings.js` should use `storageReady()` from PR #6) waits for #6. `summaryFromResult`/`resolvedFromResult` duplicate `src/app/reprice.js` from #6 — merge into one module once both are on main. Save → History screen assertion in e2e waits for #6 (e2e checks IndexedDB for now).
- **Notes:** lint 0 problems; Vitest 427 passed / 0 failed / 0 skipped; Playwright Chromium 44/44 locally against `vite preview --port 4195` with PW_CHROMIUM_PATH. PDF chunk ≈514 kB (182 kB gzip), not in the first load (e2e asserts it is requested only on Export PDF). CSV numbers are left unquoted on purpose (RFC 4180 allows it; quoted numbers import as text when LibreOffice's "quoted field as text" is on); all text cells are quoted.

### 2026-12-19 22:16 — FE-005/006: fixes for review on PR #6 (Patrick, FE-005, FE-006)
- **Commit:** (this commit) on `feature/FE-005-006-settings-history` · pushed: yes · PR: #6 (open, not merged)
- **Changed:** `src/ui/screens/settings.js`: a pending auto-save always runs (dropped the `root.isConnected` guard) and leaving Settings flushes every pending save at once (blocking item); leaving also removes the two `matchMedia` listeners; the commission/tax "under 100%" error re-checks the other side after a save, so it clears and saves without retyping; Reset has try/catch + error toast and drops pending saves first (import too); a rejected import reads the file once (`readBackupText` + `validateBackup`). `src/ui/screens/history.js`: search timer cleared on leave; Duplicate re-reads settings on Save and, if they changed since the preview, re-prices and shows the new numbers instead of saving results that disagree with the snapshot. `src/ui/components/dom.js`: `onLeave(view, fn)` / `leaveView(view)`; `src/ui/shell.js` calls `leaveView` on the old view before swapping routes. Tests: `tests/unit/ui/settings-history-view.test.js` (jsdom + fake-indexeddb, 9 tests, 8 fail without the fixes), e2e "edit right before leaving Settings is still saved". Dev dependency `jsdom` 31.3.0 (exact) for view tests.
- **Why:** Mikasa's review on PR #6 (1 blocking, D-007(4); non-blocking 1, 2, 4, 5, 6, 7).
- **Deferred:** review item 3 (`settings-model.js:38` commas read anywhere, `1,2` → 12) — changes number parsing for every field, needs its own tests. Duplicate still has a tiny window between the Save-click settings read and `saveQuote`'s own snapshot (another tab saving in between); a full fix is a storage change (`saveQuote` taking the expected snapshot / checking it inside its transaction). Conflicts with #7 (`shell.js`, `PROJECT_LOG.md`) and the two `h()` / storage-ready helpers are left for the merge; keep the `leaveView` call when resolving `renderRoute`.
- **Notes:** lint 0 problems; Vitest 22 files, 411 passed / 0 failed / 0 skipped. Playwright Chromium (all specs) 33 passed / 0 failed / 0 skipped against `vite preview` on 4173 with the container's Chromium 1243 via `PW_CHROMIUM_PATH`.

### 2026-12-19 22:30 — FE-005/006: Settings and History screens (Patrick, FE-005, FE-006)
- **Commit:** (this commit) on `feature/FE-005-006-settings-history` · pushed: yes · PR: see GitHub (open, not merged)
- **Changed:** new `src/ui/screens/settings.js` + `settings-model.js` (four groups, filament table/cards + inline row / bottom sheet editor, inline validation, auto-save, Reset, Import / Export settings / Export everything, fee method, rounding, failed-print allowance, delete guard); `src/ui/screens/history.js` + `history-model.js` (newest-first paged list, search, read-only quote view from the saved snapshot, Duplicate preview → save as new quote); `src/app/reprice.js` (saved inputs → engine → quote draft), `src/app/storage-ready.js` (opens storage once, on demand); `src/ui/components/dom.js` (createElement/textContent helpers, icons, download); `src/ui/shell.js` (routes settings / history / history/<id> to the screens, small diff); `src/ui/styles/main.css` (chevron, saved pulse). Tests: `tests/unit/ui/*` (settings/history view logic, 1,000-quote paging), `tests/unit/app/reprice.test.js` (Duplicate + AC-004 through storage), `tests/helpers/quotes.js`, `tests/e2e/settings-history.spec.js`.
- **Why:** FE-005 (REQ-016/018/021/023/024/026/027/034/040/047), FE-006 (REQ-041/044, AC-004), D-007 items 4–6, REQ-048 responsive.
- **Deferred:** theme preference stays in localStorage — storage has no meta write API and the theme must apply before IndexedDB opens (no flash); move later via a storage `setPreference`. Duplicate shows a priced preview on the History route and saves it as a new quote; handing it to the Result step waits for the quote flow PR.
- **Notes:** lint 0 problems; Vitest 21 files, 402 passed / 0 failed / 0 skipped. Playwright Chromium (all specs) 32 passed / 0 failed / 0 skipped, run against a manually started `vite preview` with the container's Chromium 1243 via `PW_CHROMIUM_PATH`; checked no horizontal scroll at 360/768/1024/1440/2560 for Settings, History, quote view.

### 2026-12-19 22:10 — FE-002/003: quote flow (Patrick, FE-002 + FE-003)
- **Commit:** see branch `feature/FE-002-003-quote-flow` · pushed: yes · PR: FE-002/003 (open, not merged)
- **Changed:** new `src/app/quote-model.js` (pure view logic: form from OCR extraction, Review/Details validation, REQ-009 checks via `ocr.checkConsistency`, slot memory, engine input, `priceQuote` through `settings-adapter`), `src/app/quote-session.js` (in-memory current quote), `src/app/quote-settings.js` (opens storage once; falls back to default settings with a warning when IndexedDB is blocked); screens `src/ui/screens/new-quote.js`, `review.js`, `details.js`, `result.js`, `quote-flow.js`; helpers `src/ui/dom.js`, `src/ui/format.js`, `src/ui/components/action-bar.js`, `fields.js`; `src/ui/shell.js` `renderRoute(doc, route, views)` + `viewKey`; `index.html` sticky action bar `#bar` in the dock; `src/main.js` wires the views and page-wide paste/drop. Tests: `tests/unit/app/quote-model.test.js`, `tests/unit/ui/format.test.js`, `tests/unit/ui/result-view.test.js`, `tests/e2e/quote-flow.spec.js`.
- **Why:** FE-002 (New quote + Review) and FE-003 (Details + Result) per UX-002 / DESIGN_SPEC §11, real engine, storage and OCR modules.
- **Notes:** lint 0 problems; Vitest 386 passed / 0 failed / 0 skipped; Playwright Chromium 39/39 locally (incl. sample-01 typed → ₱306.82 / ₱76.71 / ₱155.00·₱265.00·₱280.00·₱345.00, sample-01 OCR via Browse, REQ-013 quantity validation, 360–2560 px no horizontal scroll, 44 px targets on phones). Deferred to FE-004: Save quote, Copy prices, Export PDF/CSV (Result bar has Back only for now). Slot memory reads storage (written on save, O-7) plus picks made in this tab. Step-bar steps are not clickable yet (Back/Next only).

### 2026-12-19 21:20 — INT-002: app glue (Plankton, INT-002)
- **Commit:** `b0e385e` on `feature/INT-002-app-glue` · pushed: yes · PR: see GitHub (open, not merged)
- **Changed:** new `src/app/settings-adapter.js` (toEngineSettings, toStoragePricingPatch, toEngineInput, material id helpers); `src/ocr/timeParser.js` delegates to engine `parseDuration`; `src/engine/decimal.js` money() exact via toFixed; `src/ocr/extract.js` capCandidates (MAX_COMBOS 4096) for row and time solves; tests in `tests/unit/app/`, engine, OCR parser/timeParser.
- **Why:** review carry-overs from API-002, DB-002 and SCR-002 assigned to INT-002.
- **Notes:** lint 0 problems; Vitest 304 passed / 0 failed / 0 skipped. Storage seed defaults cost samples 01–03 exactly as EXPECTED.md (sample-01: ₱306.82 batch, ₱76.71/pc, ₱155/265/280/345). saveQuote already stores `draft.resolved` on main (tested) — nothing to change. Pending: log persistence waits for PR #4 (log module). `src/app/index.js` left untouched so PR #4 merges cleanly; the adapter is imported by path until then.

### 2026-12-19 13:20 — FE-001: review fixes for PR #4 (Patrick, FE-001)
- **Commit:** (this commit) on `feature/FE-001-app-shell` · pushed: yes · PR: https://github.com/MariaNina/print-costing/pull/4 (open, not merged)
- **Changed:** `src/app/router.js` (malformed `%` escape in `#/history/<id>` → unknown route → `#/new`, no URIError); `src/ui/theme.js` (`getLocalStorage()` safe getter, `onMediaChange()` with Safari < 14 `addListener` fallback); `src/main.js` (reads localStorage once via the safe getter; error toast throttled to 1 per 3 s, every error still logged); `src/ui/components/toasts.js` (`titleText` instead of HTML `title`, SEC-001 note on `Popup`, `throttleToast()`); `src/ui/shell.js` (`<progress>` `aria-hidden`); `index.html` (removed `aria-live` from log list). Tests: `tests/unit/router.test.js`, `tests/unit/theme.test.js`, new `tests/unit/toasts.test.js`, `tests/e2e/shell.spec.js` (+3 tests, +1 assertion).
- **Why:** Mikasa's review on PR #4: blocking 1 (blank app on `#/history/%E0`), blocking 2 (boot stops when site data is blocked), non-blocking 3, 5, 6, 7, 8.
- **Deferred:** item 4 (light flash for dark-theme users on first load): needs the DaisyUI dark palette duplicated under `prefers-color-scheme` in CSS; logged as a known item.
- **Notes:** lint 0 problems; Vitest 16 files, 340 passed / 0 failed / 0 skipped (17 new; 15 of them fail on the pre-fix code). Playwright `shell.spec.js` Chromium 23 passed / 0 failed / 0 skipped, run locally against a manually started preview server with the installed Chromium 1243 (the configured webServer and browser build aren't available in this container); CI runs the full suite.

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

### 2026-12-19 00:35 — SCR-002: OCR extraction module (Gary, SCR-002)
- **Commit:** this commit on `feature/SCR-002-ocr-extraction` · pushed: yes (PR to `main`, not merged)
- **Changed:** `src/ocr/`: intake (PNG/JPEG by magic bytes, 15 MB, 8000 px / 40 MP from the file header, picker/drop/paste helpers), pure-JS preprocessing (trim border, theme detect, Lanczos-3 2×/3×, invert, normalise, threshold, 4000 px cap) run in `preprocess.worker.js` (OffscreenCanvas), tesseract.js client with same-origin worker/core/model, 3-variant voting with early exit, layout parser + arithmetic decoding, REQ-009 checks (0.05 g; 1 min per plate, D-007), per-field confidence with blank-and-flag (AC-006), 20 s timeout and cancel. Tests: unit (parser, time parser, checks, intake, preprocess, options), real OCR in Node on the 3 samples + blurred/cropped/light/non-slicer variants, Playwright OCR in Chromium on the built page.
- **Why:** REQ-004–010, REQ-042, REQ-045; AC-001, AC-006; SEC-001 SEC-03/SEC-17.
- **Files:** `src/ocr/*`, `tests/unit/ocr/*`, `tests/e2e/ocr.spec.js`, `tests/e2e/harness/ocr-harness.js`, `tests/helpers/{png,ocr-node}.js`, `tests/fixtures/ocr/*` (3 sample PNGs, recorded OCR text, expected values).
- **Notes:** 32/32 expected values read on samples 01–03 (sample-03 Total time amber: one variant read `3h3m`, plate sum picks `3h30m`). Chromium: ~1.3–1.8 s per image warm, engine+model warm-up ~0.5 s. Lint 0; Vitest 118 passed / 0 failed / 0 skipped; Playwright 2 passed / 0 failed / 0 skipped. Time strings use the internal `src/ocr/timeParser.js` until the engine's `parseDuration` lands (unify in INT-002). OCR is not wired into a screen yet (FE).

### 2026-12-19 (UTC+08) — FE-001: app shell and Sukat3D theme (Patrick, FE-001)
- **Commit:** this commit on `feature/FE-001-app-shell` · pushed: yes (PR, not merged)
- **Changed:** Sukat3D header + logo; nav Quote / History / Settings (top nav ≥768 px, bottom tab bar on phones, header nav on short landscape phones); hash router (`#/new|review|details|result|history|history/<id>|settings`, unknown → `#/new`) with placeholder views; quote step bar (DaisyUI steps ≥640 px, "Step N of 4" + progress below); light/dark theme (system setting first, header toggle saved in localStorage `print-costing.theme`); in-memory logger (`log.info/warn/error`) + collapsible Activity panel; SweetAlert2 `toast()`/`Popup` per DESIGN_SPEC §6.8; uncaught errors logged + error toast; safe areas, 44 px touch targets on phones/coarse pointers, reduced motion, content cap 90rem (root 17/18 px at 1920/2560).
- **Why:** REQ-001/003/038/040/041/048 — base every screen plugs into.
- **Files:** index.html, src/main.js, src/app/{router,index}.js, src/ui/{shell,theme,index}.js, src/ui/components/{log-panel,toasts}.js, src/ui/styles/main.css, src/log/{logger,index}.js, tests/unit/{router,theme,logger}.test.js, tests/e2e/shell.spec.js, tests/e2e/smoke.spec.js (heading text).
- **Notes:** lint 0 problems; Vitest 43 passed / 0 failed / 0 skipped; Playwright Chromium 21 passed / 0 failed / 0 skipped (PW_CHROMIUM_PATH). Open: theme kept in localStorage per brief (DESIGN_SPEC §5 says IndexedDB settings — move when storage lands); logger is in-memory only (IndexedDB store, download/clear/filter are the log owner's); Edge + 125/150% zoom not tested here (Linux container).

### 2026-12-19 00:10 — OPS-002: project scaffold (Eren, OPS-002)
- **Commit:** `9698d15` (main) · pushed: no (no remote yet)
- **Changed:** full scaffold per ARCHITECTURE §3: Vite + Tailwind/DaisyUI Sukat3D theme, deps, placeholder modules, ESLint boundaries, Vitest + Playwright smoke tests, CSP meta, SW stub, .gitignore/.gitattributes, ci.yml + release.yml (from DEVOPS_PLAN), run.bat + serve.cjs, make-local-zip.
- **Why:** base for all module owners before feature work (Phase 4).
- **Files:** whole tree (see `git show --stat 9698d15`)
- **Notes:** Verified in a Linux container with Node 24.22.3 / npm 11.19.1: lint 0 problems; Vitest 2 passed / 0 failed / 0 skipped; Playwright 1 passed / 0 failed / 0 skipped (Chromium via PW_CHROMIUM_PATH); package OK, sha256 verified; serve.cjs fallback tested (200 / 404 outside base / 302 on `/`). `run.bat` itself not yet run on Windows. Deploy job untested until GitHub is connected. LICENSE left out for the owner to choose.
