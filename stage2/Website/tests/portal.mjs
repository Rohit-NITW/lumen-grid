import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
const dist=new URL('../../LocationPortal/frontend/dist/',import.meta.url);
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const pagination={page:1,pages:1,limit:15,total:1};
  const fixtures={
    '/api/auth/profile':{user:{id:1,full_name:'Operator',email:'test@example.net',role:'MODERATOR'}},
    '/api/config':{demo:false,stage2_console:'https://console.test'},
    '/api/divisions/9':{id:9,location_id:3,location:{location_name:'NITW'},division_name:'Administrative Block',summary:{rate:8}},
    '/api/divisions/9/bulbs/30':{pagination,data:[{id:1,bulb_code:'LG001',bulb_name:'Streetlight',wattage:30,status:'ON'}]},
    '/api/bulbs/1/status':{latest:{status:'ON',amps:0.125}},
    '/api/bulbs/1/energy':{data:[],pagination}
  };
  await page.route('https://portal.test/**',async route=>{
    const p=new URL(route.request().url()).pathname;
    if(p.startsWith('/api/'))return route.fulfill({json:fixtures[p]??{}});
    const asset=p.startsWith('/assets/');
    return route.fulfill({contentType:asset?(p.endsWith('.js')?'text/javascript':'text/css'):'text/html',
      body:await readFile(new URL(asset?p.slice(1):'index.html',dist))});
  });
  await page.route('https://console.test/**',route=>route.fulfill({contentType:'text/html',body:'<h1>Operator sign-in</h1>'}));
  await page.goto('https://portal.test/divisions/9/bulbs/30');
  await page.getByRole('button',{name:'LG001'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'Open relay control and CT calibration'}).click();
  await page.frameLocator('iframe').getByRole('heading',{name:'Operator sign-in'}).waitFor();
  assert.equal(await dialog.getByRole('link',{name:'Open in a separate tab'}).getAttribute('href'),'https://console.test');
  assert.equal(new URL(page.url()).pathname,'/divisions/9/bulbs/30');
  assert.deepEqual(errors,[]);
  console.log('PASS: existing location hierarchy opens LG001 console without changing selected division or passing portal credentials');
}finally{await browser.close();}
