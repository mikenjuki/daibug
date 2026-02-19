# Daibug — Executive Summary

**Last Updated:** 2026-02-19

---

## What Is Daibug

Daibug gives AI coding agents (Claude Code, Gemini CLI, etc.) real-time visibility into a running browser — so they can debug frontend issues the moment they happen, without a human relaying information.

Three components: **Hub** (local process), **Extension** (Chrome/Edge), **Agent Bridge** (MCP server).

---

## Current State

**Phase 1 (The Hub) is complete.** The foundation is built and fully tested.

The Hub is a local Node.js process that:
- Spawns the developer's dev server and captures its output in real time
- Maintains a unified event log (ring buffer, last 500 events)
- Exposes events via HTTP API (`GET /events`) and WebSocket (live broadcast)
- Handles crashes, clean shutdown, and process cleanup

**87 tests pass. Zero failures. TypeScript strict mode, zero `any` types.**

---

## What's Next

| Phase | Deliverable | Business Impact |
|-------|-------------|-----------------|
| **Phase 2 — Extension** | Chrome/Edge extension captures console errors, network failures, DOM state, React component trees from the browser | Closes the data gap — the Hub sees everything the developer sees |
| **Phase 3 — Agent Bridge** | MCP server lets AI agents query events, inspect DOM, evaluate JS in the browser | **Product-market fit milestone** — AI agents can autonomously debug frontend issues |
| **Phase 4 — Session Replay** | Interaction recording, exportable debug sessions, pattern detection | Differentiator — "it works on my machine" bugs become shareable and reproducible |

---

## Key Technical Decisions Made

1. **Bun runtime** — Tests and tooling run on Bun. Faster test execution, built-in TypeScript support, no bundler needed for development.

2. **No HTTP framework** — Hub HTTP server uses Node's built-in `http` module. Keeps dependencies minimal (only `ws` for WebSocket).

3. **Ring buffer (500 events)** — Bounded memory. Events are never persisted to disk in Phase 1. This is intentional — persistence comes if/when session replay (Phase 4) is built.

4. **Localhost-only binding** — Both HTTP and WebSocket servers bind to `127.0.0.1`. No external access by design. Security is a non-negotiable from Phase 1.

---

## Risk Factors

- **Extension distribution**: Currently plan to sideload the Chrome extension for MVP. Chrome Web Store review adds timeline risk if pursued early.
- **Framework scope**: React component capture is Phase 2. Vue/Svelte support is deferred. This limits the initial addressable market to React developers.
- **Port conflicts**: Auto-increment strategy decided but not yet implemented (noted as open question in roadmap).
