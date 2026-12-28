import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";

const { chromium } = createRequire(new URL("../../stage2/Website/tests/package.json", import.meta.url))("playwright-core");
const origin = "http://127.0.0.1:4384";
assert.equal((await (await fetch(origin + "/api/config")).json()).stage2_local_review, true);
const browser = await chromium.launch({ channel:"chrome" });
const page = await browser.newPage();
const paused = [];
const mutations = [];
page.on("request", req => {
  if (req.method() === "POST" && req.url().includes("/stage2/")) mutations.push(req.url());
});
async function read(path) {
  const r = await page.request.get(origin + "/api" + path);
  assert.ok(r.ok(), path + " " + r.status());
  return r.json();
}
async function until(check, limit = 80000) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(1000);
  }
  throw Error("Timed out waiting for simulated controller status");
}
try {
  const login = await page.request.post(origin+"/api/auth/moderator-login",{headers:{Origin:origin},data:{email:"moderator@candela.example",password:"CandelaReview!2026"}});
  assert.ok(login.ok());
  const {user} = await login.json();
  await page.addInitScript(id=>localStorage.setItem("candela-tour-seen-"+id,"1"),user.id);
  const devices = await read("/equipment");
  const selected = devices.groups.find(g=>g.device_id==="HM305" && g.relay_key==="RLY1");
  const groups = devices.groups.filter(g=>g.device_id===selected.device_id);
  const endpoint = "/stage2/channels/"+[selected.device_id,selected.relay_key,selected.ct_key].join("/");
  const snap = () => read(endpoint+"/calibration");
  const before = await snap();
  assert.equal(before.online,true);
  assert.equal(before.mode,"simulation");
  assert.ok(!["running","review"].includes(before.session?.status));
  await page.goto(origin+"/calibration?group="+selected.id);
  await page.locator("#calibration-reading").fill("750 mA");
  const start = page.getByRole("button",{name:"Start Calibration",exact:true});
  await until(()=>start.isEnabled());
  // Pause only the virtual receivers serving this one controller. Both relays normally heartbeat.
  const rows = execFileSync("ps",["-axo","pid=,command="],{encoding:"utf8"}).trim().split("\n");
  const virtuals = rows.map(row=>row.trim().match(/^(\d+)\s+\S*node\s+scripts\/review\/gateway\.mjs\s+(HM305\/[\w-]+\/[\w-]+)$/)).filter(Boolean);
  assert.deepEqual(virtuals.map(m=>m[2]).sort(),groups.map(g=>[g.device_id,g.relay_key,g.ct_key].join("/")).sort());
  try {
    for (const match of virtuals) {
      const pid = Number(match[1]);
      process.kill(pid,"SIGSTOP");
      paused.push(pid);
    }
    await until(async()=>!(await snap()).online);
    await until(()=>start.isDisabled());
    await page.getByText(/Device offline\. Reconnect/).first().waitFor();
    await until(async()=>(await read("/equipment")).controllers.find(c=>c.id===selected.controller_id)?.online===false);
    assert.equal((await read(endpoint)).gateway.output,"DISABLED");
    console.log("PASS selected virtual controller offline, both receiver heartbeats expired, reference cannot start.");
  } finally {
    while (paused.length) process.kill(paused.pop(),"SIGCONT");
  }
  await until(async()=>{const s=await snap();return s.online && !s.reason;});
  await until(()=>start.isEnabled());
  const after = await snap();
  assert.equal(after.activeVersion,before.activeVersion);
  assert.equal(after.group.id,selected.id);
  assert.equal((await read(endpoint)).gateway.output,"DISABLED");
  assert.deepEqual(mutations,[]);
  console.log("PASS recovered without changing selection, calibration version, or issuing any command; fresh readings re-enabled Start.");
} finally {
  while (paused.length) process.kill(paused.pop(),"SIGCONT");
  await browser.close();
}
