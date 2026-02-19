# Daibug — Phase 3 Implementation Contract

## The Agent Bridge

This document tells the AI agent exactly what to build so the tests pass.
Do not change the tests. Change the implementation to match them.

---

## Before You Write a Single Line of Code

Read these files in full:

- `docs/PROJECT_INTELLIGENCE.md`
- `docs/ROADMAP.md`
- `progress.md`
- `summary.md`

Phase 1 (Hub) and Phase 2 (Extension) are complete. 87 + 49 non-E2E tests pass. Do not touch any existing `src/` files, test files, or extension files unless this contract explicitly requires it.

---

## The Rule

Tests are already written. Run them first:

```bash
bun test tests/phase3/
```

Every test will fail. Your job is to make them all pass by building the implementation. Never modify a test file to make it pass — fix the implementation.

---

## What Phase 3 Is

Phase 3 adds an MCP (Model Context Protocol) server to the Hub. Claude Code, Gemini CLI, or any MCP-compatible agent connects to Daibug as a tool provider and gets read/write access to the live browser session.

The Hub already has two interfaces:

- HTTP on `127.0.0.1:5000`
- WebSocket on `127.0.0.1:4999`

Phase 3 adds a third: an MCP server exposed over **stdio**, which is how Claude Code and other CLI agents communicate with MCP servers.

---

## New Files to Create

```
daibug/
├── src/
│   ├── mcp-server.ts         ← MCP server: wires tools to the Hub instance
│   └── mcp-tools.ts          ← Tool definitions, input schemas, and handlers
└── tests/
    └── phase3/
        ├── mcp-tools.test.ts
        ├── mcp-server.test.ts
        ├── mcp-evaluate.test.ts
        └── mcp-integration.test.ts   ← requires running Hub + mock extension
```

You will also need to modify:

- `src/hub.ts` — add `evaluateInBrowser()` method and interaction replay buffer
- `src/hub.ts` — add `getNetworkLog()` cursor-based method
- `src/types.ts` — add `McpServerOptions`, `EvaluateRequest`, `EvaluateResponse` types
- `src/index.ts` — add `--mcp` flag to start the MCP server alongside the Hub
- `package.json` — add `@modelcontextprotocol/sdk` dependency

---

## Dependency

Install the official MCP SDK:

```bash
bun add @modelcontextprotocol/sdk
```

Do not implement the MCP protocol from scratch. Use the SDK.

---

## MCP Protocol Basics

MCP uses JSON-RPC 2.0 over stdio. The server reads newline-delimited JSON from stdin, writes newline-delimited JSON to stdout.

```json
// Client lists tools
{ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} }

// Server responds
{ "jsonrpc": "2.0", "id": 1, "result": { "tools": [ ...tool definitions... ] } }

// Client calls a tool
{ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "get_events", "arguments": { "limit": 10 } } }

// Server responds
{ "jsonrpc": "2.0", "id": 2, "result": { "content": [{ "type": "text", "text": "[ ...events... ]" }] } }
```

All tool results must be returned as `content` arrays with `{ "type": "text", "text": string }` blocks. Serialize objects as JSON strings.

---

## src/mcp-tools.ts

Export a single factory function:

```typescript
export function createMcpTools(hub: HubInstance): McpTool[];
```

Each tool is an object with:

- `name: string`
- `description: string`
- `inputSchema: JSONSchema`
- `handler(args: unknown): Promise<McpToolResult>`

### Tool: `get_events`

Returns events from the ring buffer.

Input schema:

```typescript
{
  limit?: number;   // default 50, max 500, clamp silently (never error on out-of-range)
  source?: string;  // filter by EventSource — invalid value returns empty array, not error
  level?: string;   // filter by EventLevel — invalid value returns empty array, not error
  since?: number;   // Unix ms — only events with ts > since
}
```

Returns: JSON-serialized `DaibugEvent[]` as a text content block.

Logic:

1. Call `hub.getEvents()` (synchronous)
2. Apply filters in order: source → level → since → limit (take last N after filtering)
3. Return `JSON.stringify(filteredEvents, null, 2)`

---

### Tool: `get_network_log`

Returns network events since the last call. Stateful — advances a cursor per MCP session.

Input schema:

```typescript
{
  include_successful?: boolean;  // default true — include 2xx responses
  include_failed?: boolean;      // default true — include 4xx/5xx responses
}
```

Returns: JSON-serialized array of `browser:network` events since the cursor, then advances cursor to now.

Logic:

1. Filter `hub.getEvents()` to `source === 'browser:network'`
2. Return only those with `ts > cursor`
3. Update cursor to `Date.now()`
4. Apply `include_successful` / `include_failed` filters based on `payload.status`
   - successful: status 100–399
   - failed: status 400+

The cursor is per-tool-instance (module level in `mcp-tools.ts`), not per-call.

---

### Tool: `snapshot_dom`

Triggers an on-demand DOM snapshot from the extension and returns the result.

Input schema:

```typescript
{
  selector?: string;  // CSS selector to scope snapshot — default is full document
}
```

Returns: Serialized DOM tree as text, or error message if no extension is connected or timeout occurs.

Logic:

1. Send `{ type: 'command', command: 'snapshot_dom', selector }` via `hub.broadcastCommand()`
2. Wait for a `browser:dom` event to appear in the event log (poll every 50ms)
3. Timeout after 3000ms — return `{ error: 'DOM snapshot timed out — is the extension connected?' }`
4. Return the `payload` of the first `browser:dom` event received after the command was sent

---

### Tool: `get_component_state`

Triggers a React component tree capture from the extension.

Input schema:

```typescript
{
  component_name?: string;  // filter to subtree containing this component name
}
```

Returns: Serialized React component tree as text, or error if no React detected or timeout.

Logic:

1. Send `{ type: 'command', command: 'get_component_state', componentName }` via `hub.broadcastCommand()`
2. Wait for a `browser:dom` event with `payload.type === 'react_tree'` (poll every 50ms)
3. Timeout after 3000ms — return `{ error: 'Component state capture timed out — is React DevTools hook available?' }`
4. Return `payload`

---

### Tool: `evaluate_in_browser`

Evaluates a JavaScript expression in the page context and returns the result.

Input schema:

```typescript
{
  expression: string;  // required — JS expression to evaluate
  timeout?: number;    // ms to wait for result, default 3000, max 10000
}
```

Returns: Stringified result of the expression, or error object.

Logic:

1. Validate `expression` is a non-empty string — return error if not
2. Generate a unique `evaluationId` (`eval_${Date.now()}_${seq}`)
3. Send `{ type: 'command', command: 'evaluate', expression, evaluationId }` via `hub.broadcastCommand()`
4. Wait for a `browser:dom` event with `payload.evaluationId === evaluationId` (poll every 50ms)
5. Timeout after `min(timeout, 10000)`ms
6. Return `payload.result` on success, `payload.error` on failure

**Sandboxing rules (enforced in the command, not the extension):**

- Reject expressions containing `fetch(` targeting non-localhost URLs
- Reject expressions containing `XMLHttpRequest` targeting non-localhost
- Reject expressions accessing `process.env` — this is Hub-side; the browser doesn't have it anyway, but still reject
- Everything else is allowed — the agent can freely query DOM, localStorage, component state, etc.

---

### Tool: `replay_interactions`

Returns a record of recent user interactions captured by the extension.

Input schema:

```typescript
{
  limit?: number;  // default 50, max 200
}
```

Returns: JSON-serialized array of interaction events from the replay buffer.

Logic:

1. Call `hub.getInteractions(limit)` — this is a new method you add to the Hub
2. Interactions are stored in a separate ring buffer (capacity 200) in the Hub
3. Each interaction event has shape:

```typescript
{
  id: string;
  ts: number;
  type: 'click' | 'input' | 'scroll' | 'navigation' | 'keydown';
  target?: string;   // CSS selector of the element
  value?: string;    // for input events
  url?: string;      // for navigation events
  x?: number;        // for click/scroll
  y?: number;
}
```

4. The extension sends these as WebSocket messages with `source: 'browser:interaction'`
5. The Hub stores them in the interactions buffer, NOT the main event ring buffer

---

### Tool: `clear_events`

Clears the main event ring buffer.

Input schema:

```typescript
{
} // no arguments
```

Returns: `{ cleared: true, timestamp: number }` where timestamp is when the clear happened.

Logic:

1. Call `hub.clearEvents()` — this is a new method you add to Hub that calls `ringBuffer.clear()`
2. Return confirmation object

---

## src/mcp-server.ts

Export a factory function:

```typescript
export function createMcpServer(
  hub: HubInstance,
  options?: McpServerOptions,
): McpServer;
```

Where `McpServer` has:

- `start(): Promise<void>` — connects to stdio, begins processing messages
- `stop(): Promise<void>` — closes the server

Behavior:

- Uses `@modelcontextprotocol/sdk` `Server` class with stdio transport
- Registers all 7 tools from `createMcpTools(hub)`
- Server name: `"daibug"`, version: read from `package.json`
- On `tools/list`: returns all 7 tool definitions
- On `tools/call`: routes to correct handler, wraps result in MCP content block format
- On unknown method: returns JSON-RPC error `-32601` (method not found)
- Errors from tool handlers: returned as MCP error content blocks, not process crashes

---

## Hub Extensions Required

Add these methods to the `HubInstance` interface and `createHub` implementation:

### `hub.broadcastCommand(command: HubCommand): void`

Already exists from Phase 2. Verify it broadcasts to all connected WebSocket clients.

### `hub.clearEvents(): void`

Calls `ringBuffer.clear()`. No return value.

### `hub.getInteractions(limit?: number): InteractionEvent[]`

Returns last `limit` items from the interactions ring buffer (capacity 200).

### `hub.onBrowserEvent(handler: (event: DaibugEvent) => void): () => void`

Registers a listener that fires every time a new event is added to the ring buffer. Returns an unsubscribe function. Used by tool handlers that need to wait for specific events.

---

## src/index.ts Changes

Add `--mcp` flag:

```
npx daibug dev --cmd "npm run dev" --mcp
```

When `--mcp` is present:

1. Start the Hub normally
2. Also start the MCP server (stdio)
3. On SIGINT/SIGTERM: stop both Hub and MCP server before `process.exit(0)`

---

## Definition of Done

```bash
bun test tests/phase3/
```

All tests pass.

```bash
bun test
```

All Phase 1 + Phase 2 + Phase 3 non-E2E tests pass (136 + new phase 3 count).

```bash
bun run typecheck
```

Zero TypeScript errors. Zero `any` types in production code.

### Quality Gates (from Roadmap)

- [ ] Claude Code connects to daibug as an MCP server
- [ ] All 7 tools are discoverable via `tools/list`
- [ ] `get_events` returns events from a real browser session
- [ ] `evaluate_in_browser` result returned within 500ms (under normal conditions)
- [ ] Agent can observe a console error, trace it to a component via `get_component_state`, identify file and line
- [ ] End-to-end test: deliberate bug introduced → agent identifies root cause without human input
- [ ] All tests pass

---

## Constraints

- TypeScript throughout. Zero `any` in production code.
- Runtime: Bun.
- Use `@modelcontextprotocol/sdk` — do not hand-roll MCP protocol.
- MCP server must not crash the process on tool errors — return error content blocks instead.
- `evaluate_in_browser` sandboxing is enforced server-side before sending to extension.
- All Hub methods remain synchronous where they were synchronous. `onBrowserEvent` is the only new event-driven addition.
- Interactions buffer is separate from the main ring buffer. It does not count toward the 500-event cap.
