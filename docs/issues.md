# Daibug - Known Issues

Last updated: 2026-02-19

---

## Open Issues

### ISS-006: Phase 3 — `mcp-evaluate.test.ts` "returns null results correctly" fails

**Status:** Open
**File:** `tests/phase3/mcp-evaluate.test.ts` line 118
**Symptom:** `expect(parsed.result).toBeNull()` receives `"evaluation-result"`

**Root cause:** Bug in the test helper `makeEvalHub`. It uses `null ?? "evaluation-result"` to set the mock response payload. JavaScript's nullish coalescing operator (`??`) treats `null` as nullish and returns the right-hand operand, so the mock sends `result: "evaluation-result"` instead of `result: null`. The test expects `null` but receives the mock default string.

**Why the implementation can't fix it:** The tool faithfully returns whatever `event.payload.result` contains. The mock sends the wrong value. The fix should be in the test helper: replace `options.respondWithResult ?? "evaluation-result"` with `"respondWithResult" in options ? options.respondWithResult : "evaluation-result"`. But we cannot modify test files per project constraints.

**Attempted:** Analyzed all possible code paths, confirmed `null ?? "evaluation-result"` === `"evaluation-result"` in bun.

---

### ISS-007: Phase 3 — `mcp-integration.test.ts` EADDRINUSE port conflicts on Windows

**Status:** Open
**Files:** `tests/phase3/mcp-integration.test.ts`, `src/hub.ts`
**Symptom:** `EADDRINUSE` errors on ports 5099-5105 when the next test in a describe block tries to bind the same port used by the previous test.

**Root cause:** Windows TCP TIME_WAIT + slow hub.stop(). When `hub.stop()` is called in afterEach:
1. Child process kill via `taskkill /f /t` is asynchronous — the `child.once("exit")` event may not fire if the child already exited before the listener was added, causing a 2-second wait for the force-kill fallback timer
2. WS and HTTP server close happens AFTER child kill (sequentially), delaying port release
3. Windows holds ports in TIME_WAIT state after close, preventing rebind

Combined, stop() can take 2-3+ seconds, and afterEach hooks in bun:test have a 5-second default timeout. Subsequent tests' beforeEach tries to bind the same port before it's released.

**Attempted:**
1. Reordered stop() to close WS/HTTP before killing child — caused hook timeouts due to WS server.close() hanging when clients were terminated aggressively
2. Ran WS/HTTP/child kill in parallel via Promise.all — integration tests still hang (WS close callback may not fire reliably after terminate())
3. Added port binding retry with 200ms delay × 5 attempts — reduced failures but didn't eliminate them; retry adds latency that can push hooks past the 5s timeout
4. Reverted to original stop() order (child → WS → HTTP) with retry in start() — some port failures persist

**Likely fix path:** Spawn child process AFTER setting up HTTP/WS servers in `start()`, so servers are ready before child emits output. Also consider using `server.close()` with connection tracking instead of the current approach.

---

### ISS-008: Phase 3 — `mcp-integration.test.ts` "onBrowserEvent listener" receives null

**Status:** Open
**File:** `tests/phase3/mcp-integration.test.ts` line 368
**Symptom:** `expect(received).not.toBeNull()` — the event listener registered via `hub.onBrowserEvent()` never fires.

**Root cause:** Race condition in `hub.start()`. The child process is spawned FIRST, before HTTP/WS servers are set up. The mock child (`node -e "setInterval(..., 100)"`) emits 3 stdout events at 100ms intervals. If server setup (HTTP listen + WS listen) takes > 300ms (common with port retries), all child events fire BEFORE `start()` returns. The test registers the listener AFTER `start()` returns, so the listener misses all events.

**Why:** `addEvent()` only notifies listeners registered at call time. No retroactive notification of past events.

**Fix:** Move child process spawn to AFTER HTTP/WS server setup in `start()`. This ensures `start()` returns quickly, and the test can register the listener before the first child output arrives.

---

### Phase 3 Validation Status (current)

Unit tests (no live hub):
- `mcp-tools.test.ts`: 23/23 passing
- `mcp-server.test.ts`: 17/17 passing
- `mcp-evaluate.test.ts`: 18/19 passing (1 fail: ISS-006 test helper bug)
- **Total: 58/59 passing**

Integration tests (live hub + WS):
- `mcp-integration.test.ts`: Variable — 12-15/18 passing, remaining fail due to ISS-007 (port conflicts) and ISS-008 (listener race)

Phase 1+2 regression:
- Not yet fully validated — Phase 2 non-E2E and E2E tests need re-verification after hub.ts changes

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

