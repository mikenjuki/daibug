# daibug — Project Roadmap

### Browser-to-CLI AI Debugging Bridge

> **One-line pitch:** daibug gives AI coding agents (Claude Code, Gemini CLI, etc.) the same real-time visibility into a running browser that they already have into a terminal — so they can debug frontend issues the moment they happen, without a human in the middle relaying information.

---

## The Problem We're Solving

When an AI agent helps you debug a backend, it reads logs directly from the terminal. When it helps with the frontend, it's blind. The developer has to:

1. Notice something is wrong
2. Open DevTools
3. Copy the console error
4. Copy the network failure
5. Take a screenshot
6. Paste all of it into the AI chat
7. Describe what they're seeing
8. Wait for a response

Every one of those steps is friction. daibug removes them all.

---

## Product Overview

daibug is three things working together:

| Component        | What It Is                      | What It Does                                                                                                                                                        |
| ---------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hub**          | A local Node process            | Runs alongside `npm run dev`. Acts as the central nervous system — receives events from the browser, merges them with dev server logs, exposes them to the AI agent |
| **Extension**    | A Chrome/Edge browser extension | Sits inside the browser. Captures console events, network requests, DOM state, React component trees. Forwards everything to the Hub                                |
| **Agent Bridge** | An MCP server / stdio interface | Lets Claude Code or any CLI agent subscribe to the event stream and send commands back into the browser                                                             |

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                        DEVELOPER MACHINE                     │
│                                                              │
│  ┌──────────────┐    WebSocket     ┌────────────────────┐   │
│  │   BROWSER    │ ────────────────▶│                    │   │
│  │              │                  │     HUB PROCESS    │   │
│  │  Extension   │◀──────────────── │   (daibug hub)    │   │
│  │  - console   │   commands       │                    │   │
│  │  - network   │                  │  Merges streams:   │   │
│  │  - DOM       │                  │  - browser events  │◀──┼── npm run dev
│  │  - React     │                  │  - vite/next logs  │   │   stdout/stderr
│  └──────────────┘                  │  - compile errors  │   │
│                                    └────────┬───────────┘   │
│                                             │               │
│                                    MCP / stdio              │
│                                             │               │
│                                    ┌────────▼───────────┐   │
│                                    │   AI AGENT         │   │
│                                    │  (Claude Code /    │   │
│                                    │   Gemini CLI / etc)│   │
│                                    └────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

---

## Phases

---

### Phase 1 — The Hub

**"The nervous system is alive"**

The Hub is the foundation. Everything else depends on it. It has no UI, no extension dependency, no AI integration yet. It is purely infrastructure.

#### What Gets Built

A Node.js process that does four things:

1. **Spawns the dev server** (`npm run dev`, `vite`, `next dev`, etc.) as a child process and captures its stdout/stderr in real time
2. **Runs a WebSocket server** on a fixed local port (`4999`) ready to accept a connection from the browser extension
3. **Maintains a unified event log** — every event from either source gets a timestamp, a source tag, and a severity level, then appended to an in-memory ring buffer (last 500 events)
4. **Exposes a local HTTP API** on port `5000` so anything can query the event log

#### Event Schema (must be exact — tests will validate this)

```json
{
  "id": "evt_1708123456_001",
  "ts": 1708123456789,
  "source": "vite | browser:console | browser:network | browser:dom",
  "level": "info | warn | error | debug",
  "payload": {}
}
```

#### Quality Gate — Phase 1 is DONE when:

- [ ] `npx daibug dev --cmd "npm run dev"` starts successfully
- [ ] Dev server stdout/stderr appears in the Hub event log within 100ms
- [ ] WebSocket server accepts connections on port 4999
- [ ] HTTP API on port 5000 returns events at `GET /events`
- [ ] Events returned by API conform exactly to the event schema
- [ ] Ring buffer caps correctly at 500 events (oldest dropped first)
- [ ] Hub shuts down cleanly when killed (child process also terminated, no orphan processes)
- [ ] Hub recovers if dev server crashes and is restarted
- [ ] All tests pass

#### What Is Explicitly Out of Scope for Phase 1

- Browser extension (Phase 2)
- AI agent integration (Phase 3)
- Any UI
- Authentication or security
- Multi-project support

---

### Phase 2 — The Extension

**"The browser can talk"**

The browser extension connects to the Hub's WebSocket server and starts streaming events. The developer installs the extension, opens their local dev URL, and from that moment the Hub's event log includes browser-side data.

#### What Gets Built

A Chrome/Edge extension (Manifest V3) with four capture modules:

1. **Console Interceptor** — hooks `console.log/warn/error/debug` and `window.onerror` and `window.onunhandledrejection`. Serializes arguments, captures stack traces.

2. **Network Interceptor** — uses the `chrome.devtools.network` API to capture all XHR and fetch requests: URL, method, request headers, response status, response body (up to 50kb), timing.

3. **DOM Snapshot** — on demand (triggered by agent command), serializes the current DOM tree with computed styles, scroll positions, and layout boxes for flagged elements.

4. **React State Capture** — hooks into `__REACT_DEVTOOLS_GLOBAL_HOOK__` to capture the component tree with current props and state on demand.

#### Quality Gate — Phase 2 is DONE when:

- [ ] Extension connects to Hub WebSocket automatically when on a `localhost` URL
- [ ] `console.error("test")` in browser appears in Hub event log within 200ms
- [ ] Failed network request (4xx/5xx) appears in Hub event log with correct status code
- [ ] On-demand DOM snapshot is returned within 1 second
- [ ] React component tree is captured on pages using React 16, 17, 18, and 19
- [ ] Extension reconnects automatically if Hub restarts
- [ ] Extension adds zero measurable overhead to page performance (< 1ms per console event)
- [ ] All tests pass

---

### Phase 3 — The Agent Bridge

**"The AI can see and act"**

The Hub grows an MCP server interface. Claude Code, Gemini CLI, or any MCP-compatible agent can now connect to daibug as a tool provider. The agent gets read and write access to the browser environment.

#### What Gets Built

An MCP server exposing these tools:

| Tool                  | Description                                                                          |
| --------------------- | ------------------------------------------------------------------------------------ |
| `get_events`          | Returns last N events from the unified log, filterable by source and level           |
| `get_network_log`     | Returns all network requests since last called, with full request/response detail    |
| `snapshot_dom`        | Triggers a DOM snapshot and returns the serialized tree                              |
| `get_component_state` | Returns the React component tree with current props and state                        |
| `evaluate_in_browser` | Evaluates a JavaScript expression in the page context and returns the result         |
| `replay_interactions` | Returns a serialized record of the last N user interactions (clicks, inputs, scroll) |
| `clear_events`        | Clears the event buffer (for starting a fresh debug session)                         |

#### Quality Gate — Phase 3 is DONE when:

- [ ] Claude Code connects to daibug as an MCP server
- [ ] All 7 tools are discoverable and callable from Claude Code
- [ ] `get_events` returns events that happened in the last real browser session
- [ ] `evaluate_in_browser` result is returned within 500ms
- [ ] Agent can observe a console error, trace it to a component via `get_component_state`, and identify the file and line
- [ ] End-to-end test: introduce a deliberate bug → agent identifies root cause without human input
- [ ] All tests pass

---

### Phase 4 — Session Replay & Intelligence Layer

**"The AI can reconstruct what happened"**

The hardest frontend bugs only happen after specific user actions. This phase adds interaction recording so the AI can see not just the error, but everything that led to it.

#### What Gets Built

1. **Interaction Recorder** — captures user events in the browser (clicks, inputs, scrolls, navigations) as a time-stamped sequence

2. **Replay Serializer** — packages an interaction sequence + the associated event log into a portable debug session file (`.daibug` format)

3. **Session Diffing** — compares two sessions to find where state diverges (useful for "it works on my machine" bugs)

4. **Pattern Detection** (stretch goal) — the Hub starts building heuristics: "this 401 error is always preceded by a token refresh failure"

#### Quality Gate — Phase 4 is DONE when:

- [ ] User interaction sequence is captured and available via `replay_interactions` tool
- [ ] Debug session can be exported and shared as a `.daibug` file
- [ ] Imported session replays correctly in another dev environment
- [ ] Agent can reconstruct the sequence of events that led to a specific error
- [ ] All tests pass

---

## Cross-Phase Standards

These apply to every phase. If any of these are violated, the phase is not done regardless of feature completion.

### Code Standards

- Language: **TypeScript** throughout
- Runtime: **Node 20+**
- Tests: **Vitest** for unit, **Playwright** for e2e
- Coverage threshold: **80% minimum** on all Hub code
- Zero `any` types in production code

### Event Standards

- All timestamps in **Unix milliseconds**
- All events have a **unique ID** (`evt_{timestamp}_{sequence}`)
- Source field is always one of the defined enum values — no free-form strings
- Payload is always a typed object, never a raw string

### Reliability Standards

- Hub must handle dev server crashes without itself crashing
- WebSocket disconnections must trigger automatic reconnect with exponential backoff
- All async operations have timeouts — nothing waits forever
- Ring buffer must never grow unbounded

### Security Standards (Phase 1 onwards)

- Hub only accepts WebSocket connections from `localhost`
- HTTP API only binds to `127.0.0.1`
- No event data is ever sent outside the local machine
- `evaluate_in_browser` is sandboxed — no access to Hub filesystem

---

## Milestones & Timeline

| Milestone | Phase   | Deliverable                                                         |
| --------- | ------- | ------------------------------------------------------------------- |
| M1        | Phase 1 | Hub starts, captures dev server logs, serves event API              |
| M2        | Phase 2 | Extension connects, browser events in Hub log                       |
| M3        | Phase 3 | Claude Code can call all 7 MCP tools against a live browser session |
| M4        | Phase 4 | Session replay working end-to-end                                   |

---

## Open Questions (to resolve before or during Phase 1)

1. **Port conflicts** — what happens if 4999 or 5000 is already in use? Auto-increment or hard fail with a clear error? -- Auto increment\*
2. **Multi-tab support** — does the extension send events from all tabs, or only the active one? - Multitab support with clear distinction
3. **Framework agnostic vs React-first** — Phase 2 component capture is React-specific. Vue/Svelte support is a later decision.
4. **Extension distribution** — Chrome Web Store or sideload only for the MVP? - We will distribute via chrome later but now we just sideload.

---

_Status: Ideation complete.._

---

## Phase 4 Completion Update (2026-02-19)

Phase 4 implementation is complete and verified.

### Quality Gate Status

- [x] User interaction sequence is captured and available via `replay_interactions`
- [x] Debug session exported and shared as `.daibug`
- [x] Imported session replays correctly via session import APIs
- [x] Agent can reconstruct event sequence leading to errors via session summary and diff
- [x] Watch rules fire on matching events
- [x] Console filtering configuration is parsed and propagated
- [x] `.daibugrc` configuration loading works
- [x] Sensitive fields are redacted before ring-buffer ingestion
- [x] `browser:storage` events are captured and redacted
- [x] Multi-tab metadata is captured and exposed via `/tabs`
- [x] All 18 MCP tools are discoverable/callable
- [x] Phase 4 test suite passes

### Verification

- `bun test tests/phase4/` -> **167/167 passing**
- `npm test` -> **213/213 passing**
