import assert from "node:assert/strict";
import test from "node:test";
import { mapControl, mapStatus } from "../services/map-automation.js";
const now = Date.UTC(2026, 10, 30, 5),
  sec = now / 1000;
const known = () => ({
  device: "LG001",
  relay: "RLY1",
  generation: 4,
  fingerprint: "fingerprint",
  version_id: 3,
  last_try: new Date(now - 5000).toISOString(),
  program: {
    deviceId: "LG001",
    relayId: "RLY1",
    generation: 4,
    mode: "TEST",
    locked: false,
    start: sec - 600,
    end: sec + 600,
    count: 0,
  },
  receipt: {
    result: "STORED",
    deviceId: "LG001",
    relayId: "RLY1",
    generation: 4,
    mode: "TEST",
    receivedAt: now - 2000,
  },
});
test("stored schedules and target overrides are distinguished from load, expired or unrelated acknowledgements", () => {
  let r = known();
  assert.equal(mapControl(r, now).status, "Scheduled OFF");
  r.program.spans = [[sec, sec + 60]];
  r.program.count = 1;
  assert.equal(mapControl(r, now).status, "Scheduled ON");
  r.override = {
    kind: "rain",
    state: "ON",
    active_from: new Date(now - 10000).toISOString(),
  };
  assert.equal(mapControl(r, now).status, "Active override ON");
  r.override.active_from = new Date(now - 1000).toISOString();
  assert.equal(mapControl(r, now).status, "Override pending");
  r.override.active_from = new Date(now - 10000).toISOString();
  r.override.state = "OFF";
  assert.equal(mapControl(r, now).status, "Override pending");
  r.program.spans = [];
  r.program.count = 0;
  assert.equal(mapControl(r, now).status, "Active override OFF");
  for (const changed of [
    { mode: "LIVE" },
    { generation: 3 },
    { relayId: "RLY2" },
    { deviceId: "OTHER" },
    { result: "REJECTED" },
  ]) {
    assert.equal(
      mapControl({ ...r, receipt: { ...r.receipt, ...changed } }, now).status,
      "Override pending",
    );
  }
  assert.equal(mapControl(r, now + 600001).status, "Override pending");
  assert.equal(mapControl({ ...r, locked: true }, now).status, "Maintenance");
  delete r.override;
  r.last_cancel = new Date(now - 1000).toISOString();
  assert.equal(mapControl(r, now).status, "Schedule pending");
  assert.equal(mapControl({ saved: true }, now).status, "Schedule saved");
});
test("pin colour/status uses maintenance, fault and offline precedence while keeping separate load readings", () => {
  const marker = { load: "ON", controls: [{ status: "Scheduled OFF" }] };
  assert.equal(mapStatus(marker), "Scheduled OFF");
  assert.equal(marker.load, "ON");
  assert.equal(mapStatus({ ...marker, maintenance: true }), "Maintenance");
  assert.equal(mapStatus({ ...marker, fault: true }), "Fault");
  assert.equal(mapStatus({ ...marker, offline: true }), "Offline");
  assert.equal(
    mapStatus({
      ...marker,
      controls: [{ status: "Scheduled OFF" }, { status: "Scheduled ON" }],
    }),
    "Mixed automation",
  );
  assert.equal(
    mapStatus({ ...marker, controls: [{ status: "Override pending" }] }),
    "Override pending",
  );
  assert.equal(
    mapStatus({ ...marker, controls: [{ status: "Active override OFF" }] }),
    "Active override OFF",
  );
});
