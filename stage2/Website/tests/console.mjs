import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const browser=await chromium.launch({channel:"chrome",headless:true});
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  const root=new URL("../public/",import.meta.url);
  const data={gateway:{online:true,mode:"LIVE"},automaticAllowed:false,session:null,
    rows:[{id:"frame2",time:1795936913254,state:"ON",amps:0.125,rms:40}],
    raw:{samples:[2048,2060,2047,2032]},versions:[],profile:null,energy:{kwh:0.015,cost:0.12},alerts:[]};
  const calls=[];
  await page.route("https://console.test/**",async route=>{
    const u=new URL(route.request().url());
    if(u.pathname.startsWith("/api/")){
      assert.equal(route.request().headers().authorization,"Bearer fixture");
      const action=u.pathname.split("/").at(-1);
      if(route.request().method()==="POST"){
        const payload=route.request().postDataJSON();calls.push({action,payload});
        if(action==="start")data.session={mode:payload.mode,status:"running",on:[],off:[],expect:"OFF"};
        if(action==="collect")data.session.armed=Date.now();
        if(action==="stop")data.session.status="cancelled";
        return route.fulfill({status:204});
      }
      if(action==="history.csv")return route.fulfill({contentType:"text/csv",body:"Time,Current A\n"});
      return route.fulfill({json:action==="history"?{rows:data.rows,nextCursor:null}:data});
    }
    if(u.pathname==="/"){
      const html=(await readFile(new URL("index.html",root),"utf8")).replace('<script type="module" src="./script.js"></script>',
        `<script type="module">import {setupCalibration} from './calibration.js';const user={getIdToken:async()=>'fixture'};document.getElementById('controls').hidden=false;document.getElementById('login').hidden=true;setupCalibration({currentUser:user})(user);</script>`);
      return route.fulfill({contentType:"text/html",body:html});
    }
    return route.fulfill({contentType:u.pathname.endsWith(".css")?"text/css":"application/javascript",
      body:await readFile(new URL(u.pathname.slice(1),root))});
  });
  await page.goto("https://console.test");
  await page.getByText("0.1250 A",{exact:true}).waitFor();
  assert.equal(await page.locator('#method option[value="automatic"]').isDisabled(),true);
  assert.equal(await page.locator("#energy").innerText(),"0.015000 kWh");
  assert.equal(await page.locator("#cost").innerText(),"₹0.1200");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await page.getByLabel("Measured reference current").fill("0.125");
  await page.getByRole("button",{name:"Start calibration"}).click();
  await page.getByRole("button",{name:"Collect waveform"}).click();
  await page.getByText(/Waiting for stable OFF/).waitFor();
  await page.getByRole("button",{name:"Stop calibration"}).click();
  await page.getByText(/cancelled/).waitFor();
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Download history CSV"}).click();
  assert.equal((await download).suggestedFilename(),"LG001-CT1-history.csv");
  assert.deepEqual(calls.map(c=>c.action),["start","collect","stop"]);
  assert.equal(calls[0].payload.reference,0.125);
  data.automaticAllowed=true;
  data.versions=[{version:"fixture-profile"}];
  await page.waitForFunction(()=>!document.querySelector('#method option[value="automatic"]').disabled);
  await page.locator("#method").selectOption("automatic");
  page.once("dialog",dialog=>dialog.dismiss());
  await page.getByRole("button",{name:"Start calibration"}).click();
  assert.equal(calls.length,3);
  page.once("dialog",dialog=>dialog.accept());
  await page.getByRole("button",{name:"Start calibration"}).click();
  await page.getByText(/Automatic step OFF/).waitFor();
  assert.equal(calls.at(-1).payload.confirmAutomatic,true);
  assert.equal(await page.getByRole("button",{name:"Collect waveform"}).isDisabled(),true);
  await page.getByRole("button",{name:"Stop calibration"}).click();
  await page.getByText(/cancelled/).waitFor();
  await page.getByRole("button",{name:"Restore selected profile"}).click();
  await page.waitForTimeout(200);
  assert.equal(calls.at(-1).payload.version,"fixture-profile");
  data.gateway={online:true,mode:"TEST",output:"DISABLED"};
  data.session=null;data.profile=null;data.automaticAllowed=false;
  data.rows=[{id:"physical-ct-only",time:1795936950000,state:"UNKNOWN",rms:4.73,amps:null}];
  await page.getByText(/Physical relay output is inhibited/).waitFor();
  assert.equal(await page.locator("#current").innerText(),"Unavailable");
  assert.match(await page.locator("#currentDetail").innerText(),/measured reference/);
  assert.equal(await page.locator("#rms").innerText(),"4.73 counts");
  assert.equal(await page.locator("#method").inputValue(),"observed");
  page.once("dialog",dialog=>dialog.accept());
  await page.getByRole("button",{name:"Start calibration"}).click();
  await page.getByText(/Confirm bench load OFF/).waitFor();
  assert.equal(calls.at(-1).payload.confirmBench,true);
  page.once("dialog",dialog=>dialog.dismiss());
  await page.getByRole("button",{name:"Collect waveform"}).click();
  assert.equal(calls.at(-1).action,"start");
  page.once("dialog",dialog=>dialog.accept());
  await page.getByRole("button",{name:"Collect waveform"}).click();
  await page.getByText(/Waiting for stable OFF/).waitFor();
  assert.deepEqual(calls.at(-1).payload,{confirmObserved:true,observedState:"OFF"});
  assert.equal(await page.locator('#method option[value="automatic"]').isDisabled(),true);
  assert.deepEqual(errors,[]);
  console.log("PASS: mobile fit, guided start/collect/stop, automatic lockout, cancel/confirm, profile restore, current, estimated energy, cost, CSV, inhibited output and CT-only raw counts without verified amperes");
} finally {await browser.close();}
