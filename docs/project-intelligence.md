# Daibug — Project Intelligence Document

### The persistent context for every conversation in this project

---

## What This Project Is

Daibug is a developer tool that gives AI coding agents real-time visibility into a running browser — the same kind of visibility they already have into a terminal.

When an AI agent helps debug a backend, it reads logs directly. It sees errors as they happen, traces them through the code, and fixes them without the developer acting as a relay. The frontend is different. The browser is a sealed box. Every piece of information — a console error, a failed network request, a broken component — has to be manually extracted, copied, and pasted into a chat before the AI can even begin to help. That friction is the problem Daibug solves.

**The one-line version:** Daibug is the missing wire between the browser and the AI agent.

---

## The Core Philosophy

### 1. The developer should not be a messenger

The developer's job is to build, not to relay information between their browser and their AI assistant. Any step that requires a human to manually transfer context from one tool to another is a step that should not exist. Daibug eliminates those steps.

### 2. The AI needs to observe, not just respond

Current AI-assisted debugging is reactive — the human describes a problem, the AI responds. Daibug makes it proactive. The agent watches the live event stream, notices what's wrong, and surfaces it. The developer doesn't have to know what to look for; the agent already knows.

### 3. Everything flows through a single nervous system

The terminal and the browser are currently two separate worlds. Daibug creates one unified event stream — dev server logs, console errors, network failures, component state — all in one place, all in the same format, all with the same timestamp schema. The agent sees one coherent picture instead of three disconnected panels.

### 4. Zero friction for the developer

The developer runs one command instead of `npm run dev`. That's it. No configuration files, no dashboard to open, no manual connection steps. The browser extension auto-connects when it detects a local dev server. The AI agent gets access the moment it's needed.

### 5. Local-first, private by design

Every event stays on the developer's machine. The Hub binds only to `127.0.0.1`. Nothing is sent to a remote server. No telemetry. No cloud dependency. The tool works offline, in secure environments, and with codebases that cannot leave the machine.

---

## The Problem in Detail

Frontend debugging is broken in a specific way that matters for AI agents.

A backend process is transparent. It has stdout and stderr. Its logs stream out as plain text. An AI agent can attach to that stream the same way a developer does and read exactly what's happening. The information is already structured for machine consumption.

A browser is the opposite. It has rich debugging data — call stacks, network timings, component trees, computed styles — but it's all locked inside DevTools, a GUI designed for human eyes. To get any of it to an AI agent, a human has to:

- Notice something is wrong
- Open DevTools
- Find the relevant panel
- Copy the error message and stack trace
- Open the network tab
- Copy the failed request details
- Take a screenshot of what they're seeing
- Switch to their AI chat
- Paste everything
- Describe what they're looking at
- Wait for a response
- Switch back to the browser
- Repeat

This is not a small inconvenience. It is a fundamental break in the feedback loop that makes AI-assisted development useful. Every round-trip through this process adds minutes of friction and introduces information loss — the developer selects what to copy, which means the AI only sees what the developer thought was relevant, not necessarily what actually caused the problem.

Daibug closes this loop by making the browser a first-class source in the agent's context window, alongside the filesystem and the terminal.

---

## Architecture Overview

Daibug has three components:

**The Hub** is a local Node/Bun process that runs alongside the dev server. It captures dev server stdout and stderr, maintains a unified in-memory event log, exposes a WebSocket server for the browser extension, and exposes an HTTP API for the AI agent. It is the central nervous system of the system.

**The Extension** is a Chrome/Edge browser extension that connects to the Hub over WebSocket and streams browser-side events — console logs, network requests, DOM snapshots, and React component state — in real time.

**The Agent Bridge** is an MCP server interface that lets Claude Code, Gemini CLI, or any MCP-compatible agent connect to the Hub as a tool provider and query or interact with the live browser session.

---

## Event Schema

Every piece of information in Daibug is an event. Events are the universal language of the system. Every component produces them, every component consumes them, and they always look the same:

```typescript
interface DaibugEvent {
  id: string; // evt_{unix_ms}_{zero_padded_seq} — globally unique
  ts: number; // Unix milliseconds — never seconds, never strings
  source: EventSource; // 'vite' | 'next' | 'browser:console' | 'browser:network' | 'browser:dom'
  level: EventLevel; // 'info' | 'warn' | 'error' | 'debug'
  payload: Record<string, unknown>; // always a typed object, never a raw string
}
```

This schema is a contract. It must not be changed without updating tests, documentation, and all consumers. Every phase of Daibug produces events that conform to this schema.

---

## Phases

### Phase 1 — The Hub ✅ Tests Written

Build the local Hub process. Capture dev server logs. Expose WebSocket and HTTP. Ring buffer of 500 events. No browser, no AI yet — just the infrastructure.

**Done when:** All tests in `tests/phase1/` pass with ≥ 80% coverage.

### Phase 2 — The Extension

Build the Chrome/Edge extension. Console interception, network capture, DOM snapshots, React component tree. Auto-connects to Hub on localhost URLs.

**Done when:** All tests in `tests/phase2/` pass.

### Phase 3 — The Agent Bridge

Build the MCP server. Expose 7 tools: `get_events`, `get_network_log`, `snapshot_dom`, `get_component_state`, `evaluate_in_browser`, `replay_interactions`, `clear_events`. Claude Code connects and uses them.

**Done when:** All tests in `tests/phase3/` pass.

### Phase 4 — Session Replay

Interaction recording, session serialization, session diffing. The AI can reconstruct what the user did before a bug occurred.

**Done when:** All tests in `tests/phase4/` pass.

---

## Technical Standards (Non-Negotiable)

These apply to every line of code written in this project. They are not suggestions.

**Language:** TypeScript throughout. Zero `any` types in production code. Strict mode on.

**Runtime:** Bun. Not Node, not npm, not npx. All commands use `bun`.

**Tests:** Vitest for unit and integration tests. Tests live in `tests/phase{N}/`. Never modify a test to make it pass — fix the implementation.

**Coverage:** Minimum 80% on lines, functions, branches, and statements for all `src/` files.

**Ports:** Hub HTTP API on `5000`, WebSocket on `4999` by default. Both bind to `127.0.0.1` only. Never `0.0.0.0`.

**Event IDs:** Must be unique. Must match `evt_{13-digit-unix-ms}_{3-digit-zero-padded-sequence}`.

**Timestamps:** Always Unix milliseconds (13 digits). Never seconds, never ISO strings, never Date objects.

**Shutdown:** Hub stop must kill the child process. No orphan processes. SIGTERM first, SIGKILL after 2 seconds.

**Ring buffer:** Hard cap at 500 events. Oldest dropped first. Never grows unbounded.

**Sync vs async:** `getEvents()` is synchronous. All network operations are async with timeouts.

---

## Repository Structure

```
daibug/
├── docs/
│   ├── ROADMAP.md                   ← full phase plan with quality gates
│   ├── IMPLEMENTATION_CONTRACT.md   ← exact spec for each src file
│   └── PROJECT_INTELLIGENCE.md      ← this document
├── src/
│   ├── types.ts                     ← the contract — never modified
│   ├── event.ts                     ← event factory
│   ├── ring-buffer.ts               ← ring buffer data structure
│   ├── hub.ts                       ← the hub (Phase 1 core)
│   └── index.ts                     ← CLI entry point
├── tests/
│   ├── phase1/                      ← Phase 1 test suite (complete)
│   ├── phase2/                      ← Phase 2 tests (written when Phase 1 ships)
│   ├── phase3/                      ← Phase 3 tests (written when Phase 2 ships)
│   └── phase4/                      ← Phase 4 tests (written when Phase 3 ships)
├── extension/                       ← Chrome extension (Phase 2)
├── package.json
├── vitest.config.ts
└── tsconfig.json
```

---

## How This Project Is Run

New phases are started by generating tests first, then handing the tests + implementation contract to an AI agent to build. Tests define what "done" means before a single line of implementation is written. No phase begins implementation until the previous phase's tests are fully green.

When you are chatting in this project, you are working on Daibug. Every suggestion, every piece of code, every decision should be consistent with:

1. The event schema above
2. The technical standards above
3. The current phase being worked on
4. The philosophy that the developer should never be a messenger

If you are asked to build something, refer to the relevant test files and implementation contract before writing code. If tests for the requested feature don't exist yet, say so — tests come before implementation.

---

## Current Status

| Phase                    | Tests          | Implementation | Status                |
| ------------------------ | -------------- | -------------- | --------------------- |
| Phase 1 — Hub            | ✅ Written     | ✅ Complete    | Shipped — 87/87 tests |
| Phase 2 — Extension      | ✅ Written     | ✅ Complete    | 157/157 pass (136 non-E2E + 21 E2E) |
| Phase 3 — Agent Bridge   | ✅ Written     | ✅ Complete    | Shipped — 77/77 tests |
| Phase 4 — Session Replay | ✅ Written     | ✅ Complete    | Shipped — all tests pass |

**Active work:** All 4 phases complete. Project is feature-complete.

---

## Phase 2 E2E Test Infrastructure — 2026-02-19

### Final Verification
- `npm run test:e2e` — **21/21 passing** (e2e-console 9, e2e-network 6, e2e-dom-react-reconnect 6)
- `npm test` — **136/136 passing** (non-E2E via bun)

### Issues Resolved (ISS-001 through ISS-005)

| Issue | Root Cause | Fix |
|-------|-----------|-----|
| ISS-001 | bun + Playwright hangs on Windows | E2E runs on node/vitest; `vitest.config.e2e.ts`, `e2e-setup.ts`, `playwright-shim.ts` |
| ISS-002 | Extension hardcoded WS port 4999 | Multi-port discovery in `background.js` across `[4999, 4850, 4860, 4870, 4875]` |
| ISS-003 | `channel: 'chrome'` + headless block extensions | `playwright-shim.ts` strips channel, forces headed mode, waits for SW |
| ISS-004 | Chrome CSP blocks inline `script.textContent` | `page-context.js` loaded via `script.src` + `web_accessible_resources` |
| ISS-005 | 5 failures in dom-react-reconnect | Tab-targeted commands, faster discovery, React hook shim, local markup, clean WS shutdown |

See `docs/issues.md` for full details on each resolution.
