import test, { after } from "node:test";
import assert from "node:assert/strict";
import { sequelize } from "../models/index.js";
import { seedPlaces } from "../../../scripts/review/fleet-seed.mjs";
import { fleet, inventory, capabilities } from "../../../scripts/review/fleet.mjs";

after(() => sequelize.close());

test("the local fleet fixture preserves edits and seeds one copy of each channel, bulb, maintenance action and historical incident", async () => {
  const tx = await sequelize.transaction();
  const query = async (sql, bind = []) =>
    (await sequelize.query(sql, { transaction: tx, bind }))[0];
  try {
    await seedPlaces(tx);
    await query(
      "UPDATE bulbs SET bulb_code='HOST-RENAMED' WHERE bulb_code='HOST-01'",
    );
    await seedPlaces(tx);
    for (const g of inventory.filter(group => !group.originalBulbs)) {
      const [row] = await query(
        "SELECT tg.bulb_count,tg.installed_watts,r.ct_key,d.division_name,l.location_name FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id JOIN equipment_group_totals tg ON tg.group_id=r.id JOIN divisions d ON d.id=r.division_id JOIN locations l ON l.id=d.location_id WHERE c.device_id=$1 AND r.relay_key=$2",
        [g.device, g.relay],
      );
      assert.equal(row.bulb_count, g.count);
      assert.equal(row.installed_watts, (g.watts || 30) * g.count);
      assert.equal(row.ct_key, g.ct);
      assert.equal(row.location_name, g.site);
      assert.equal(row.division_name, g.division);
    }
    assert.equal(new Set(inventory.map(g => g.site)).size, 3);
    assert.ok(capabilities.size >= 5);
    for (const [device, report] of capabilities) {
      const [controller] = await query(
        "SELECT supported_relay_count,supported_ct_count,capability_source FROM equipment_controllers WHERE device_id=$1", [device],
      );
      assert.equal(controller.supported_relay_count, report.relayKeys.length);
      assert.equal(controller.supported_ct_count, report.ctKeys.length);
      assert.equal(controller.capability_source, "simulation");
    }
    const unmapped = inventory.filter(group => group.ct === null);
    assert.ok(unmapped.length > 0);
    const shared = inventory.filter(group => group.ct && inventory.some(peer =>
      peer.device === group.device && peer.relay !== group.relay && peer.ct === group.ct));
    assert.ok(shared.length >= 2);
    for (const example of [...shared, ...unmapped])
      assert.ok(!fleet.includes(example), "no attributable current is generated on an ambiguous mapping");
    assert.equal(
      (await query("SELECT 1 FROM bulbs WHERE bulb_code='HOST-01'")).length,
      0,
    );
    assert.equal(
      (await query("SELECT 1 FROM bulbs WHERE bulb_code='HOST-RENAMED'"))
        .length,
      1,
    );
    assert.equal(
      (
        await query(
          "SELECT 1 FROM equipment_service_history WHERE reason LIKE 'Review exercise:%'",
        )
      ).length,
      1,
    );
    assert.equal(
      (
        await query(
          "SELECT 1 FROM equipment_incidents WHERE details->>'fixture'='true' AND recovered_at IS NOT NULL",
        )
      ).length,
      1,
    );
  } finally {
    await tx.rollback();
  }
});

test("a TEST command controls the virtual load until a newer plan or maintenance applies, while observed calibration uses its external bench", async () => {
  const { virtualLampState } =
    await import("../../../scripts/review/virtual-load.mjs");
  const sample = {
    now: 150000,
    background: false,
    manual: { generation: 1, on: true },
    program: { generation: 1, start: 100, end: 200, spans: [] },
  };
  assert.equal(virtualLampState(sample), true);
  assert.equal(
    virtualLampState({
      ...sample,
      manual: { generation: 1, on: false },
      background: true,
    }),
    false,
  );
  assert.equal(
    virtualLampState({
      ...sample,
      program: { ...sample.program, generation: 2 },
    }),
    false,
  );
  assert.equal(
    virtualLampState({
      ...sample,
      program: { ...sample.program, locked: true },
    }),
    false,
  );
  assert.equal(
    virtualLampState({
      ...sample,
      calibration: { status: "running", mode: "observed", expect: "OFF" },
    }),
    false,
  );
  assert.equal(
    virtualLampState({
      ...sample,
      manual: { generation: 1, on: false },
      calibration: { status: "running", mode: "observed", expect: "ON" },
    }),
    true,
  );
});
