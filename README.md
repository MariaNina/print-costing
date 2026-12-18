# print-costing

A quote calculator for 3D-print jobs that runs entirely in the browser. Drop a slicer
summary screenshot, check the values read by on-device OCR, and get prices. No server,
no account, and nothing leaves the browser: screenshots are never uploaded.

> Status: project scaffold (v0.1.0). Screens, costing engine, storage and OCR are being built.

## Use it
- **Hosted:** `https://<user>.github.io/print-costing/` (after the first release).
- **Local copy (Windows):** download `print-costing-vX.Y.Z-local.zip` from Releases, unzip,
  double-click `run.bat`, keep the window open. No admin rights and no Node.js needed.

## Develop
Requires Node.js LTS (version in `.node-version`). On Windows PowerShell use `npm.cmd`.

```bash
npm ci                 # install exact versions (also copies OCR files into public/ocr)
npm run dev            # dev server
npm run lint           # ESLint incl. module import boundaries
npm test               # Vitest unit tests
npm run build          # production build into dist/ (base /print-costing/, CSP meta)
npx playwright install chromium
npm run test:e2e -- --project=chromium   # end-to-end against the built site
npm run package        # build + release/print-costing-vX.Y.Z-local.zip (+ .sha256)
```

## Layout
`src/engine` costing formulas (pure) · `src/ocr` screenshot reading · `src/storage` IndexedDB (Dexie) ·
`src/ui` screens and components · `src/export` PDF/CSV/clipboard · `src/log` activity log ·
`local/` run.bat + Node fallback server for the local zip · `scripts/` build helpers.

## Stack
Vite, plain JavaScript (ES modules), Tailwind CSS 3 + DaisyUI 4, SweetAlert2, Dexie, decimal.js,
jsPDF, tesseract.js (model and WASM served by the site), Vitest, Playwright.

Third-party licences: see `THIRD_PARTY_NOTICES.md`.
