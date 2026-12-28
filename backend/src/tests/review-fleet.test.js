import test, { after } from "node:test";
import assert from "node:assert/strict";
import { sequelize } from "../models/index.js";
import { seedPlaces } from "../../../scripts/review/fleet-seed.mjs";
import { fleet } from "../../../scripts/review/fleet.mjs";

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
    for (const g of fleet.slice(1)) {
      const [row] = await query(
        "SELECT tg.bulb_count,tg.installed_watts,r.ct_key FROM equipment_relays r JOIN equipment_controllers c ON c.id=r.controller_id JOIN equipment_group_totals tg ON tg.group_id=r.id WHERE c.device_id=$1 AND r.relay_key=$2",
        [g.device, g.relay],
      );
      assert.equal(row.bulb_count, g.count);
      assert.equal(row.installed_watts, 30 * g.count);
      assert.equal(row.ct_key, g.ct);
    }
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
