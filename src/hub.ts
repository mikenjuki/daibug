import { spawn, type ChildProcess } from "child_process";
import {
  createServer,
  type Server as HttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "http";
import { WebSocketServer } from "ws";
import { createEvent } from "./event";
import { createRingBuffer } from "./ring-buffer";
import type {
  HubOptions,
  HubInstance,
  DaibugEvent,
  GetEventsResponse,
} from "./types";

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

  function handleRequest(req: IncomingMessage, res: ServerResponse): void {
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
    } else {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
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
          addEvent(createEvent("vite", "info", { message }));
        }
      });

      child.stderr?.on("data", (data: Buffer) => {
        const message = data.toString().trim();
        if (message) {
          addEvent(createEvent("vite", "warn", { message }));
        }
      });

      child.on("error", (err: Error) => {
        _devServerRunning = false;
        addEvent(
          createEvent("vite", "error", { message: err.message, exitCode: 1 }),
        );
      });

      child.on("exit", (code: number | null) => {
        _devServerRunning = false;
        if (code !== null && code !== 0) {
          addEvent(createEvent("vite", "error", { exitCode: code }));
        }
      });

      // Start HTTP server
      httpServer = createServer(handleRequest);
      await new Promise<void>((resolve, reject) => {
        httpServer!.listen(httpPort, "127.0.0.1", () => resolve());
        httpServer!.on("error", reject);
      });

      // Start WebSocket server
      wss = new WebSocketServer({ host: "127.0.0.1", port: wsPort });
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
        await new Promise<void>((resolve) => {
          wss!.close(() => resolve());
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
