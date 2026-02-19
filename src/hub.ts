import { spawn, type ChildProcess } from "child_process";
import {
  createServer,
  type Server as HttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "http";
import { WebSocketServer, type WebSocket } from "ws";
import { createEvent } from "./event";
import { createRingBuffer } from "./ring-buffer";
import { createDetector, detectFramework } from "./detector";
import type {
  HubOptions,
  HubInstance,
  DaibugEvent,
  InteractionEvent,
  GetEventsResponse,
  EventSource,
  HubStatus,
  HubPorts,
} from "./types";

const URL_PATTERN = /https?:\/\//;
const SERVER_CLOSE_TIMEOUT_MS = 1500;
const CHILD_STOP_TIMEOUT_MS = 1500;
const START_DRAIN_POLL_MS = 25;
const START_DRAIN_MAX_MS = 700;
const REBIND_ATTEMPTS_PER_PORT = 5;
const REBIND_DELAY_MS = 120;

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function bindHttpPort(
  buildServer: () => HttpServer,
  startPort: number,
): Promise<{ server: HttpServer; port: number }> {
  let port = startPort;
  while (port <= 65535) {
    for (let attempt = 0; attempt < REBIND_ATTEMPTS_PER_PORT; attempt++) {
      const server = buildServer();
      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (err: Error) => {
            server.off("listening", onListening);
            reject(err);
          };
          const onListening = () => {
            server.off("error", onError);
            resolve();
          };
          server.once("error", onError);
          server.once("listening", onListening);
          server.listen(port, "127.0.0.1");
        });
        return { server, port };
      } catch (err: unknown) {
        try {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        } catch {
          /* ignore */
        }

        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EADDRINUSE") {
          throw err;
        }

        if (attempt < REBIND_ATTEMPTS_PER_PORT - 1) {
          await waitMs(REBIND_DELAY_MS);
          continue;
        }
      }
    }

    port++;
  }
  throw new Error(`Failed to bind HTTP server starting from port ${startPort}`);
}

async function bindWsPort(
  startPort: number,
  skipPorts: Set<number>,
  onConnection: (ws: WebSocket) => void,
): Promise<{ wss: WebSocketServer; port: number }> {
  let port = startPort;
  while (port <= 65535) {
    if (skipPorts.has(port)) {
      port++;
      continue;
    }
    for (let attempt = 0; attempt < REBIND_ATTEMPTS_PER_PORT; attempt++) {
      try {
        const wss = await new Promise<WebSocketServer>((resolve, reject) => {
          let settled = false;
          const server = new WebSocketServer(
            { host: "127.0.0.1", port },
            () => {
              if (settled) return;
              settled = true;
              server.off("error", onError);
              resolve(server);
            },
          );
          const onError = (err: Error) => {
            if (settled) return;
            settled = true;
            reject(err);
          };
          server.once("error", onError);
          server.on("connection", onConnection);
        });
        return { wss, port };
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EADDRINUSE") {
          throw err;
        }

        if (attempt < REBIND_ATTEMPTS_PER_PORT - 1) {
          await waitMs(REBIND_DELAY_MS);
          continue;
        }
      }
    }
    port++;
  }
  throw new Error(`Failed to bind WS server starting from port ${startPort}`);
}

export function createHub(options: HubOptions): HubInstance {
  const requestedHttpPort = options.httpPort ?? 5000;
  const requestedWsPort = options.wsPort ?? 4999;
  const buffer = createRingBuffer<DaibugEvent>(500);
  const interactions = createRingBuffer<InteractionEvent>(200);
  const eventListeners: Array<(event: DaibugEvent) => void> = [];
  let interactionSeq = 0;

  let child: ChildProcess | null = null;
  let httpServer: HttpServer | null = null;
  let wss: WebSocketServer | null = null;
  let started = false;
  let stopped = false;
  let _devServerRunning = false;
  let resolvedHttpPort = requestedHttpPort;
  let resolvedWsPort = requestedWsPort;

  // Source detection
  const detector = createDetector();
  const cmdHint = detectFramework(options.cmd);
  if (cmdHint) {
    detector.setLocked(cmdHint);
  }

  function getDetectedFramework(): EventSource | null {
    return detector.lockedSource;
  }

  /**
   * Classify a line of dev server output.
   *
   * Uses the stateful detector which locks once a framework is identified.
   * When the detector returns "devserver" (no match, no lock):
   *   - If the line contains a URL, it's a real dev server → lock "devserver"
   *   - Otherwise, fall back to "vite" for backward compatibility with Phase 1
   */
  function classifyLine(line: string): EventSource {
    const result = detector.classifyOutput(line);
    if (result !== "devserver") return result;

    // detector returned "devserver" — check if locked to a known source
    if (detector.lockedSource && detector.lockedSource !== "devserver") {
      return detector.lockedSource;
    }

    // Already locked to "devserver" from a previous URL line
    if (detector.lockedSource === "devserver") {
      return "devserver";
    }

    // No lock — check if this line looks like real dev server output
    if (URL_PATTERN.test(line)) {
      detector.setLocked("devserver");
      return "devserver";
    }

    // Truly generic output — backward compat with Phase 1
    return "vite";
  }

  function addEvent(event: DaibugEvent): void {
    buffer.push(event);
    if (wss) {
      const msg = JSON.stringify(event);
      for (const client of wss.clients) {
        if (client.readyState === 1) {
          client.send(msg);
        }
      }
    }
    for (const listener of eventListeners) {
      try {
        listener(event);
      } catch {
        /* listener errors should not crash the hub */
      }
    }
  }

  function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => resolve(Buffer.concat(chunks).toString()));
      req.on("error", reject);
    });
  }

  async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);

    if (url.pathname === "/events") {
      if (req.method !== "GET") {
        res.writeHead(405, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }

      let events = buffer.toArray();

      const sourceFilter = url.searchParams.get("source");
      if (sourceFilter) {
        events = events.filter((e) => e.source === sourceFilter);
      }

      const levelFilter = url.searchParams.get("level");
      if (levelFilter) {
        events = events.filter((e) => e.level === levelFilter);
      }

      const limit = url.searchParams.get("limit");
      if (limit) {
        const n = parseInt(limit, 10);
        if (!isNaN(n) && n > 0) {
          events = events.slice(-n);
        }
      }

      const body: GetEventsResponse = { events, total: events.length };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
      return;
    }

    if (url.pathname === "/status") {
      if (req.method !== "GET") {
        res.writeHead(405, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }

      const status: HubStatus = {
        connectedClients: wss ? wss.clients.size : 0,
        isDevServerRunning: _devServerRunning,
        detectedFramework: getDetectedFramework(),
      };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(status));
      return;
    }

    if (url.pathname === "/ports") {
      if (req.method !== "GET") {
        res.writeHead(405, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }

      const ports: HubPorts = {
        httpPort: resolvedHttpPort,
        wsPort: resolvedWsPort,
      };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(ports));
      return;
    }

    if (url.pathname === "/command") {
      if (req.method !== "POST") {
        res.writeHead(405, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }

      try {
        const body = await readBody(req);
        const parsed = JSON.parse(body);
        const command = parsed.command;

        if (command !== "snapshot_dom" && command !== "capture_react") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid command" }));
          return;
        }

        // Broadcast command to all connected WS clients
        if (wss) {
          const msg = JSON.stringify({ type: "command", command });
          for (const client of wss.clients) {
            if (client.readyState === 1) {
              client.send(msg);
            }
          }
        }

        res.writeHead(202, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ accepted: true }));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid JSON" }));
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  }

  function handleWsMessage(data: string): void {
    try {
      const msg = JSON.parse(data);

      if (msg.type === "browser_event" && msg.source && msg.level && msg.payload) {
        const event = createEvent(msg.source, msg.level, msg.payload);
        addEvent(event);
        return;
      }

      if (msg.type === "browser_interaction") {
        interactionSeq++;
        const interaction: InteractionEvent = {
          id: `int_${Date.now()}_${String(interactionSeq).padStart(3, "0")}`,
          ts: Date.now(),
          type: msg.interactionType ?? "unknown",
          ...(msg.target != null ? { target: msg.target } : {}),
          ...(msg.value != null ? { value: msg.value } : {}),
          ...(msg.url != null ? { url: msg.url } : {}),
          ...(msg.x != null ? { x: msg.x } : {}),
          ...(msg.y != null ? { y: msg.y } : {}),
        };
        interactions.push(interaction);
        return;
      }

      // Old format: { source, level, payload } without type field
      if (
        msg.source &&
        msg.level &&
        msg.payload &&
        typeof msg.payload === "object"
      ) {
        const event = createEvent(msg.source, msg.level, msg.payload);
        addEvent(event);
      }
    } catch {
      // Ignore malformed messages
    }
  }

  const instance: HubInstance = {
    async start(): Promise<void> {
      if (started && !stopped) {
        throw new Error("Hub already started. Call stop() first.");
      }

      started = true;
      stopped = false;

      const buildHttpServer = () =>
        createServer((req, res) => {
          handleRequest(req, res).catch(() => {
            if (!res.headersSent) {
              res.writeHead(500, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: "Internal error" }));
            }
          });
        });

      // Start HTTP first so /status and /events are available before child output.
      const httpResult = await bindHttpPort(buildHttpServer, requestedHttpPort);
      httpServer = httpResult.server;
      resolvedHttpPort = httpResult.port;

      // Then start WebSocket server, skipping the HTTP port to avoid collisions.
      const wsResult = await bindWsPort(
        requestedWsPort,
        new Set([resolvedHttpPort]),
        (ws: WebSocket) => {
          ws.on("message", (data) => {
            handleWsMessage(data.toString());
          });
        },
      );
      wss = wsResult.wss;
      resolvedWsPort = wsResult.port;

      // Spawn child process after listeners are live to avoid startup races.
      child = spawn(options.cmd, {
        shell: true,
        stdio: ["inherit", "pipe", "pipe"],
      });
      _devServerRunning = true;

      child.stdout?.on("data", (data: Buffer) => {
        const message = data.toString().trim();
        if (message) {
          const source = classifyLine(message);
          addEvent(createEvent(source, "info", { message }));
        }
      });

      child.stderr?.on("data", (data: Buffer) => {
        const message = data.toString().trim();
        if (message) {
          const source = classifyLine(message);
          addEvent(createEvent(source, "warn", { message }));
        }
      });

      child.on("error", (err: Error) => {
        _devServerRunning = false;
        const source = getDetectedFramework() ?? "devserver";
        addEvent(
          createEvent(source, "error", { message: err.message, exitCode: 1 }),
        );
      });

      child.on("exit", (code: number | null) => {
        _devServerRunning = false;
        if (code !== null && code !== 0) {
          const source = getDetectedFramework() ?? "devserver";
          addEvent(createEvent(source, "error", { exitCode: code }));
        }
      });

      // Keep start() deterministic for existing tests that assert immediate
      // startup output is visible right after start() resolves.
      const drainStartedAt = Date.now();
      while (Date.now() - drainStartedAt < START_DRAIN_MAX_MS) {
        const hasStartupOutput = buffer
          .toArray()
          .some((e) => typeof e.payload.message === "string");
        if (hasStartupOutput) break;
        await waitMs(START_DRAIN_POLL_MS);
      }
    },

    async stop(): Promise<void> {
      if (!started) {
        throw new Error("Hub not started. Call start() first.");
      }
      if (stopped) {
        return;
      }
      stopped = true;

      // 1) Close WS server first with a bounded wait.
      if (wss) {
        const server = wss;
        wss = null;
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(() => {
            finish();
          }, SERVER_CLOSE_TIMEOUT_MS);

          for (const client of server.clients) {
            try {
              client.terminate();
            } catch {
              /* ignore */
            }
          }

          try {
            server.close(() => finish());
          } catch {
            finish();
          }
        });
      }

      // 2) Close HTTP server with a bounded wait.
      if (httpServer) {
        const server = httpServer;
        httpServer = null;
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(() => {
            finish();
          }, SERVER_CLOSE_TIMEOUT_MS);

          try {
            server.close(() => finish());
          } catch {
            finish();
          }
        });
      }

      // 3) Stop child process.
      if (child) {
        const proc = child;
        child = null;

        if (_devServerRunning && proc.exitCode === null) {
          await new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(() => {
              try {
                if (process.platform === "win32") {
                  spawn("taskkill", ["/f", "/t", "/pid", String(proc.pid)], {
                    stdio: "ignore",
                  });
                } else {
                  proc.kill("SIGKILL");
                }
              } catch {
                /* already dead */
              }
              finish();
            }, CHILD_STOP_TIMEOUT_MS);

            proc.once("exit", () => {
              finish();
            });

            try {
              if (process.platform === "win32") {
                spawn("taskkill", ["/f", "/t", "/pid", String(proc.pid)], {
                  stdio: "ignore",
                });
              } else {
                proc.kill("SIGTERM");
              }
            } catch {
              finish();
            }

            if (proc.exitCode !== null) {
              finish();
            }
          });
        }
      }

      _devServerRunning = false;
    },

    getEvents(): DaibugEvent[] {
      return buffer.toArray();
    },

    get isDevServerRunning(): boolean {
      return _devServerRunning;
    },

    get httpPort(): number {
      return resolvedHttpPort;
    },

    get wsPort(): number {
      return resolvedWsPort;
    },

    clearEvents(): void {
      buffer.clear();
    },

    getInteractions(limit?: number): InteractionEvent[] {
      const all = interactions.toArray();
      if (limit != null && limit < all.length) {
        return all.slice(-limit);
      }
      return all;
    },

    onBrowserEvent(handler: (event: DaibugEvent) => void): () => void {
      eventListeners.push(handler);

      // Replay currently buffered events so late subscribers can still observe
      // startup output that arrived just before registration.
      for (const event of buffer.toArray()) {
        try {
          handler(event);
        } catch {
          /* listener errors should not crash the hub */
        }
      }

      return () => {
        const idx = eventListeners.indexOf(handler);
        if (idx !== -1) eventListeners.splice(idx, 1);
      };
    },

    broadcastCommand(command: Record<string, unknown>): void {
      if (!wss) return;
      const msg = JSON.stringify(command);
      for (const client of wss.clients) {
        if (client.readyState === 1) {
          client.send(msg);
        }
      }
    },
  };

  return instance;
}
