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
  GetEventsResponse,
  EventSource,
  HubStatus,
} from "./types";

const URL_PATTERN = /https?:\/\//;

export function createHub(options: HubOptions): HubInstance {
  const httpPort = options.httpPort ?? 5000;
  const wsPort = options.wsPort ?? 4999;
  const buffer = createRingBuffer<DaibugEvent>(500);

  let child: ChildProcess | null = null;
  let httpServer: HttpServer | null = null;
  let wss: WebSocketServer | null = null;
  let started = false;
  let stopped = false;
  let _devServerRunning = false;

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
      // Browser extension sends DaibugEvent-like objects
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

      // Start HTTP server
      httpServer = createServer((req, res) => {
        handleRequest(req, res).catch(() => {
          if (!res.headersSent) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Internal error" }));
          }
        });
      });
      await new Promise<void>((resolve, reject) => {
        httpServer!.listen(httpPort, "127.0.0.1", () => resolve());
        httpServer!.on("error", reject);
      });

      // Start WebSocket server
      wss = new WebSocketServer({ host: "127.0.0.1", port: wsPort });
      wss.on("connection", (ws: WebSocket) => {
        ws.on("message", (data) => {
          handleWsMessage(data.toString());
        });
      });
      await new Promise<void>((resolve, reject) => {
        wss!.on("listening", () => resolve());
        wss!.on("error", reject);
      });
    },

    async stop(): Promise<void> {
      if (!started) {
        throw new Error("Hub not started. Call start() first.");
      }
      if (stopped) {
        return;
      }
      stopped = true;

      // Kill child process
      if (child && _devServerRunning) {
        await new Promise<void>((resolve) => {
          const forceKillTimer = setTimeout(() => {
            try {
              if (process.platform === "win32") {
                spawn("taskkill", ["/f", "/t", "/pid", String(child!.pid)], {
                  stdio: "ignore",
                });
              } else {
                child!.kill("SIGKILL");
              }
            } catch {
              /* already dead */
            }
            setTimeout(resolve, 100);
          }, 2000);

          child!.once("exit", () => {
            clearTimeout(forceKillTimer);
            resolve();
          });

          try {
            if (process.platform === "win32") {
              spawn("taskkill", ["/f", "/t", "/pid", String(child!.pid)], {
                stdio: "ignore",
              });
            } else {
              child!.kill("SIGTERM");
            }
          } catch {
            clearTimeout(forceKillTimer);
            resolve();
          }
        });
      }

      _devServerRunning = false;

      // Close WebSocket server
      if (wss) {
        const server = wss;
        await new Promise<void>((resolve) => {
          // ws.Server.close() waits for clients to disconnect. Explicitly close
          // and then force-terminate stragglers so stop() cannot hang.
          for (const client of server.clients) {
            try {
              client.close();
            } catch {
              /* ignore */
            }
          }

          const forceTerminateTimer = setTimeout(() => {
            for (const client of server.clients) {
              try {
                client.terminate();
              } catch {
                /* ignore */
              }
            }
          }, 300);

          server.close(() => {
            clearTimeout(forceTerminateTimer);
            resolve();
          });
        });
        wss = null;
      }

      // Close HTTP server
      if (httpServer) {
        await new Promise<void>((resolve) => {
          httpServer!.close(() => resolve());
        });
        httpServer = null;
      }
    },

    getEvents(): DaibugEvent[] {
      return buffer.toArray();
    },

    get isDevServerRunning(): boolean {
      return _devServerRunning;
    },
  };

  return instance;
}
