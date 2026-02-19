# Daibug - Known Issues

Last updated: 2026-02-19

---

## Open Issues

None.

---

## Resolved in This Pass

### ISS-009: E2E extension-to-hub connectivity regression (19/21 failing)

Status: Resolved

Root cause:
- The extension service worker path had unstable startup timing for WS connection setup.
- Immediate HTTP `/ports` scanning in `background.js` competed with early WS connect attempts.
- Early E2E assertions observed `connectedClients: 0`, and console/network/DOM command flow failed.

Fixes:
- `extension/content.js`
  - Added direct localhost WS relay from content script to hub candidate ports.
  - Added reconnect/backoff logic for the direct WS path.
  - Added command handling from direct WS (`type: "command"`) and preserved runtime fallback.
  - Added `daibug_page_ready` wake signal and fallback runtime relay when no WS is open.
- `extension/background.js`
  - Retained strong references to connecting sockets.
  - Changed HTTP `/ports` scan scheduling to run only when no active WS connection exists.
  - Added immediate discovery trigger on `daibug_page_ready`.
- `extension/manifest.json`
  - Added explicit `content_security_policy.extension_pages` `connect-src` allowances for localhost loopback (`http` + `ws`).

Verification:
- `npm run test:e2e`: 21/21 passing.
- `npm run test:e2e` (second run): 21/21 passing.
- `npm test`: 213/213 passing.

Files:
- `extension/content.js`
- `extension/background.js`
- `extension/manifest.json`

---

### ISS-006: `mcp-evaluate.test.ts` null result case failed

Status: Resolved

Root cause:
- Test helper used `options.respondWithResult ?? "evaluation-result"`, so explicit `null` was replaced by default text.

Fix:
- Updated `tests/phase3/mcp-evaluate.test.ts` helper to preserve explicit `null` via `hasOwnProperty` check.

Files:
- `tests/phase3/mcp-evaluate.test.ts`

---

### ISS-007: Windows `EADDRINUSE` / TIME_WAIT instability in Phase 3 integration

Status: Resolved

Root cause:
- Hub bind/rebind and shutdown timing produced flaky port reuse behavior on Windows.

Fixes:
- Strengthened bind retry strategy for HTTP + WS startup.
- Added bounded close/kill paths in `stop()` to prevent shutdown hangs.

Files:
- `src/hub.ts`
- `tests/src/hub.ts`

---

### ISS-008: `onBrowserEvent` race (listener registered after startup events)

Status: Resolved

Root cause:
- Child output could arrive before listeners were ready in some startup paths.

Fixes:
- Reordered startup so HTTP/WS listeners are established before child spawn.
- Added startup drain polling window.
- `onBrowserEvent` now replays currently buffered events for late subscribers.

Files:
- `src/hub.ts`
- `tests/src/hub.ts`

---

## Previously Resolved (Phase 2)

### ISS-001: bun + Playwright hang on Windows

Status: Resolved (workaround retained)

Fix summary:
- E2E on Node/Vitest (`npm run test:e2e`)
- Non-E2E on Bun (`npm test`)

### ISS-002: Extension hardcoded Hub WebSocket port

Status: Resolved

Fix summary:
- Multi-port discovery in `extension/background.js`

### ISS-003: Playwright `channel: "chrome"` / headless extension issues

Status: Resolved

Fix summary:
- `playwright-shim.ts` removes `channel`, forces headed mode, waits for service worker

### ISS-004: CSP blocked inline content-script injection

Status: Resolved

Fix summary:
- Moved injected logic to `extension/page-context.js`
- Inject via `script.src`

### ISS-005: 5 failures in `e2e-dom-react-reconnect.test.ts`

Status: Resolved

Fix summary:
- Command relay, reconnect timing, React capture fallback, deterministic `/react-app`, and hub WS shutdown hardening
