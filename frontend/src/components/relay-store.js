import { api, errorMessage } from "../api";

// Each visible channel has one poll even when its switch appears in several rows.
const channels = new Map();
const empty = { data: null, error: "", sending: null, issue: "" };
const updates =
  typeof BroadcastChannel === "function"
    ? new BroadcastChannel("candela-relay-changed")
    : null;
if (updates) updates.onmessage = ({ data }) => channels.get(data)?.read();

export function relayStore(endpoint) {
  if (channels.has(endpoint)) return channels.get(endpoint);
  let snapshot = empty,
    timer,
    inFlight = null,
    controller;
  const listeners = new Set();
  const emit = (changes) => {
    snapshot = { ...snapshot, ...changes };
    for (const listener of listeners) listener();
  };
  function read() {
    if (!endpoint || !listeners.size) return Promise.resolve();
    if (inFlight) return inFlight;
    clearTimeout(timer);
    controller = new AbortController();
    const signal = controller.signal;
    inFlight = api
      .get(endpoint + "/control", { timeout: 8000, signal })
      .then(({ data }) => {
        if (!signal.aborted) emit({ data, error: "" });
      })
      .catch((e) => {
        if (!signal.aborted) emit({ data: null, error: errorMessage(e) });
      })
      .finally(() => {
        inFlight = null;
        if (listeners.size)
          timer = setTimeout(
            read,
            signal.aborted ? 0 : document.hidden ? 10000 : 3000,
          );
      });
    return inFlight;
  }
  function onVisible() {
    if (!document.hidden) read();
  }
  const store = {
    read,
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        channels.set(endpoint, store);
        document.addEventListener("visibilitychange", onVisible);
        read();
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          clearTimeout(timer);
          controller?.abort();
          document.removeEventListener("visibilitychange", onVisible);
          if (channels.get(endpoint) === store) channels.delete(endpoint);
          snapshot = empty;
        }
      };
    },
    async submit(body) {
      if (snapshot.sending) return;
      emit({ sending: body.state, issue: "" });
      try {
        await api.post(endpoint + "/relay", body, { timeout: 12000 });
        updates?.postMessage(endpoint);
      } catch (e) {
        emit({
          issue:
            e.response?.data?.message ||
            "Unable to reach the device. Please try again.",
        });
      } finally {
        // A poll started before the write must finish before the authoritative refresh.
        controller?.abort();
        await inFlight;
        await read();
        emit({ sending: null });
      }
    },
  };
  channels.set(endpoint, store);
  return store;
}
