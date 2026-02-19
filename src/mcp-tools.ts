import type { HubInstance, DaibugEvent } from "./types";

export interface McpTool {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  handler(args: Record<string, unknown>): Promise<{ content: [{ type: "text"; text: string }] }>;
}

function textResult(data: unknown): { content: [{ type: "text"; text: string }] } {
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

// ─── Sandbox check for evaluate_in_browser ──────────────────────────────────

const FETCH_URL_RE = /fetch\s*\(\s*['"]([^'"]+)['"]/g;
const XHR_URL_RE = /\.open\s*\(\s*['"][^'"]*['"]\s*,\s*['"]([^'"]+)['"]/g;

function isLocalhostUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  } catch {
    return true; // relative URLs are fine
  }
}

function sandboxCheck(expression: string): string | null {
  for (const re of [FETCH_URL_RE, XHR_URL_RE]) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(expression)) !== null) {
      const url = match[1];
      if (!isLocalhostUrl(url)) {
        return "Sandbox violation: network requests to non-localhost URLs are not allowed";
      }
    }
  }
  return null;
}

// ─── Tool factory ───────────────────────────────────────────────────────────

export function createMcpTools(hub: HubInstance): McpTool[] {
  let networkCursor = 0;

  // ── get_events ──────────────────────────────────────────────────────────

  const getEvents: McpTool = {
    name: "get_events",
    description: "Retrieve recent events from the daibug event log with optional source, level, since, and limit filters",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", description: "Filter by event source" },
        level: { type: "string", description: "Filter by event level" },
        since: { type: "number", description: "Only events after this timestamp (ms)" },
        limit: { type: "number", description: "Max events to return (default 50, max 500)" },
      },
    },
    async handler(args) {
      let events = hub.getEvents();

      if (args.source) {
        events = events.filter((e) => e.source === args.source);
      }
      if (args.level) {
        events = events.filter((e) => e.level === args.level);
      }
      if (args.since != null) {
        const since = args.since as number;
        events = events.filter((e) => e.ts > since);
      }

      const limit = Math.min((args.limit as number) || 50, 500);
      events = events.slice(-limit);

      return textResult(events);
    },
  };

  // ── get_network_log ─────────────────────────────────────────────────────

  const getNetworkLog: McpTool = {
    name: "get_network_log",
    description: "Retrieve browser network events with cursor-based pagination and status filtering",
    inputSchema: {
      type: "object",
      properties: {
        include_successful: { type: "boolean", description: "Include 2xx responses (default true)" },
        include_failed: { type: "boolean", description: "Include 4xx/5xx responses (default true)" },
      },
    },
    async handler(args) {
      let events = hub.getEvents().filter((e) => e.source === "browser:network");

      // Cursor-based: only return events newer than last cursor
      if (networkCursor > 0) {
        events = events.filter((e) => e.ts > networkCursor);
      }

      const includeSuccessful = args.include_successful !== false;
      const includeFailed = args.include_failed !== false;

      events = events.filter((e) => {
        const status = e.payload.status as number | undefined;
        if (status == null) return true;
        const isSuccess = status >= 200 && status < 400;
        if (isSuccess && !includeSuccessful) return false;
        if (!isSuccess && !includeFailed) return false;
        return true;
      });

      // Advance cursor
      if (events.length > 0) {
        networkCursor = events[events.length - 1].ts;
      }

      return textResult(events);
    },
  };

  // ── snapshot_dom ────────────────────────────────────────────────────────

  const snapshotDom: McpTool = {
    name: "snapshot_dom",
    description: "Request a DOM snapshot from the connected browser extension, optionally scoped to a CSS selector",
    inputSchema: {
      type: "object",
      properties: {
        selector: { type: "string", description: "CSS selector to scope the snapshot" },
        timeout: { type: "number", description: "Timeout in ms (default 3000)" },
      },
    },
    async handler(args) {
      const timeout = Math.min((args.timeout as number) || 3000, 10000);
      const selector = args.selector as string | undefined;

      hub.broadcastCommand({
        type: "command",
        command: "snapshot_dom",
        ...(selector ? { selector } : {}),
      });

      return new Promise<ReturnType<typeof textResult>>((resolve) => {
        let settled = false;
        const unsubscribe = hub.onBrowserEvent((event: DaibugEvent) => {
          if (event.source === "browser:dom" && event.payload.type === "dom_snapshot" && !settled) {
            settled = true;
            unsubscribe();
            resolve(textResult(event.payload));
          }
        });

        setTimeout(() => {
          if (!settled) {
            settled = true;
            unsubscribe();
            resolve(textResult({ error: "Timeout waiting for DOM snapshot — no extension connected or responding" }));
          }
        }, timeout);
      });
    },
  };

  // ── get_component_state ─────────────────────────────────────────────────

  const getComponentState: McpTool = {
    name: "get_component_state",
    description: "Request React component tree from the connected browser extension",
    inputSchema: {
      type: "object",
      properties: {
        timeout: { type: "number", description: "Timeout in ms (default 3000)" },
      },
    },
    async handler(args) {
      const timeout = Math.min((args.timeout as number) || 3000, 10000);

      hub.broadcastCommand({ type: "command", command: "get_component_state" });

      return new Promise<ReturnType<typeof textResult>>((resolve) => {
        let settled = false;
        const unsubscribe = hub.onBrowserEvent((event: DaibugEvent) => {
          if (event.source === "browser:dom" && event.payload.type === "react_tree" && !settled) {
            settled = true;
            unsubscribe();
            resolve(textResult(event.payload));
          }
        });

        setTimeout(() => {
          if (!settled) {
            settled = true;
            unsubscribe();
            resolve(textResult({ error: "Timeout waiting for component state — no extension connected or responding" }));
          }
        }, timeout);
      });
    },
  };

  // ── evaluate_in_browser ─────────────────────────────────────────────────

  let evalCounter = 0;

  const evaluateInBrowser: McpTool = {
    name: "evaluate_in_browser",
    description: "Evaluate a JavaScript expression in the connected browser and return the result",
    inputSchema: {
      type: "object",
      properties: {
        expression: { type: "string", description: "JavaScript expression to evaluate" },
        timeout: { type: "number", description: "Timeout in ms (default 3000, max 10000)" },
      },
      required: ["expression"],
    },
    async handler(args) {
      const expression = args.expression as string | undefined;

      if (!expression) {
        return textResult({ error: "Expression is required" });
      }

      // Sandbox check
      const violation = sandboxCheck(expression);
      if (violation) {
        return textResult({ error: violation });
      }

      const timeout = Math.min((args.timeout as number) || 300, 10000);
      const evaluationId = `eval_${Date.now()}_${++evalCounter}`;

      hub.broadcastCommand({
        type: "command",
        command: "evaluate",
        evaluationId,
        expression,
      });

      return new Promise<ReturnType<typeof textResult>>((resolve) => {
        let settled = false;
        const unsubscribe = hub.onBrowserEvent((event: DaibugEvent) => {
          if (event.payload.evaluationId === evaluationId && !settled) {
            settled = true;
            unsubscribe();
            if (event.payload.error) {
              resolve(textResult({ error: event.payload.error }));
            } else {
              resolve(textResult({ result: event.payload.result }));
            }
          }
        });

        setTimeout(() => {
          if (!settled) {
            settled = true;
            unsubscribe();
            resolve(textResult({ error: "Timeout waiting for evaluation result" }));
          }
        }, timeout);
      });
    },
  };

  // ── replay_interactions ─────────────────────────────────────────────────

  const replayInteractions: McpTool = {
    name: "replay_interactions",
    description: "Retrieve recent user interactions (clicks, inputs, navigation) from the browser",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max interactions to return (default 50, max 200)" },
      },
    },
    async handler(args) {
      const limit = Math.min((args.limit as number) || 50, 200);
      return textResult(hub.getInteractions(limit));
    },
  };

  // ── clear_events ────────────────────────────────────────────────────────

  const clearEvents: McpTool = {
    name: "clear_events",
    description: "Clear all events from the daibug event buffer",
    inputSchema: {
      type: "object",
      properties: {},
    },
    async handler() {
      hub.clearEvents();
      return textResult({ cleared: true, timestamp: Date.now() });
    },
  };

  return [getEvents, getNetworkLog, snapshotDom, getComponentState, evaluateInBrowser, replayInteractions, clearEvents];
}
