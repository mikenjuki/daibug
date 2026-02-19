# Daibug - Known Issues

Last updated: 2026-02-19

---

## Open Issues

None right now for Phase 2.

Validation status:
- `npm run test:e2e` -> 21/21 passing
- `npm test` -> 136/136 passing

---

## Recently Resolved Issues

### ISS-001: bun + Playwright hang on Windows

Status: Resolved (workaround kept in place)

Fix summary:
- E2E runs on Node + Vitest (`npm run test:e2e`)
- Non-E2E stays on Bun (`npm test`)
- Compatibility files retained: `vitest.config.e2e.ts`, `e2e-setup.ts`, `playwright-shim.ts`

### ISS-002: Extension hardcoded Hub WebSocket port

Status: Resolved

Fix summary:
- `extension/background.js` uses multi-port discovery for `[4999, 4850, 4860, 4870, 4875]`
- Events broadcast to all connected hubs

### ISS-003: Extension blocked by Playwright `channel: "chrome"` and headless mode

Status: Resolved

Fix summary:
- `playwright-shim.ts` removes `channel`, forces headed mode, waits for service worker readiness

### ISS-004: CSP blocks inline script injection from content scripts

Status: Resolved

Fix summary:
- Moved injected logic to `extension/page-context.js`
- `extension/content.js` injects via `script.src = chrome.runtime.getURL("page-context.js")`
- `extension/manifest.json` exposes `page-context.js` via `web_accessible_resources`

### ISS-005: 5 failures in `e2e-dom-react-reconnect.test.ts`

Status: Resolved

Final fixes:
- Hub command relay now targets active localhost tabs with `chrome.tabs.sendMessage(...)` in `extension/background.js`
- Discovery/reconnect tightened (`DISCOVERY_INTERVAL = 500ms`) and re-discovery triggered on localhost navigation
- React capture made resilient in `extension/page-context.js`:
  - installs a safe React DevTools hook shim when missing
  - attempts fiber root traversal first
  - falls back to marker-based component extraction (`data-daibug-component`)
- `/react-app` test page no longer depends on CDN scripts; it serves deterministic local markup in `tests/helpers/test-page-server.ts`
- Hub shutdown now closes/terminates WS clients before server close in `src/hub.ts`, preventing reconnect test stalls

