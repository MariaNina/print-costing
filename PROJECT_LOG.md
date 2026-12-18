# Project Log — print-costing

> Single source of truth for status, plan and history. Read this before resuming work.

## Current Status
_Last updated: 2026-12-19 00:10 (UTC+08)_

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
