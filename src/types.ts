/**
 * daibug/src/types.ts
 *
 * This file is the CONTRACT between the tests and the implementation.
 * Every exported type here MUST be satisfied by the production code.
 * Do not change this file — change the implementation to match it.
 */

// ─── Event Schema ────────────────────────────────────────────────────────────

export type EventSource =
  | "vite"
  | "next"
  | "devserver"
  | "browser:console"
  | "browser:network"
  | "browser:dom";

export type EventLevel = "info" | "warn" | "error" | "debug";

export interface DaibugEvent {
  /** Format: evt_{unix_ms}_{zero_padded_sequence}  e.g. evt_1708123456789_001 */
  id: string;
  /** Unix timestamp in milliseconds */
  ts: number;
  source: EventSource;
  level: EventLevel;
  /** Always a typed object — never a raw string */
  payload: Record<string, unknown>;
}

// ─── Ring Buffer ─────────────────────────────────────────────────────────────

export interface RingBuffer<T> {
  push(item: T): void;
  toArray(): T[];
  readonly size: number;
  readonly capacity: number;
  clear(): void;
}

// ─── Interaction Event ───────────────────────────────────────────────────────

export interface InteractionEvent {
  id: string;
  ts: number;
  type: string;
  target?: string;
  value?: string;
  url?: string;
  x?: number;
  y?: number;
}

// ─── Hub ─────────────────────────────────────────────────────────────────────

export interface HubOptions {
  /** Command to run the dev server e.g. "npm run dev" */
  cmd: string;
  /** WebSocket port — default 4999 */
  wsPort?: number;
  /** HTTP API port — default 5000 */
  httpPort?: number;
}

export interface HubInstance {
  /** Start the hub: spawn dev server + open WS + open HTTP */
  start(): Promise<void>;
  /** Graceful shutdown: close servers, kill child process */
  stop(): Promise<void>;
  /** Current event log snapshot */
  getEvents(): DaibugEvent[];
  /** True if the child dev server process is currently running */
  readonly isDevServerRunning: boolean;
  /** Actual HTTP port after start() resolves (may differ from requested port) */
  readonly httpPort: number;
  /** Actual WebSocket port after start() resolves (may differ from requested port) */
  readonly wsPort: number;
  /** Clear all events from the ring buffer */
  clearEvents(): void;
  /** Get recent user interactions */
  getInteractions(limit?: number): InteractionEvent[];
  /** Register a listener for browser events; returns unsubscribe function */
  onBrowserEvent(handler: (event: DaibugEvent) => void): () => void;
  /** Broadcast a command to all connected WebSocket clients */
  broadcastCommand(command: Record<string, unknown>): void;
}

// ─── HTTP API Response Shapes ─────────────────────────────────────────────────

export interface GetEventsResponse {
  events: DaibugEvent[];
  total: number;
}

export interface HubStatus {
  connectedClients: number;
  isDevServerRunning: boolean;
  detectedFramework: EventSource | null;
}

export interface HubCommand {
  command: "snapshot_dom" | "capture_react";
}

export interface HubPorts {
  httpPort: number;
  wsPort: number;
}
