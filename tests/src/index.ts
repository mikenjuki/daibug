import { createHub } from "./hub";
import { createMcpServer } from "./mcp-server";

const args = process.argv.slice(2);
const cmdIndex = args.indexOf("--cmd");

if (cmdIndex === -1 || cmdIndex + 1 >= args.length) {
  console.error('Usage: daibug dev --cmd "<command>"');
  process.exit(1);
}

const cmd = args[cmdIndex + 1];
const useMcp = args.includes("--mcp");
const hub = createHub({ cmd });
const mcpServer = useMcp ? createMcpServer(hub) : null;

async function shutdown(): Promise<void> {
  if (mcpServer) await mcpServer.stop();
  await hub.stop();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

hub
  .start()
  .then(async () => {
    console.log(`daibug hub started — HTTP: ${hub.httpPort}, WS: ${hub.wsPort}`);
    if (mcpServer) {
      await mcpServer.start();
      console.log("daibug MCP server started");
    }
  })
  .catch((err: Error) => {
    console.error("Failed to start hub:", err);
    process.exit(1);
  });
