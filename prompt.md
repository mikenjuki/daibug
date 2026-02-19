# Daibug — Phase 4 Implementation Contract

## Session Replay, Intelligence, Watch Rules & Capture Configuration

This document tells the AI agent exactly what to build so the tests pass.
Do not change the tests. Change the implementation to match them.

---

## Before You Write a Single Line of Code

Read these files in full:

- `docs/PROJECT_INTELLIGENCE.md`
- `docs/ROADMAP.md`
- `progress.md`
- `summary.md`
- `docs/issues.md`

Phases 1, 2, and 3 are complete. 213 tests passing. Zero open issues.
Do not touch any existing test files. Fix the implementation to match the tests.

---

## The Rule

Tests are already written in `tests/phase4/`. Run them first:

```bash
bun test tests/phase4/
```

Every test will fail. Your job is to make them all pass. Never modify a test file.

---

## What Phase 4 Is

Phase 4 closes every open question in the product. It has four distinct workstreams that must all ship together:

1. **Session Replay** — record, export, import, and diff debug sessions
2. **Watch Rules** — developer-specified filters that tell daibug what to pay attention to
3. **Console Capture Filtering** — developer control over which console levels are captured
4. **Configuration Layer** — `.daibugrc` project config file and CLI flags

These are not independent features. They are interconnected: watch rules live in the config file, console filters affect what gets recorded in sessions, and sessions capture the active watch rule set at the time of recording.

---

## New Files to Create

```
daibug/
├── src/
│   ├── config.ts           ← .daibugrc loader, validator, and defaults
│   ├── watch-rules.ts      ← WatchRule engine: matching, tagging, priority buffer
│   ├── session.ts          ← Session recorder, serializer, importer, differ
│   └── redactor.ts         ← Sensitive data redaction for events and payloads
├── tests/
│   └── phase4/
│       ├── phase4-replay.test.ts
│       ├── phase4-watch-rules.test.ts
│       ├── phase4-config.test.ts
│       └── phase4-integration.test.ts
```

You will also modify:

- `src/types.ts` — add new types (see below)
- `src/hub.ts` — integrate config, watch rules, session recorder, redactor
- `src/mcp-tools.ts` — add 7 new MCP tools
- `src/mcp-server.ts` — register new tools
- `src/index.ts` — add new CLI flags
- `extension/content.js` — add console level filtering, storage change monitoring, multi-tab tagging
- `package.json` — no new runtime dependencies (use only what's already installed)

---

## Part 1 — Session Replay

### The .daibug File Format

A `.daibug` file is a JSON file with this exact top-level structure:

```typescript
interface DaibugSession {
  version: "1.0";
  id: string; // session_{unix_ms}
  exportedAt: number; // Unix ms
  environment: SessionEnvironment;
  config: DaibugConfig; // active config at time of export
  events: DaibugEvent[]; // full event log at time of export
  interactions: InteractionEvent[]; // full interaction log
  watchedEvents: WatchedEvent[]; // events that matched watch rules
  storageSnapshots: StorageSnapshot[]; // localStorage snapshots at each navigation
  summary: SessionSummary; // computed at export time
}

interface SessionEnvironment {
  framework: string; // "next" | "vite" | "devserver" | "unknown"
  nodeVersion: string; // process.version
  platform: string; // process.platform
  daibugVersion: string; // from package.json
  cmd: string; // the command that was run
  startedAt: number; // Unix ms when hub started
}

interface SessionSummary {
  totalEvents: number;
  errorCount: number;
  warnCount: number;
  networkRequests: number;
  failedRequests: number; // 4xx + 5xx
  interactionCount: number;
  duration: number; // ms from first to last event
  topErrors: string[]; // up to 5 most frequent error messages
}

interface StorageSnapshot {
  ts: number;
  url: string;
  tabId?: number;
  localStorage: Record<string, string>;
  sessionStorage: Record<string, string>;
}
```

### src/session.ts

Export these functions:

```typescript
// Start recording — attaches to hub event stream
export function createSessionRecorder(
  hub: HubInstance,
  config: DaibugConfig,
): SessionRecorder;

export interface SessionRecorder {
  start(): void;
  stop(): void;
  export(filePath: string): Promise<void>; // writes .daibug JSON file
  exportToString(): string; // returns JSON string (for tests)
  getSnapshot(): DaibugSession; // current state without writing file
}

// Load a .daibug file from disk
export function importSession(filePath: string): Promise<DaibugSession>;

// Load from a JSON string (for tests)
export function importSessionFromString(json: string): DaibugSession;

// Compare two sessions — returns diff report
export function diffSessions(a: DaibugSession, b: DaibugSession): SessionDiff;

export interface SessionDiff {
  summary: {
    sessionA: string; // session ID
    sessionB: string;
    divergesAt?: number; // Unix ms of first divergence point, undefined if identical flow
    identical: boolean;
  };
  eventDiff: {
    onlyInA: DaibugEvent[];
    onlyInB: DaibugEvent[];
    different: Array<{ a: DaibugEvent; b: DaibugEvent; fields: string[] }>;
  };
  interactionDiff: {
    onlyInA: InteractionEvent[];
    onlyInB: InteractionEvent[];
    firstDivergence?: { indexA: number; indexB: number };
  };
  networkDiff: {
    endpointsOnlyInA: string[];
    endpointsOnlyInB: string[];
    statusDifferences: Array<{ url: string; statusA: number; statusB: number }>;
  };
  storageDiff: {
    keysOnlyInA: string[];
    keysOnlyInB: string[];
    valueDifferences: Array<{ key: string; valueA: string; valueB: string }>;
  };
}
```

### Session MCP Tools (add to mcp-tools.ts)

| Tool                  | Description                                            |
| --------------------- | ------------------------------------------------------ |
| `start_session`       | Begin recording a debug session                        |
| `stop_session`        | Stop recording and return session summary              |
| `export_session`      | Export current session to a .daibug file at given path |
| `import_session`      | Load a .daibug file and return its summary             |
| `diff_sessions`       | Compare two .daibug files and return the diff report   |
| `get_session_summary` | Return summary of the current in-progress session      |

#### `start_session`

Input: `{ label?: string }` — optional human label for this session
Returns: `{ sessionId: string, startedAt: number }`
Side effect: resets the event buffer (calls `hub.clearEvents()`) and starts a fresh recording

#### `stop_session`

Input: `{}`
Returns: `SessionSummary` JSON
Side effect: stops recording, session data is preserved for export

#### `export_session`

Input: `{ path: string }` — absolute or relative file path ending in `.daibug`
Returns: `{ path: string, sizeBytes: number, summary: SessionSummary }`
Error: if no active or completed session exists

#### `import_session`

Input: `{ path: string }`
Returns: `SessionSummary` plus top-level metadata (id, exportedAt, environment)
Error: if file not found or invalid format

#### `diff_sessions`

Input: `{ pathA: string, pathB: string }`
Returns: `SessionDiff` JSON
Error: if either file not found or invalid

#### `get_session_summary`

Input: `{}`
Returns: current `SessionSummary` for in-progress session, or last completed session

---

## Part 2 — Watch Rules

### What a Watch Rule Is

A watch rule is a named, persistent filter that tells daibug what to pay special attention to. When an event matches a watch rule, it is:

1. Tagged with `watched: true` and the rule's `label` in its payload
2. Stored in a dedicated `watchedEvents` buffer (capacity 200, separate from main ring buffer)
3. Never evicted from the watched buffer even if the main ring buffer overflows

```typescript
interface WatchRule {
  id: string; // rule_{timestamp}_{seq}
  label: string; // human name — "checkout failures", "auth errors"
  source?: EventSource; // if omitted, matches all sources
  conditions: WatchConditions;
  createdAt: number;
  active: boolean;
}

interface WatchConditions {
  // Network conditions
  statusCodes?: number[]; // e.g. [400, 401, 403, 404, 500, 502, 503]
  urlPattern?: string; // glob pattern: "/api/checkout*", "/api/auth/**"
  methods?: string[]; // ["GET", "POST", "PUT", "DELETE"]

  // Console conditions
  levels?: EventLevel[]; // ["error", "warn"]
  messageContains?: string; // substring match on payload.message

  // General
  payloadContains?: Record<string, unknown>; // partial match on payload fields
}
```

### src/watch-rules.ts

```typescript
export function createWatchRuleEngine(hub: HubInstance): WatchRuleEngine;

export interface WatchRuleEngine {
  addRule(rule: Omit<WatchRule, "id" | "createdAt" | "active">): WatchRule;
  removeRule(id: string): boolean;
  listRules(): WatchRule[];
  getWatchedEvents(limit?: number): WatchedEvent[];
  clearWatchedEvents(): void;
  // Called internally on every new event — do not call from tests
  evaluate(event: DaibugEvent): boolean; // returns true if any rule matched
}

export interface WatchedEvent {
  event: DaibugEvent;
  matchedRule: Pick<WatchRule, "id" | "label">;
  matchedAt: number;
}
```

### URL Pattern Matching Rules

- `*` matches any characters except `/`
- `**` matches any characters including `/`
- No external glob library — implement matching inline
- Case-insensitive URL matching
- Pattern is matched against the full path + query string

Examples:

- `/api/users` — exact match only
- `/api/users*` — matches `/api/users`, `/api/users/123`, `/api/users?page=2`
- `/api/**` — matches anything under `/api/`
- `**/checkout` — matches `/checkout`, `/shop/checkout`, `/v2/shop/checkout`

### Watch Rule MCP Tools (add to mcp-tools.ts)

| Tool                   | Description                               |
| ---------------------- | ----------------------------------------- |
| `add_watch_rule`       | Register a new watch rule                 |
| `remove_watch_rule`    | Remove a watch rule by ID                 |
| `list_watch_rules`     | List all active watch rules               |
| `get_watched_events`   | Return events that matched any watch rule |
| `clear_watched_events` | Clear the watched events buffer           |

#### `add_watch_rule`

Input:

```typescript
{
  label: string;                  // required
  source?: string;
  status_codes?: number[];
  url_pattern?: string;
  methods?: string[];
  levels?: string[];
  message_contains?: string;
}
```

Returns: the created `WatchRule` object as JSON
Validation: `label` is required. At least one condition field required. Invalid source/level values return error.

#### `remove_watch_rule`

Input: `{ id: string }`
Returns: `{ removed: true, id: string }` or error if not found

#### `list_watch_rules`

Input: `{}`
Returns: JSON array of all `WatchRule` objects

#### `get_watched_events`

Input: `{ limit?: number, rule_id?: string }` — limit defaults to 50, max 200
Returns: JSON array of `WatchedEvent` objects, newest first

#### `clear_watched_events`

Input: `{}`
Returns: `{ cleared: true, timestamp: number }`

---

## Part 3 — Console Capture Filtering

### The Problem

Right now the extension captures all console events regardless of level. A noisy app logging hundreds of `console.debug` calls per second floods the ring buffer. The developer should be able to say exactly which console levels they care about.

### Console Filter Configuration

Console filtering is specified in `.daibugrc` or via CLI flag and takes effect in the extension at capture time — events that don't match the filter are dropped before they ever reach the Hub.

The filter is a set of levels to **include**:

```typescript
type ConsoleLevel = "log" | "debug" | "warn" | "error" | "all";

interface ConsoleFilter {
  include: ConsoleLevel[]; // default: ['error', 'warn', 'log']
}
```

Presets (must be supported by name in config and CLI):

- `"all"` — captures everything: log, debug, warn, error, unhandled rejections, uncaught exceptions
- `"errors"` — captures only error and unhandledrejection and uncaughtexception
- `"errors-and-warnings"` — captures error and warn
- `"verbose"` — same as "all"
- Custom array: `["error", "warn", "log"]`

The Hub sends the active console filter to the extension via a WebSocket command when the extension connects and whenever the config changes:

```json
{
  "type": "command",
  "command": "set_console_filter",
  "include": ["error", "warn"]
}
```

The extension applies this filter in `content.js` before forwarding events to the Hub.

### New `EventLevel` values

Add to the `EventSource` enum (not EventLevel — these are sources):

- No changes to EventSource

Add to handling in extension:

- `unhandledrejection` — currently captured, now respects the filter (treated as `error` level)
- `uncaughtexception` — currently captured, now respects the filter (treated as `error` level)

---

## Part 4 — Configuration Layer

### src/config.ts

```typescript
export interface DaibugConfig {
  // Console capture
  console: {
    include: ConsoleLevel[]; // default: ['error', 'warn', 'log']
  };

  // Network capture
  network: {
    captureBody: boolean; // default: true — capture response bodies
    maxBodySize: number; // default: 51200 (50kb)
    ignore: string[]; // URL patterns to ignore entirely e.g. ["/__vite_hmr*", "/ws*"]
  };

  // Watch rules — loaded from config, merged with runtime rules
  watch: Array<{
    label: string;
    source?: string;
    statusCodes?: number[];
    urlPattern?: string;
    methods?: string[];
    levels?: string[];
    messageContains?: string;
  }>;

  // Redaction
  redact: {
    fields: string[]; // field names to redact: ["password", "token", "authorization", "cookie"]
    urlPatterns: string[]; // URL patterns whose bodies are fully redacted: ["/api/auth*"]
  };

  // Hub
  hub: {
    httpPort: number; // default: 5000
    wsPort: number; // default: 4999
  };

  // Session
  session: {
    autoStart: boolean; // default: false — start recording automatically on hub start
    captureStorage: boolean; // default: true — capture localStorage snapshots on navigation
  };
}

// Load config from .daibugrc in cwd, returns defaults if file not found
export function loadConfig(cwd?: string): DaibugConfig;

// Merge partial config with defaults — used for CLI flag overrides
export function mergeConfig(
  base: DaibugConfig,
  overrides: Partial<DaibugConfig>,
): DaibugConfig;

// Validate config — returns array of error strings, empty if valid
export function validateConfig(config: unknown): string[];

// The default config
export const DEFAULT_CONFIG: DaibugConfig;
```

### .daibugrc File Format

JSON file, placed in project root. All fields optional — missing fields use defaults:

```json
{
  "console": {
    "include": ["error", "warn"]
  },
  "network": {
    "ignore": ["/__vite_hmr*", "/ws*", "*.hot-update.*"]
  },
  "watch": [
    {
      "label": "auth failures",
      "statusCodes": [401, 403],
      "urlPattern": "/api/**"
    },
    {
      "label": "checkout errors",
      "statusCodes": [400, 500],
      "urlPattern": "/api/checkout*"
    }
  ],
  "redact": {
    "fields": ["password", "token", "authorization", "cookie", "x-api-key"],
    "urlPatterns": ["/api/auth*", "/api/login*"]
  },
  "session": {
    "autoStart": true,
    "captureStorage": true
  }
}
```

### CLI Flags (add to src/index.ts)

```
npx daibug dev --cmd "npm run dev" [options]

Options:
  --mcp                              Start MCP server alongside Hub
  --console all|errors|errors-and-warnings|verbose|"error,warn,log"
                                     Console capture filter (default: error,warn,log)
  --watch-network "<pattern>:<codes>" Add a network watch rule
                                     Example: --watch-network "/api/checkout*:400,500"
  --redact "<field1,field2>"         Comma-separated fields to redact
  --session-auto-start               Begin recording a session immediately on start
  --config <path>                    Path to .daibugrc file (default: ./.daibugrc)
  --no-config                        Ignore .daibugrc even if present
```

CLI flags override .daibugrc values. `--no-config` disables .daibugrc entirely.

---

## Part 5 — Sensitive Data Redaction

### src/redactor.ts

```typescript
export function createRedactor(config: DaibugConfig["redact"]): Redactor;

export interface Redactor {
  // Redact an event payload in-place — returns new object, never mutates
  redactEvent(event: DaibugEvent): DaibugEvent;
  // Redact a plain object — deep traversal
  redactObject(obj: Record<string, unknown>): Record<string, unknown>;
  // Check if a URL matches any redact URL pattern
  isRedactedUrl(url: string): boolean;
}
```

Redaction rules:

- Any payload field whose key matches a redact field (case-insensitive) has its value replaced with `"[REDACTED]"`
- Deep traversal — nested objects are also redacted
- URLs matching `redact.urlPatterns` have their entire `requestBody` and `responseBody` replaced with `"[REDACTED - sensitive endpoint]"`
- Redaction happens at ingestion time in the Hub — redacted data never enters the ring buffer
- Session exports apply redaction again as a second pass before writing the file

---

## Part 6 — Storage Monitoring

### localStorage Change Capture

The extension now passively monitors localStorage for changes and sends them as events.

New event source: `browser:storage` (add to `EventSource` enum in types.ts)

Payload shape:

```typescript
{
  type: 'set' | 'remove' | 'clear';
  key?: string;         // for set/remove
  value?: string;       // for set (after redaction)
  previousValue?: string; // for set, if value changed
  url: string;          // page URL where change occurred
  tabId?: number;
}
```

Implementation in `extension/content.js`:

- Wrap `localStorage.setItem`, `localStorage.removeItem`, `localStorage.clear`
- Each intercepted call sends a `browser:storage` event to the Hub
- Values are subject to redaction rules — if the key matches a redact field, value becomes `"[REDACTED]"`
- Storage monitoring respects a config flag `session.captureStorage` — if false, no storage events are sent

### Storage Snapshot on Navigation

When the page navigates (via `window.addEventListener('popstate')` and `window.addEventListener('beforeunload')`), the extension takes a full localStorage and sessionStorage snapshot and includes it in the session recorder's `storageSnapshots` array.

---

## Part 7 — Multi-Tab Support

This was an open question in the roadmap. Resolution: **capture all tabs with clear distinction**.

Every event from the extension now includes tab metadata in its payload:

```typescript
// Added to ALL browser events from extension
{
  tabId: number; // chrome.devtools.inspectedWindow.tabId
  tabUrl: string; // current URL of the tab
  tabTitle: string; // document.title
}
```

The Hub does not filter by tab — it receives events from all connected tabs. The agent can filter by `tabId` using `get_events`.

Add a new `GET /tabs` endpoint to the Hub HTTP API:

```json
{
  "tabs": [
    {
      "tabId": 1,
      "url": "http://localhost:3000",
      "title": "My App",
      "connectedAt": 1708123456789
    }
  ]
}
```

---

## Hub Extensions Required

Add to `HubInstance` interface and `createHub` implementation:

```typescript
// Watch rules
hub.getWatchRuleEngine(): WatchRuleEngine
hub.getWatchedEvents(limit?: number): WatchedEvent[]

// Session
hub.getSessionRecorder(): SessionRecorder | null
hub.startSession(label?: string): void
hub.stopSession(): SessionSummary
hub.exportSession(path: string): Promise<void>

// Config
hub.getConfig(): DaibugConfig

// Storage events — new WebSocket message type
// Extension sends: { type: "browser_storage", ... }
// Hub handles same as browser_event but with source: "browser:storage"

// Tabs
hub.getConnectedTabs(): TabInfo[]
```

Add `createHub` options:

```typescript
interface HubOptions {
  cmd: string;
  httpPort?: number;
  wsPort?: number;
  config?: DaibugConfig; // if not provided, loads from .daibugrc in cwd
  cwd?: string; // working directory for .daibugrc lookup
}
```

---

## New HTTP API Endpoints

| Method | Path            | Description                                            |
| ------ | --------------- | ------------------------------------------------------ |
| GET    | /tabs           | Returns connected tab list                             |
| GET    | /watch-rules    | Returns active watch rules                             |
| GET    | /watched-events | Returns watched events buffer                          |
| GET    | /config         | Returns active DaibugConfig                            |
| GET    | /session        | Returns current session summary or `{ active: false }` |

---

## Complete MCP Tool List After Phase 4

Phase 3 tools (unchanged): `get_events`, `get_network_log`, `snapshot_dom`, `get_component_state`, `evaluate_in_browser`, `replay_interactions`, `clear_events`

Phase 4 additions:

- Watch rules: `add_watch_rule`, `remove_watch_rule`, `list_watch_rules`, `get_watched_events`, `clear_watched_events`
- Session: `start_session`, `stop_session`, `export_session`, `import_session`, `diff_sessions`, `get_session_summary`

**Total: 18 MCP tools**

---

## TypeScript Types to Add to src/types.ts

```typescript
// Add to EventSource enum
'browser:storage'

// New interfaces
interface WatchRule { ... }          // see above
interface WatchConditions { ... }    // see above
interface WatchedEvent { ... }       // see above
interface DaibugSession { ... }      // see above
interface SessionEnvironment { ... } // see above
interface SessionSummary { ... }     // see above
interface SessionDiff { ... }        // see above
interface DaibugConfig { ... }       // see above
interface StorageSnapshot { ... }    // see above
interface TabInfo {
  tabId: number;
  url: string;
  title: string;
  connectedAt: number;
}

// ConsoleLevel type
type ConsoleLevel = 'log' | 'debug' | 'warn' | 'error' | 'all'
```

---

## Definition of Done

```bash
bun test tests/phase4/
```

All Phase 4 tests pass.

```bash
bun test
```

All Phase 1 + Phase 2 + Phase 3 + Phase 4 non-E2E tests pass.

```bash
bun run typecheck
```

Zero TypeScript errors. Zero `any` in production code.

### Quality Gates (from Roadmap)

- [ ] User interaction sequence captured and available via `replay_interactions` tool
- [ ] Debug session exported as `.daibug` file and re-imported correctly
- [ ] `diff_sessions` correctly identifies where two sessions diverge
- [ ] Agent can reconstruct the sequence of events that led to a specific error using session data
- [ ] Watch rules fire correctly for matching network events
- [ ] Console filter correctly drops events below the configured level
- [ ] `.daibugrc` is loaded automatically when present in project root
- [ ] Sensitive fields are redacted before entering the ring buffer
- [ ] localStorage changes appear as `browser:storage` events
- [ ] Multi-tab events are tagged with tabId and distinguishable in the event log
- [ ] All 18 MCP tools are discoverable and callable
- [ ] All tests pass

### Closing Open Questions from Roadmap

- **Port conflicts**: ✅ Resolved — auto-increment implemented in Phase 3
- **Multi-tab support**: ✅ Resolved in this phase — all tabs captured, tagged with tabId
- **Extension distribution**: Sideload only for Phase 4. Chrome Web Store is post-launch.
- **Framework agnostic**: React covered. Vue/Svelte deferred to post-launch.

---

## Constraints

- TypeScript throughout. Zero `any` in production code.
- Runtime: Bun.
- No new runtime dependencies — use only what is already in package.json.
- The `.daibug` file format is version-stamped at `"1.0"`. Future versions must be backward compatible with 1.0 readers.
- Redaction is irreversible — once an event is redacted, the original value is gone.
- Session export must work even if the session recorder was never explicitly started (exports whatever is in the current ring buffer).
- The `browser:storage` source must be added to the EventSource enum — the types.ts contract is the source of truth.
- Watch rules loaded from `.daibugrc` get IDs assigned at load time, same format as runtime-added rules.
- Console filter changes take effect immediately — the Hub sends a `set_console_filter` command to all connected extension clients when the filter changes.
