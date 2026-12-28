// Each module instance owns its own channel state and restart-safe command receipt.
import { fleet, channelName } from "./fleet.mjs";
import { setTimeout as delay } from "node:timers/promises";
const channels = fleet.filter(
  (c) => c.multiplex && c.device === process.argv[2],
);
if (!channels.length) throw Error("Unknown virtual controller.");
const jobs = [];
for (const channel of channels) {
  const url = new URL("./gateway.mjs", import.meta.url);
  url.searchParams.set("channel", channelName(channel));
  jobs.push(
    import(url).catch((error) => {
      console.error("Receiver stopped", channelName(channel), error.message);
      process.exit(1);
    }),
  );
  await delay(1500);
}
await Promise.all(jobs);
