import path from "node:path";
import { createHub } from "./src/hub";
import { chromium, type BrowserContext } from "./playwright-shim";
import { createTestPageServer } from "./tests/helpers/test-page-server";

const EXT_PATH = path.join(process.cwd(), "extension");
const HEADLESS = process.env.DAIBUG_E2E_HEADED !== "1";

async function runOnce(iter: number) {
  const wsPort = 4850;
  const httpPort = 5850;
  const pagePort = 7850;

  const hub = createHub({
    cmd:
      process.platform === "win32"
        ? "ping -n 30 127.0.0.1 >nul"
        : "sleep 30",
    wsPort,
    httpPort,
  });
  await hub.start();
  const pageServer = await createTestPageServer(pagePort);

  console.log(
    `[iter ${iter}] resolved ports: http=${hub.httpPort} ws=${hub.wsPort}`,
  );

  let context: BrowserContext | undefined;
  try {
    context = await chromium.launchPersistentContext("", {
      channel: "chrome",
      headless: HEADLESS,
      args: [
        `--disable-extensions-except=${EXT_PATH}`,
        `--load-extension=${EXT_PATH}`,
        ...(HEADLESS ? ["--headless=new"] : []),
      ],
    });

    const page = await context.newPage();
    await page.goto(`http://localhost:${pagePort}`);

    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(100);
      const res = await fetch(`http://127.0.0.1:${httpPort}/status`);
      const status = (await res.json()) as { connectedClients: number };
      if (i === 4 || i === 9 || i === 19 || status.connectedClients > 0) {
        console.log(
          `[iter ${iter}] t=${(i + 1) * 100}ms connectedClients=${status.connectedClients}`,
        );
      }
      if (status.connectedClients > 0) {
        break;
      }
    }

    await page.close();
  } finally {
    await context?.close();
    pageServer.stop();
    await hub.stop();
  }
}

await runOnce(1);
await runOnce(2);
