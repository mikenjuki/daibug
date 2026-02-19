import * as fs from "fs";
import * as path from "path";
import {
  DEFAULT_CONFIG,
  loadConfig,
  mergeConfig,
  parseConsoleFilter,
} from "./config";
import { createHub } from "./hub";
import { createMcpServer } from "./mcp-server";
import type { DaibugConfig } from "./types";

export interface ParsedCli extends Partial<DaibugConfig> {
  cmd?: string;
  mcp?: boolean;
  configPath?: string;
  noConfig?: boolean;
}

function parseCsv(input: string): string[] {
  return input
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseWatchNetwork(input: string): DaibugConfig["watch"][number] | null {
  const separatorIndex = input.indexOf(":");
  const urlPattern =
    separatorIndex === -1 ? input.trim() : input.slice(0, separatorIndex).trim();
  const statusSegment =
    separatorIndex === -1 ? "" : input.slice(separatorIndex + 1).trim();

  if (!urlPattern) return null;

  const statusCodes = parseCsv(statusSegment)
    .map((item) => Number.parseInt(item, 10))
    .filter((item) => !Number.isNaN(item));

  return {
    label: `watch ${urlPattern}`,
    source: "browser:network",
    urlPattern,
    ...(statusCodes.length > 0 ? { statusCodes } : {}),
  };
}

function loadConfigFromPath(configPath: string): DaibugConfig {
  const resolved = path.resolve(configPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Config file not found: ${resolved}`);
  }
  const raw = fs.readFileSync(resolved, "utf8");
  const parsed = JSON.parse(raw) as Partial<DaibugConfig>;
  return mergeConfig(DEFAULT_CONFIG, parsed);
}

export function parseCli(argv: string[]): ParsedCli {
  const parsed: ParsedCli = {};
  const watchRules: DaibugConfig["watch"] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === "--cmd") {
      parsed.cmd = argv[i + 1];
      i += 1;
      continue;
    }

    if (arg === "--mcp") {
      parsed.mcp = true;
      continue;
    }

    if (arg === "--console") {
      const value = argv[i + 1] ?? "";
      parsed.console = { include: parseConsoleFilter(value) };
      i += 1;
      continue;
    }

    if (arg === "--watch-network") {
      const value = argv[i + 1] ?? "";
      const watchRule = parseWatchNetwork(value);
      if (watchRule) watchRules.push(watchRule);
      i += 1;
      continue;
    }

    if (arg === "--redact") {
      const fields = parseCsv(argv[i + 1] ?? "");
      parsed.redact = {
        fields,
        urlPatterns: DEFAULT_CONFIG.redact.urlPatterns,
      };
      i += 1;
      continue;
    }

    if (arg === "--session-auto-start") {
      parsed.session = {
        autoStart: true,
        captureStorage: DEFAULT_CONFIG.session.captureStorage,
      };
      continue;
    }

    if (arg === "--config") {
      parsed.configPath = argv[i + 1];
      i += 1;
      continue;
    }

    if (arg === "--no-config") {
      parsed.noConfig = true;
      continue;
    }
  }

  if (watchRules.length > 0) {
    parsed.watch = watchRules;
  }

  return parsed;
}

function extractConfigOverrides(parsed: ParsedCli): Partial<DaibugConfig> {
  return {
    ...(parsed.console ? { console: parsed.console } : {}),
    ...(parsed.network ? { network: parsed.network } : {}),
    ...(parsed.watch ? { watch: parsed.watch } : {}),
    ...(parsed.redact ? { redact: parsed.redact } : {}),
    ...(parsed.hub ? { hub: parsed.hub } : {}),
    ...(parsed.session ? { session: parsed.session } : {}),
  };
}

export async function runCli(argv = process.argv.slice(2)): Promise<void> {
  const parsed = parseCli(argv);
  if (!parsed.cmd) {
    console.error('Usage: daibug dev --cmd "<command>" [options]');
    process.exit(1);
  }

  let baseConfig: DaibugConfig;
  try {
    if (parsed.noConfig) {
      baseConfig = DEFAULT_CONFIG;
    } else if (parsed.configPath) {
      baseConfig = loadConfigFromPath(parsed.configPath);
    } else {
      baseConfig = loadConfig();
    }
  } catch (error) {
    console.error("Failed to load config:", error);
    process.exit(1);
    return;
  }

  const finalConfig = mergeConfig(baseConfig, extractConfigOverrides(parsed));
  const hub = createHub({
    cmd: parsed.cmd,
    config: finalConfig,
    httpPort: finalConfig.hub.httpPort,
    wsPort: finalConfig.hub.wsPort,
  });
  const mcpServer = parsed.mcp ? createMcpServer(hub) : null;

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      if (mcpServer) await mcpServer.stop();
      await hub.stop();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });

  try {
    await hub.start();
    console.log(`daibug hub started - HTTP: ${hub.httpPort}, WS: ${hub.wsPort}`);
    if (mcpServer) {
      await mcpServer.start();
      console.log("daibug MCP server started");
    }
  } catch (error) {
    console.error("Failed to start hub:", error);
    process.exit(1);
  }
}

if (import.meta.main) {
  void runCli();
}
