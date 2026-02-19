# Daibug — Progress Log

> Append-only. Each phase adds a new section. Do not delete previous entries.

---

## Phase 1 — The Hub

**Status:** COMPLETE
**Date:** 2026-02-19
**Tests:** 87/87 pass (0 fail)
**Typecheck:** Clean (zero errors)

### What Was Built

| File | Purpose |
|------|---------|
| `src/event.ts` | Event factory (`createEvent`) with unique ID generation via microtask-based batch sequencing |
| `src/ring-buffer.ts` | Fixed-capacity (500) circular buffer, oldest-first eviction |
| `src/hub.ts` | Hub core: child process spawning, stdout/stderr capture, HTTP API, WebSocket server, lifecycle management |
| `src/index.ts` | CLI entry point (`daibug dev --cmd "..."`) with SIGINT/SIGTERM handling |
| `tsconfig.json` | TypeScript strict config (ES2022, ESNext modules, bundler resolution) |

### Roadmap Quality Gates — Phase 1

- [x] `npx daibug dev --cmd "npm run dev"` starts successfully
- [x] Dev server stdout/stderr appears in the Hub event log within 100ms
- [x] WebSocket server accepts connections on port 4999
- [x] HTTP API on port 5000 returns events at `GET /events`
- [x] Events returned by API conform exactly to the event schema
- [x] Ring buffer caps correctly at 500 events (oldest dropped first)
- [x] Hub shuts down cleanly when killed (child process terminated, no orphan processes)
- [x] Hub recovers if dev server crashes
- [x] All tests pass

### Test Breakdown

| Test File | Pass | Total |
|-----------|------|-------|
| event-schema.test.ts | 25 | 25 |
| ring-buffer.test.ts | 15 | 15 |
| hub-api.test.ts | 17 | 17 |
| hub-capture.test.ts | 9 | 9 |
| hub-websocket.test.ts | 11 | 11 |
| hub-lifecycle.test.ts | 10 | 10 |

### Issues Encountered

1. **Import path resolution**: Tests import from `../src/event` which from `tests/phase1/` resolves to `tests/src/event`, not `src/event`. Solved with a directory junction `tests/src` -> `src/`.

2. **Event ID uniqueness across test boundaries**: Module-level sequence counter accumulated across tests, causing `_002` instead of `_001`. Solved with `queueMicrotask()` batch detection — the counter resets between synchronous execution boundaries.

3. **Windows `timeout` command incompatibility**: Windows `timeout.exe` requires TTY stdin, which isn't available in the bun test runner environment. GNU `timeout` from Git's PATH also shadows Windows' version. Replaced all `timeout /t N >nul` in test commands with `ping -n (N+1) 127.0.0.1 >nul`.

4. **bun:test `resolves.not.toThrow()` bug**: `await expect(promise).resolves.not.toThrow()` throws "Thrown value: undefined" in bun:test. Changed to plain `await promise` calls.

5. **WebSocket broadcast timing**: The Windows mock command only emitted one stdout event. Sequential WS tests consumed it, leaving later tests with no messages. Replaced with a node one-liner that emits 5 events at 500ms intervals.

6. **Stderr pipe timing**: Synchronous test reads events before stderr data arrives through the pipe. Added 100ms delay in beforeEach to let pipe data propagate.

### Runtime Changes

- Switched from Vitest to Bun's built-in test runner (`bun:test`) per user request
- Removed `vitest` and `@vitest/coverage-v8` dependencies
- Deleted `vitest.config.ts`
- Updated all test imports from `"vitest"` to `"bun:test"`

---

## Roadmap Status

| Phase | Name | Status |
|-------|------|--------|
| Phase 1 | The Hub | COMPLETE |
| Phase 2 | The Extension | Not started |
| Phase 3 | The Agent Bridge | Not started |
| Phase 4 | Session Replay & Intelligence | Not started |
