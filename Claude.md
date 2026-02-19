# Daibug - Agent Guidelines

## Project Overview

Daibug is a browser-to-CLI AI debugging bridge. It has:
- Hub: `src/hub.ts` (HTTP + WebSocket)
- Extension: `extension/` (console/network/DOM capture)
- Agent Bridge: `src/agent-bridge.ts`

## Known Issues First

Before touching extension or Playwright code, read `docs/issues.md`.

Current state (2026-02-19):
- No open Phase 2 issues.
- `npm run test:e2e` -> 21/21 passing
- `npm test` -> 213/213 passing

## What Fixed ISS-005 (for next time)

Problem was 5 failures in `tests/phase2/e2e-dom-react-reconnect.test.ts`.

Fixes applied:

1. Command flow Hub -> extension -> page
- File: `extension/background.js`
- WS commands now relay to localhost tabs via `chrome.tabs.sendMessage(...)`
- This replaced background `chrome.runtime.sendMessage(...)` for command fanout

2. Faster reconnect/discovery
- File: `extension/background.js`
- `DISCOVERY_INTERVAL` reduced to `500ms`
- Added discovery trigger on localhost tab updates

3. React tree capture robustness
- File: `extension/page-context.js`
- Added safe `window.__REACT_DEVTOOLS_GLOBAL_HOOK__` shim
- `capture_react` now tries fiber roots first, then marker fallback

4. Removed CDN dependency from React test page
- File: `tests/helpers/test-page-server.ts`
- `/react-app` now serves deterministic local markup with `data-daibug-component` markers

5. Reconnect test hang on hub restart
- File: `src/hub.ts`
- `stop()` now closes and force-terminates WS clients before `wss.close()`
- This prevents shutdown hangs during restart in reconnect tests

## Test Commands

```bash
# Non-E2E (bun)
npm test

# E2E (node + vitest + playwright)
npm run test:e2e
```

## Constraints

- Do not modify E2E spec files:
  - `tests/phase2/e2e-console.test.ts`
  - `tests/phase2/e2e-network.test.ts`
  - `tests/phase2/e2e-dom-react-reconnect.test.ts`
- Prefer extension/test-infra fixes first.
- `src/` edits are allowed only when the real root cause is hub/runtime behavior (example: WS shutdown logic in `src/hub.ts`).


## What Fixed ISS-009 (for next time)

Problem was E2E flake/failure where extension service worker loaded but Hub stayed at `connectedClients: 0` during early assertions.

Fixes applied:

1. Direct WS relay in content script
- File: `extension/content.js`
- Added direct WS connections from localhost pages to hub candidate ports.
- Added reconnect/backoff logic and command handling from WS `type: "command"` messages.
- Kept runtime relay as fallback when no WS socket is open.

2. Reduced startup contention in service worker
- File: `extension/background.js`
- HTTP `/ports` scan now runs only when no active WS connection exists.
- Added immediate discovery trigger when content script sends `daibug_page_ready`.
- Kept strong references to connecting sockets.

3. Explicit extension connect-src loopback policy
- File: `extension/manifest.json`
- Added `content_security_policy.extension_pages` with localhost loopback `http` and `ws` `connect-src` entries.

Verification:
- `npm run test:e2e` -> 21/21 passing (verified twice)
- `npm test` -> 213/213 passing
