import { createHub } from "./hub";

const args = process.argv.slice(2);
const cmdIndex = args.indexOf("--cmd");

if (cmdIndex === -1 || cmdIndex + 1 >= args.length) {
  console.error('Usage: daibug dev --cmd "<command>"');
  process.exit(1);
}

const cmd = args[cmdIndex + 1];
const hub = createHub({ cmd });

async function shutdown(): Promise<void> {
  await hub.stop();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

hub
  .start()
  .then(() => {
    console.log("daibug hub started — HTTP: 5000, WS: 4999");
  })
  .catch((err: Error) => {
    console.error("Failed to start hub:", err);
    process.exit(1);
  });
