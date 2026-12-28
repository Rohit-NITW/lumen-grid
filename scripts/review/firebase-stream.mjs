// Firebase REST sends an initial value, updates and quiet-channel keep-alives through one authenticated connection.
import { setTimeout as delay } from "node:timers/promises";
export function watchReviewValue(url, token) {
  let controller, stopped = false, snapshot;
  async function listen() {
    let failures = 0;
    while (!stopped) {
      controller = new AbortController();
      let timeout;
      function deadline(ms) {
        clearTimeout(timeout);
        timeout = setTimeout(() => controller.abort(), ms);
      }
      try {
        const target = new URL(url);
        target.searchParams.set("auth", token);
        deadline(10000);
        const response = await fetch(target, {headers:{Accept:"text/event-stream"},signal:controller.signal});
        if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) {
          await response.body?.cancel();
          throw Error("Subscription unavailable");
        }
        let buffer = "";
        const decoder = new TextDecoder();
        for await (const chunk of response.body) {
          deadline(75000);
          buffer += decoder.decode(chunk, {stream:true}).replaceAll("\r", "");
          let end;
          while ((end=buffer.indexOf("\n\n")) >= 0) {
            const packet = buffer.slice(0,end);
            buffer = buffer.slice(end+2);
            const kind = packet.match(/^event:\s*(.+)$/m)?.[1];
            if (!kind || kind === "keep-alive") continue;
            if (kind !== "put") throw Error("Request a complete snapshot");
            const record = JSON.parse(packet.match(/^data:\s*(.+)$/m)?.[1] ?? "null");
            // On nested writes or patch events, resubscribe for a full server snapshot.
            if (!record || record.path !== "/") throw Error("Request a complete snapshot");
            snapshot = record.data;
            failures = 0;
          }
        }
      } catch {
        // The pending waveform remains on disk/in the RTDB until its exact batch is acknowledged.
      } finally {
        clearTimeout(timeout);
        controller.abort();
        snapshot = undefined;
      }
      if (!stopped) await delay(Math.min(16000, 800 * 2**Math.min(++failures,5)) + Math.random()*700);
    }
  }
  void listen();
  return {
    get value() {return snapshot;},
    stop() {stopped=true; controller?.abort(); snapshot=undefined;},
  };
}
