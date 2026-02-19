# Daibug — Phase 1 Implementation Contract

This document tells the AI agent exactly what to build so the tests pass.
Do not change the tests. Change the implementation to match them.

---

## Required File Structure

```
daibug/
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── src/
│   ├── types.ts          ← already written — DO NOT MODIFY
│   ├── event.ts          ← YOU BUILD THIS
│   ├── ring-buffer.ts    ← YOU BUILD THIS
│   ├── hub.ts            ← YOU BUILD THIS
│   └── index.ts          ← YOU BUILD THIS (CLI entry)
└── tests/
    ├── event-schema.test.ts
    ├── ring-buffer.test.ts
    ├── hub-api.test.ts
    ├── hub-websocket.test.ts
    ├── hub-capture.test.ts
    └── hub-lifecycle.test.ts
```

---

## src/event.ts

Must export a single function:

```typescript
export function createEvent(
  source: EventSource,
  level: EventLevel,
  payload: Record<string, unknown>,
): DaibugEvent;
```

Rules:

- Throws if `source` is not one of the `EventSource` enum values
- Throws if `level` is not one of the `EventLevel` enum values
- Throws if `payload` is not a plain object (null, string, array → throw)
- `id` format: `evt_${Date.now()}_${String(seq).padStart(3, '0')}`
- Sequence counter is module-level, increments per call, resets to 1 on module load
- `ts` is `Date.now()` at moment of call

---

## src/ring-buffer.ts

Must export a factory function:

```typescript
export function createRingBuffer<T>(capacity: number): RingBuffer<T>;
```

Rules:

- `push()` adds to the end
- When size would exceed capacity, drop the oldest item (index 0) first
- `toArray()` returns a NEW array copy every call — never the internal reference
- `clear()` resets size to 0
- `capacity` is read-only
- `size` reflects current count (never exceeds capacity)

---

## src/hub.ts

Must export a factory function:

```typescript
export function createHub(options: HubOptions): HubInstance;
```

### start()

1. Spawns `options.cmd` as a child process using `child_process.spawn`
2. Pipes stdout → creates `DaibugEvent` with `source: 'vite'`, `level: 'info'`
3. Pipes stderr → creates `DaibugEvent` with `source: 'vite'`, `level: 'warn'`
4. On process exit with non-zero code → creates `DaibugEvent` with `level: 'error'`, `payload: { exitCode: number }`
5. Starts HTTP server bound to `127.0.0.1:${options.httpPort ?? 5000}`
6. Starts WebSocket server bound to `127.0.0.1:${options.wsPort ?? 4999}`
7. Throws if called twice without stop() in between

### stop()

1. Sends SIGTERM to child process (SIGKILL after 2s if still alive)
2. Closes WebSocket server
3. Closes HTTP server
4. Returns a resolved Promise once all are closed
5. Throws if called before start()
6. Is idempotent — second call is a no-op

### getEvents()

- Synchronous — returns `ringBuffer.toArray()`
- No async, no network

### HTTP API

Bind only to `127.0.0.1`. Endpoints:

| Method | Path         | Description                                        |
| ------ | ------------ | -------------------------------------------------- |
| GET    | /events      | Returns `{ events: DaibugEvent[], total: number }` |
| \*     | /\<unknown\> | Returns 404                                        |
| POST   | /events      | Returns 405                                        |

Query params for GET /events:

- `?limit=N` — return last N events
- `?source=vite` — filter by source
- `?level=error` — filter by level

### WebSocket Server

- Binds to `127.0.0.1:${wsPort}`
- On every new `DaibugEvent`, broadcasts `JSON.stringify(event)` to all connected clients
- Does NOT send backlog to newly connected clients (backlog is via HTTP only)
- Handles abrupt client disconnections without crashing

### Ring Buffer

- Capacity: 500 events
- Shared across stdout, stderr, and future browser events

---

## src/index.ts (CLI entry)

Parses `--cmd` argument and starts the hub:

```
npx daibug dev --cmd "npm run dev"
```

On SIGINT / SIGTERM, calls `hub.stop()` then `process.exit(0)`.

---

## Definition of Done

Run `npm test` — all tests must pass.
Run `npm run test:coverage` — coverage must be ≥ 80% on all metrics.
Run `npm run typecheck` — zero TypeScript errors.
