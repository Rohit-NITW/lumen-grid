// Push subscriptions are used only for dashboard monitoring. Command admission reads the current transport directly.
import { gatewayView } from "./coordinator.mjs";

export function monitorStreams(db, now = Date.now) {
  const entries = new Map();
  let connected = false;
  function close(entry) {
    for (const cancel of entry.cancel) cancel();
    entry.cancelAck?.();
  }
  function forget(c) {
    const address = c.device + "/" + c.relay,
      entry = entries.get(address);
    if (entry) close(entry);
    entries.delete(address);
  }
  function clear() {
    for (const entry of entries.values()) close(entry);
    entries.clear();
  }
  function connection(up) {
    connected = up;
    if (!up) clear();
  }
  function status(c) {
    const address = c.device + "/" + c.relay,
      base = "relayStage1/" + address;
    if (entries.get(address)?.retryAt <= now()) forget(c);
    if (connected && !entries.has(address)) {
      const entry = {
        health: null,
        command: null,
        ack: null,
        cancel: [],
        retryAt: Infinity,
      };
      entries.set(address, entry);
      function watch(p, update) {
        const ref = db.ref(p);
        const callback = (s) => {
          if (entries.get(address) === entry) update(s.val());
        };
        ref.on("value", callback, () => {
          entry.health = null;
          entry.command = null;
          entry.ack = null;
          entry.retryAt = now() + 15000;
        });
        return () => ref.off("value", callback);
      }
      entry.cancel.push(
        watch(base + "/health", (v) => {
          entry.health = v;
        }),
      );
      entry.cancel.push(
        watch(base + "/command", (v) => {
          entry.command = v;
          const ackPath =
            v &&
            ["TEST", "LIVE"].includes(v.mode) &&
            /^[-a-zA-Z0-9_]{20}$/.test(v.commandId)
              ? base + "/acknowledgements/" + v.mode + "/" + v.commandId
              : null;
          if (ackPath === entry.ackPath) return;
          entry.cancelAck?.();
          entry.ack = null;
          entry.ackPath = ackPath;
          entry.cancelAck = ackPath
            ? watch(ackPath, (receipt) => {
                if (entry.ackPath === ackPath) entry.ack = receipt;
              })
            : null;
        }),
      );
    }
    const {
      health = null,
      command = null,
      ack = null,
    } = entries.get(address) ?? {};
    return {
      health,
      command,
      ack,
      gateway: gatewayView(health, command, ack, now()),
    };
  }
  return { connection, status, forget, clear };
}
