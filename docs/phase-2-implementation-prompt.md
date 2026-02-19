# Daibug — Phase 2 Build Prompt

### Instructions for the AI Coding Agent

---

## Context

Phase 1 is complete. 87/87 tests pass. The Hub is built and verified against a real Next.js project (Fununu). Read `docs/progress.md` before starting — it contains lessons learned that directly affect this phase.

Your job is Phase 2: the browser extension and the source detection fix.

Phase 2 is done when every test in `tests/phase2/` passes.

---

## What Phase 1 Revealed (Read This First)

The Phase 1 smoke test against a real Next.js project found that **all dev server output was tagged `source: "vite"` regardless of the actual framework**. This is a bug that must be fixed as part of Phase 2.

The fix is a new module `src/detector.ts` that:

1. Detects the framework from the command string when possible (e.g. `next dev` → `next`)
2. Detects the framework from output patterns (e.g. `▲ Next.js` in stdout → `next`)
3. Falls back to `devserver` for unknown frameworks

`source: "vite"` should only be used when Vite is actually detected. `source: "devserver"` is the new fallback.

---

## Updated Types

`src/types.ts` must be updated to add `devserver` as a valid EventSource. This is the only change permitted to types.ts.

```typescript
export type EventSource =
  | "vite"
  | "next"
  | "devserver" // ← ADD THIS
  | "browser:console"
  | "browser:network"
  | "browser:dom";
```

Also add a new HTTP endpoint shape and a command shape for Phase 2:

```typescript
export interface HubStatus {
  connectedClients: number;
  isDevServerRunning: boolean;
  detectedFramework: EventSource | null;
}

export interface HubCommand {
  command: "snapshot_dom" | "capture_react";
}
```

---

## What Already Exists (Do Not Touch)

```
daibug/
├── docs/
│   ├── ROADMAP.md
│   ├── IMPLEMENTATION_CONTRACT.md
│   ├── PHASE2_BUILD_PROMPT.md        ← this file
│   └── progress.md
├── tests/
│   ├── helpers/
│   │   ├── cmd.ts                    ← cross-platform command helpers
│   │   └── test-page-server.ts       ← Bun HTTP server for Playwright tests
│   ├── phase1/                       ← do not touch
│   └── phase2/
│       ├── source-detection.test.ts
│       ├── hub-browser-events.test.ts
│       ├── extension-structure.test.ts
│       ├── e2e-console.test.ts
│       ├── e2e-network.test.ts
│       └── e2e-dom-react-reconnect.test.ts
└── src/
    ├── types.ts          ← update ONLY to add devserver + new interfaces
    ├── event.ts          ← do not touch
    ├── ring-buffer.ts    ← do not touch
    ├── hub.ts            ← extend (do not break Phase 1 behavior)
    └── index.ts          ← do not touch
```

**Never modify test files. Never break Phase 1 tests. Run `bun test tests/phase1/` after every significant change to confirm nothing regressed.**

---

## What You Must Build

### 1. `src/detector.ts` (new file)

Exports two functions:

```typescript
// Detect framework from the command string. Returns null if ambiguous.
export function detectFramework(cmd: string): EventSource | null;

// Classify a single line of output. Always returns a source — never null.
export function classifyOutput(line: string): EventSource;
```

Detection rules:

- Command contains `next` (case-insensitive) → `'next'`
- Command contains `vite` (case-insensitive) → `'vite'`
- Command is ambiguous (`bun run dev`, `npm run dev`) → `null`
- Output contains `Next.js`, `▲ Next.js`, `next dev`, `Turbopack` → `'next'`
- Output contains `VITE`, `vite` (as a word boundary), `➜  Local:` → `'vite'`
- Anything else → `'devserver'`

Once a framework is positively identified from output, the detector should lock in that source for subsequent ambiguous lines. (e.g. after seeing `▲ Next.js`, subsequent `Compiled /page` lines should be tagged `next`, not `devserver`).

### 2. `src/hub.ts` — extensions (do not break existing behavior)

Add to the existing hub:

**Source detection integration:**

- On startup, run `detectFramework(options.cmd)` to get initial source hint
- For each stdout/stderr line, run `classifyOutput(line)` and use the result as the event source
- Once framework is locked (detected from output), use that source for all subsequent dev server events

**New HTTP endpoints:**

```
GET  /status     → { connectedClients: number, isDevServerRunning: boolean, detectedFramework: string | null }
POST /command    → accepts { command: "snapshot_dom" | "capture_react" }
                   broadcasts command to all connected WS extension clients
                   returns 202 Accepted immediately
```

**WebSocket protocol extension:**

- The hub must handle two message types from connected clients:
  1. `DaibugEvent` (existing — extension sends events to hub)
  2. Command acknowledgement (extension confirms it received a command)
- When hub receives a `POST /command`, it broadcasts `{ type: "command", command: "snapshot_dom" }` to all WS clients
- When extension receives this command, it captures the DOM/React state and sends back a `browser:dom` event

### 3. `extension/` (new directory)

Build a Chrome/Edge Manifest V3 extension. Structure:

```
extension/
├── manifest.json
├── background.js     (compiled from src — service worker)
├── content.js        (compiled from src — injected into pages)
├── devtools.html     (devtools panel entry)
├── devtools.js       (compiled from src — devtools panel)
└── icons/
    └── icon48.png    (any 48x48 placeholder PNG)
```

**manifest.json requirements:**

- `manifest_version: 3`
- Background: service worker
- Content scripts: match `http://localhost/*` and `http://127.0.0.1/*`
- Permissions: `storage`, `scripting`, `tabs`
- Devtools page registered

**Communication architecture:**

```
Page context (injected by content script)
  │  postMessage
  ▼
Content script
  │  chrome.runtime.sendMessage
  ▼
Background service worker  ←→  WebSocket (ws://127.0.0.1:4999)  ←→  Hub
  │                                                                    │
  │  chrome.runtime.sendMessage                                        │
  ▼                                                                    │
DevTools panel (chrome.devtools.network) ─────────────────────────────┘
```

**Content script behavior:**

1. On inject, check if URL is `localhost` or `127.0.0.1` — if not, do nothing
2. Inject a script into the page context that overrides `console.log/warn/error/debug`, `window.onerror`, `window.onunhandledrejection`, `window.fetch`, and `XMLHttpRequest.prototype.open/send`
3. Intercepted events are `postMessage`d to the content script
4. Content script relays to background via `chrome.runtime.sendMessage`

**Background service worker behavior:**

1. Maintain a WebSocket connection to `ws://127.0.0.1:4999`
2. On WS disconnect, reconnect with exponential backoff (1s, 2s, 4s, 8s, max 30s)
3. On receiving a message from content/devtools scripts, format it as a `DaibugEvent` and send via WS
4. On receiving a command from Hub (via WS), relay to devtools panel via `chrome.runtime.sendMessage`

**DevTools panel behavior:**

1. Use `chrome.devtools.network.onRequestFinished` to capture network events
2. Format each request as a `browser:network` DaibugEvent and send to background
3. On receiving `snapshot_dom` command: serialize `document.documentElement.outerHTML` and node count, send as `browser:dom` event
4. On receiving `capture_react` command: read `window.__REACT_DEVTOOLS_GLOBAL_HOOK__` fiber tree, serialize component names and state, send as `browser:dom` event with `type: "react-tree"`

---

## Build Order

### Step 1 — Source detector (no browser needed)

```bash
bun test tests/phase2/source-detection.test.ts
```

Build `src/detector.ts` until all source detection tests pass.

### Step 2 — Hub extensions (no browser needed)

Integrate the detector into `hub.ts`. Add `/status` and `/command` endpoints.

```bash
# Confirm Phase 1 tests still pass
bun test tests/phase1/

# Run new hub tests
bun test tests/phase2/hub-browser-events.test.ts
```

### Step 3 — Extension structure (no browser needed)

Build the extension directory and manifest.

```bash
bun test tests/phase2/extension-structure.test.ts
```

### Step 4 — Install Playwright

```bash
bun add -d playwright
bunx playwright install chromium
```

On Windows, Playwright will download Chromium to a local cache. This takes a few minutes on first run.

### Step 5 — E2E tests

Run each Playwright test file separately. They share a port range but should not conflict.

```bash
# Run headed if you need to debug visually
# DAIBUG_E2E_HEADED=1 bun test tests/phase2/e2e-console.test.ts

bun test tests/phase2/e2e-console.test.ts
bun test tests/phase2/e2e-network.test.ts
bun test tests/phase2/e2e-dom-react-reconnect.test.ts
```

**Windows-specific Playwright notes:**

- Use `channel: 'chrome'` if Chrome is installed, otherwise use default Chromium download
- Extensions require `--headless=new` flag (NOT `headless: true`) — already set in tests
- If `--headless=new` fails, set `DAIBUG_E2E_HEADED=1` and run headed
- Do not use `page.waitForNavigation()` with single-page test URLs — use `page.waitForTimeout()`

### Step 6 — Full suite

```bash
# Phase 1 must still be fully green
bun test tests/phase1/

# Phase 2
bun test tests/phase2/

# Coverage
bun test --coverage
```

---

## Windows Compatibility Rules

These are hard lessons from Phase 1. Do not repeat them.

- **No `timeout /t N >nul`** — requires TTY, breaks in bun test runner
- **No `sleep N`** — not available on Windows
- **Use `ping -n (N+1) 127.0.0.1 >nul`** for idle waits in shell commands, OR use `node -e "setTimeout(()=>{},N*1000)"` for scripted behavior
- **Use `node -e "..."` for any command that needs cross-platform scripting** — all tests use `tests/helpers/cmd.ts` helpers for this
- **No `expect(promise).resolves.not.toThrow()`** — broken in bun:test. Use `await promise` directly
- **All mock server commands use `tests/helpers/cmd.ts`** — import `idle()`, `emitLines()`, `MOCK_NEXT_SERVER`, `MOCK_VITE_SERVER` from there

---

## Definition of Done

```bash
# 1. No regressions
bun test tests/phase1/
# Expected: 87/87 pass

# 2. Phase 2 tests
bun test tests/phase2/
# Expected: all pass

# 3. Type safety
bun run typecheck
# Expected: zero errors

# 4. Coverage
bun test --coverage
# Expected: ≥ 80% across all src/ files

# 5. Real project smoke test
# Start Hub against Fununu, open browser with extension loaded, check events flow
bun run src/index.ts dev --cmd "cd D:\Dev\code-projects\2026\fununu && bun run dev"
# Then open Chrome with extension, navigate to localhost:3000
# Confirm browser:console and browser:network events appear in GET /events
```

When all five pass, report the test count, coverage summary, and a sample of the event log from the Fununu smoke test showing at least one `browser:console` and one `browser:network` event.
