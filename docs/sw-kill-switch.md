# Service worker kill switch (rollback runbook)

Sukat3D caches the whole app in the browser through a service worker (`src/sw/sw.js`), so it
works offline. The other side of this: a bad or compromised build stays on users' devices until
they accept an update. This runbook removes a cached build from every device **without users doing
anything**: the next time they open the app online, the worker and its caches are removed and
the page reloads once from the network.

The service worker and the page each check the switch. The page's own fetch of the flag still goes
through the active worker, so if the worker itself is broken it may never see the flag. In that case
use `kill` mode: the browser fetches `sw.js` directly, outside the worker, so the no-op kill worker
always replaces a broken one.

| Layer | Where | What it does |
|---|---|---|
| Flag | `sw-control.json` at the site root (`/print-costing/sw-control.json`) | `{ "serviceWorker": "disabled" }` turns offline mode off. Anything else turns it on, and that includes a missing file, broken JSON, a redirect or no network. The file is never precached, and both sides fetch it with `cache: 'no-store'`. |
| Worker check | `src/sw/sw.js` | It reads the flag on `activate` and on every app navigation. When the flag says "disabled", the worker deletes the `print-costing-precache-*` caches, calls `registration.unregister()` and reloads its open pages once. |
| Page check | `src/sw/register-sw.js` | It reads the flag before registering. When the flag says "disabled", the page doesn't register a worker, removes this app's worker (only the one for our scope, because the origin is shared with other Pages sites) and its caches, and reloads once. A `sessionStorage` guard stops a reload loop. |
| Kill worker | `src/sw/sw-kill.js` | This is a no-op worker that replaces `sw.js` at the same URL. It skips waiting, deletes this app's caches, unregisters itself and reloads its pages. It has no fetch handler. Browsers check `sw.js` for changes, bypassing the HTTP cache, on every navigation and at least once every 24 h. Users who never open the app keep the old cache, but it does nothing until they open the app, and opening it removes the cache. |

Only caches named `print-costing-precache-*` are touched. IndexedDB, which holds the quotes and
settings, is **not** deleted.

## When to use which

- **`disabled` (flag only):** use it when the app code is wrong but the worker is fine, for example a bad calculation shipped and you want users on the live (fixed or older) build straight away.
- **`kill` (flag + `sw-kill.js` as `sw.js`):** use it when the worker itself is broken or untrusted, or you aren't sure. **This is the default.**

## Procedure (GitHub Pages)

1. Open Actions → **Service worker kill switch** → *Run workflow* (from `main`).
   - `tag`: the release to rebuild. Use the last good tag, such as `v1.0.0`, or the current one if only the worker is bad.
   - `mode`: `kill` (default) or `disabled`.
2. The workflow checks out the tag and runs `SW_CONTROL=disabled [SW_KILL=1] npm run build`. It checks that `dist/sw-control.json` says "disabled" and, for `kill`, that `dist/sw.js` is the kill worker. Then it deploys `dist/` to Pages.
   - If the `github-pages` environment only allows `v*` tags, add `main` to its deployment branches first, or follow the manual steps below.
3. Verify it, from a browser that has the app cached:
   - `https://<owner>.github.io/print-costing/sw-control.json` → `{ "serviceWorker": "disabled" }`
   - Open the app. It reloads once. DevTools → Application → Service workers shows none for `/print-costing/`, and Cache Storage has no `print-costing-precache-*`. The log panel shows *"Offline mode is switched off for this site"*.
4. Leave it deployed long enough for users to open the app at least once. Offline use stays off for that time.

### Manual steps (no workflow)

```sh
git checkout v1.0.0          # last good tag
npm ci
SW_KILL=1 npm run build      # or: SW_CONTROL=disabled npm run build
cat dist/sw-control.json     # { "serviceWorker": "disabled" }
head -3 dist/sw.js           # "Kill-switch service worker" (kill mode)
```

Then deploy `dist/` to Pages using the `upload-pages-artifact` + `deploy-pages` steps in `release.yml`.

PowerShell: `$env:SW_KILL='1'; npm.cmd run build; Remove-Item Env:SW_KILL`.

## Undo (turn offline use back on)

Ship a normal release by pushing a new `v*` tag (the normal build has `sw-control.json` set to
"enabled" and the caching `sw.js`). On the next visit, the page registers the worker again and
it precaches the app.

## Tests

- Vitest `tests/unit/hosting/sw-kill-switch.test.js` runs `sw.js` and `sw-kill.js` in a fake worker environment. With the flag set to "disabled" it checks that only our caches are deleted, `unregister()` runs once and each page reloads once, with no repeat on later navigations. It checks that an enabled, missing, broken, offline or redirected flag changes nothing, that the kill worker takes over and removes itself, and the build modes.
- Vitest `tests/unit/hosting/register-sw.test.js` covers the page-side check, the reload-once guard and the shared-origin scope filter.
- Playwright `tests/e2e/sw-kill-switch.spec.js` uses a copy of `dist/` served by `local/serve.cjs`. It covers the flag "deployed" → worker and caches gone, the page works online and doesn't loop, then switching back on. It also covers `sw-kill.js` deployed as `sw.js` while the flag is still "enabled".

Test the real Pages deployment once before v1.0, using a throwaway tag or a fork.
