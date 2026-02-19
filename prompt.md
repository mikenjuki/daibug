# Daibug — Phase 1 Build Prompt

### Instructions for the AI Coding Agent

---

## Your Job

Build the Phase 1 implementation of Daibug so that every test in `tests/phase1/` passes and coverage is at or above 80%.

You are not designing anything. You are not making product decisions. You are implementing what the tests demand, guided by the contracts already written. When the tests go green, Phase 1 is done. That is the only definition of done.

---

## What Already Exists (Do Not Touch)

```
daibug/
├── docs/
│   ├── ROADMAP.md
│   └── IMPLEMENTATION_CONTRACT.md   ← your primary reference
├── tests/
│   └── phase1/
│       ├── event-schema.test.ts
│       ├── ring-buffer.test.ts
│       ├── hub-api.test.ts
│       ├── hub-websocket.test.ts
│       ├── hub-capture.test.ts
│       └── hub-lifecycle.test.ts
├── src/
│   └── types.ts                     ← DO NOT MODIFY
├── package.json
└── vitest.config.ts
```

**Never modify files in `tests/`, `docs/`, `src/types.ts`, `package.json`, or `vitest.config.ts`.** If a test seems wrong, it is not wrong — your implementation is wrong.

---

## What You Must Build

Create these files inside `src/`:

```
src/
├── types.ts          ← already exists, do not touch
├── event.ts          ← create this
├── ring-buffer.ts    ← create this
├── hub.ts            ← create this
└── index.ts          ← create this (CLI entry point)
```

The exact specification for each file is in `docs/IMPLEMENTATION_CONTRACT.md`. Read it before writing a single line of code.

---

## Runtime & Tooling

**Use Bun exclusively.** No npm, no yarn, no npx.

```bash
# Install dependencies
bun install

# Run tests
bun test

# Run tests with coverage
bun test --coverage

# Type check
bun run typecheck

# Run the hub manually (for smoke testing)
bun run src/index.ts dev --cmd "echo hello"
```

Vitest is configured to run with Bun as the runtime. Do not change `vitest.config.ts`.

If you need to add a dev dependency (e.g. `ws` for WebSocket client in tests), add it with:

```bash
bun add -d <package>
```

If you need a runtime dependency for `src/`:

```bash
bun add <package>
```

The only permitted runtime dependencies for Phase 1 are:

- `ws` — WebSocket server
- Node built-ins: `child_process`, `http`, `net`, `path`, `os`

Do not reach for Express, Fastify, or any HTTP framework. The HTTP server in Phase 1 is small enough to build with Node's `http` module directly.

---

## Build Order

Follow this order. Each step unblocks the next.

### Step 1 — Read the contracts

Before writing any code:

1. Read `docs/IMPLEMENTATION_CONTRACT.md` fully
2. Read `src/types.ts` fully
3. Read every test file in `tests/phase1/` fully

Understand what is being tested before you implement. The tests are the spec.

### Step 2 — Build `src/event.ts`

Implement `createEvent()`. Run only the event tests first:

```bash
bun test tests/phase1/event-schema.test.ts
```

All tests in that file must pass before moving on.

### Step 3 — Build `src/ring-buffer.ts`

Implement `createRingBuffer()`. Run only the ring buffer tests:

```bash
bun test tests/phase1/ring-buffer.test.ts
```

All tests in that file must pass before moving on.

### Step 4 — Build `src/hub.ts`

This is the most complex file. Build it in layers:

1. First, implement the internal event log (ring buffer integration + `getEvents()`)
2. Then, implement child process spawning and stdout/stderr capture
3. Then, implement the HTTP server
4. Finally, implement the WebSocket server

Run tests incrementally as you build each layer:

```bash
bun test tests/phase1/hub-capture.test.ts
bun test tests/phase1/hub-api.test.ts
bun test tests/phase1/hub-websocket.test.ts
bun test tests/phase1/hub-lifecycle.test.ts
```

### Step 5 — Build `src/index.ts`

The CLI entry point. Parses `--cmd` argument, creates and starts a hub, handles `SIGINT`/`SIGTERM` for clean shutdown.

```bash
# Smoke test manually
bun run src/index.ts dev --cmd "echo hello"
# Should start, print a log line, and be killable with Ctrl+C
```

### Step 6 — Full test run + coverage

```bash
bun test --coverage
```

Every test must pass. Coverage must be ≥ 80% on lines, functions, branches, and statements across all `src/` files.

---

## Behaviour Rules (Critical)

These rules are enforced by the tests. Violations will cause test failures.

**Event IDs must be unique.** Even if two events are created in the same millisecond, their IDs must differ (sequence counter handles this).

**The HTTP server must bind to `127.0.0.1` only.** Never `0.0.0.0`. This is a security requirement from the cross-phase standards.

**The WebSocket server must bind to `127.0.0.1` only.** Same reason.

**`stop()` must kill the child process.** Do not just close the servers and leave the dev server running. Send `SIGTERM` first, then `SIGKILL` after 2 seconds if it hasn't exited. Test `hub-lifecycle.test.ts` checks for orphan processes.

**`getEvents()` is synchronous.** It returns the ring buffer contents directly. No async, no await, no network call.

**New WebSocket connections do NOT receive the backlog.** The backlog is available via `GET /events`. WebSocket is for live events only.

**The hub must not crash if the dev server crashes.** Log the crash as an event with `level: 'error'` and `payload: { exitCode: number }`, then stay alive.

**All async operations must have timeouts.** Nothing should wait forever. If the dev server doesn't start within a reasonable time, surface an error event.

---

## How to Verify You're Done

Run this sequence:

```bash
# 1. Type safety
bun run typecheck
# Expected: zero errors

# 2. Full test suite
bun test
# Expected: all tests pass, zero failures

# 3. Coverage
bun test --coverage
# Expected: lines ≥ 80%, functions ≥ 80%, branches ≥ 80%, statements ≥ 80%

# 4. Manual smoke test
bun run src/index.ts dev --cmd "echo 'hello from dev server'"
# Expected: hub starts, event appears in log, Ctrl+C shuts down cleanly

# 5. API smoke test (with hub running in another terminal)
curl http://127.0.0.1:5000/events
# Expected: { "events": [...], "total": N }
```

If all five pass, Phase 1 is done. Report the test output and coverage summary.

---

## What to Do If a Test Fails

1. Read the test carefully — the failure message tells you exactly what it expected vs what it got
2. Check `docs/IMPLEMENTATION_CONTRACT.md` for the relevant spec
3. Fix the implementation — do not modify the test
4. Re-run the specific failing test file before running the full suite

Do not move to the next phase until every test in `tests/phase1/` is green.
