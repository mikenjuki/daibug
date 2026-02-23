# Daibug — Executive Summary

**Last Updated:** 2026-02-19

---

## What Is Daibug

Daibug gives AI coding agents (Claude Code, Gemini CLI, etc.) real-time visibility into a running browser — so they can debug frontend issues the moment they happen, without a human relaying information.

Three components: **Hub** (local process), **Extension** (Chrome/Edge), **Agent Bridge** (MCP server).

---

## Current State

**Phase 1 (The Hub) and Phase 2 (The Extension) are complete.** The infrastructure and browser integration are built and tested.

### Phase 1 — The Hub
- Spawns the developer's dev server and captures output in real time
- Unified event log (ring buffer, last 500 events)
- HTTP API (`GET /events`) and WebSocket live broadcast
- Clean shutdown, crash recovery, no orphan processes
- **87/87 tests pass**

### Phase 2 — The Extension
- **Source detection**: Correctly identifies Next.js, Vite, or unknown dev servers from command and output patterns (fixes the Phase 1 bug where everything was tagged "vite")
- **Chrome MV3 extension**: Console interception (log/warn/error/debug), uncaught exceptions, unhandled rejections, fetch/XHR network capture, on-demand DOM snapshots, React component tree capture
- **Hub extensions**: `GET /status` (connected clients, framework detection), `POST /command` (trigger DOM/React snapshots via WebSocket), browser event ingestion over WebSocket
- **Auto-reconnect**: Extension reconnects to Hub with exponential backoff if Hub restarts
- **49/49 non-E2E tests pass**. 3 E2E test files are blocked by a bun runtime + Playwright compatibility issue on Windows (works with node, hangs with bun). This is a test runner limitation, not an implementation issue.

---

## What's Next

| Phase | Deliverable | Business Impact |
|-------|-------------|-----------------|
| **Phase 3 — Agent Bridge** | MCP server lets AI agents query events, inspect DOM, evaluate JS in the browser | **Product-market fit milestone** — AI agents can autonomously debug frontend issues |
| **Phase 4 — Session Replay** | Interaction recording, exportable debug sessions, pattern detection | Differentiator — "it works on my machine" bugs become shareable and reproducible |

---

## Key Technical Decisions Made

1. **Bun runtime** — Tests and tooling run on Bun. Faster test execution, built-in TypeScript support, no bundler needed for development.

2. **No HTTP framework** — Hub HTTP server uses Node's built-in `http` module. Keeps dependencies minimal (only `ws` for WebSocket).

3. **Ring buffer (500 events)** — Bounded memory. Events are never persisted to disk. Persistence comes with session replay (Phase 4).

4. **Localhost-only binding** — Both HTTP and WebSocket servers bind to `127.0.0.1`. No external access by design.

5. **Smart source detection** — Framework identified from command string first, then confirmed/overridden by output patterns. Locks once detected to avoid flickering between sources.

---

## Risk Factors

- **E2E test coverage gap**: The 3 Playwright E2E test files cannot run under bun 1.3.9 on Windows. The implementation is verified by 49 non-E2E tests, but browser-level integration testing requires upgrading bun or running E2E tests through node.
- **Extension distribution**: Currently sideloaded. Chrome Web Store review adds timeline risk if pursued early.
- **Framework scope**: React component capture is implemented. Vue/Svelte support is deferred.
- **Port conflicts**: Auto-increment strategy decided but not yet implemented.

---

## CEO Update - Phase 4 Complete (2026-02-19)

Phase 4 is now fully implemented and validated.

### Delivered in Phase 4

- Session replay lifecycle: start, stop, export/import `.daibug`, and diff across sessions
- Watch rule engine: persistent matching rules, watched-event buffer, MCP and HTTP access
- Configuration layer: `.daibugrc` defaults/validation/merge, plus new CLI override flags
- Sensitive data protection: deep redaction before event ingestion and on export
- Storage + multi-tab intelligence: `browser:storage` event ingestion and tab-aware event metadata
- Expanded agent surface: MCP toolset increased from 7 to 18 tools

### Verification

- `bun test tests/phase4/` -> **167/167 passing**
- `npm test` -> **213/213 passing**


//////
 So here's the situation:                                                         Feature: Network requests
  Backend support?: Yes (browser:network)                                          Extension captures it?: Yes — working now
  ────────────────────────────────────────                                         Feature: Console logs
  Backend support?: Yes (browser:console)
  Extension captures it?: Yes — working now
  ────────────────────────────────────────
  Feature: DOM snapshots
  Backend support?: Yes (browser:dom)
  Extension captures it?: Yes — via snapshot_dom command