import { firebaseConfig } from "./firebase-config.js";
import { BASE, isOnline, commandFor, matches, pending, outcome } from "./relay-protocol.js";

const el = id => document.getElementById(id);
const put = (id, txt) => { el(id).textContent = txt; };
const formatTime = t => Number.isFinite(t) ? new Date(t).toLocaleString() : "—";
function label(id, txt, tone) { put(id,txt); el(id).dataset.tone=tone; }

async function start() {
  if (!firebaseConfig.apiKey || !firebaseConfig.appId || !firebaseConfig.databaseURL) {
    put("loginStatus","Open public/firebase-config.js and enter your Firebase web app settings, then reload.");
    return;
  }
  const sdk = "https://www.gstatic.com/firebasejs/11.10.0/";
  const [{initializeApp},authSdk,dbSdk] = await Promise.all([
    import(sdk+"firebase-app.js"),import(sdk+"firebase-auth.js"),import(sdk+"firebase-database.js")
  ]);
  const app=initializeApp(firebaseConfig), auth=authSdk.getAuth(app), db=dbSdk.getDatabase(app);
  const calibrationUser = (await import("./calibration.js")).setupCalibration(auth);
  await authSdk.setPersistence(auth,authSdk.browserSessionPersistence);
  const ref=p=>dbSdk.ref(db,p), watchers=[];
  let ackStop=null, epoch=0, busy=false, note=null, obs=null, active=null, watchKey="";
  function clean() {
    epoch++; watchers.splice(0).forEach(fn=>fn()); if (ackStop) ackStop();
    ackStop=null; watchKey=""; busy=false; note=null; active=null;
    obs={health:null,command:null,ack:null,probe:null,connected:false,offset:0,timeReady:false,
      healthRead:false,commandRead:false,probeRead:false,ackRead:false,issue:""};
  }
  const now=()=>Date.now()+obs.offset;
  function paint() {
    if (!auth.currentUser || !obs) return;
    const h=obs.health, c=obs.command, a=obs.ack, n=now(), probe=el("probe").checked;
    const online=isOnline(obs.connected,obs.timeReady,h,n);
    const same=h && c && h.session===c.session && h.mode===c.mode;
    const match=matches(c,a);
    label("network", !obs.connected?"Website disconnected":!obs.healthRead?"Checking gateway":online?"Online":"Offline",online?"ok":"warn");
    put("mode",h?h.mode:"Mode unknown");
    let out=h?h.output:"Unknown";
    if (same && match && a.result==="APPLIED" && a.acknowledgedAt>=h.lastSeen) out=a.appliedState;
    put("output",out==="DISABLED"?"Physical output inhibited":out);
    const testCommand=probe || h?.mode==="TEST";
    el("on").textContent=testCommand?"Test ON command":"Turn ON";
    el("off").textContent=testCommand?"Test OFF command":"Turn OFF";
    put("heartbeat",formatTime(h?.lastSeen)); put("session",h?.session || "—");
    const shown=probe?obs.probe:c;
    put("requested",shown?.state || "—"); put("commandId",shown?.commandId || "—");
    put("response",!probe && match?formatTime(a.acknowledgedAt):"—");
    let msg;
    if (probe) msg=obs.probe ? {tone:"ok",text:obs.probe.state+" stored in Firebase. Website-only test; no ESP32 acknowledgement expected."}
      : {tone:"neutral",text:"Send ON or OFF to test the website write with the gateway disconnected."};
    else if (c) msg=outcome(c,a,n,h?.session);
    else msg={tone:"neutral",text:online?(h.mode==="TEST"?"Relay test commands are acknowledged with the physical output inhibited.":"Ready for a command."):"Waiting for a fresh gateway heartbeat."};
    if (!obs.connected) msg={tone:"warn",text:"Website disconnected. Displayed values are last known."};
    if (note) msg=note;
    if (obs.issue) msg={tone:"bad",text:obs.issue};
    label("status",msg.text,msg.tone);
    const allowed=!busy && !obs.issue && obs.connected && obs.timeReady &&
      (probe?obs.probeRead:online && obs.commandRead && (!c || obs.ackRead) && !pending(h,c,a,n));
    el("on").disabled=!allowed; el("off").disabled=!allowed; el("probe").disabled=busy;
  }
  function listen(path,cb) {
    const ours=epoch;
    return dbSdk.onValue(ref(path),snap=>{ if (epoch===ours) { cb(snap.val()); paint(); } },
      err=>{ if (epoch===ours) { obs.issue="Firebase read denied or failed ("+err.code+"). Check this operator’s LG001 access and the rules, then sign in again."; paint(); } });
  }
  function observeCommand(c) {
    obs.command=c; obs.commandRead=true;
    const key=c ? [c.mode,c.commandId,c.sequence,c.session].join("/") : "";
    if (key===watchKey) return;
    if (ackStop) ackStop(); ackStop=null; watchKey=key; obs.ack=null; obs.ackRead=false;
    if (!c) return;
    ackStop=listen(BASE+"/acknowledgements/"+c.mode+"/"+c.commandId,a=>{
      if (watchKey!==key) return;
      obs.ack=a; obs.ackRead=true;
      if (active===c.commandId && matches(c,a)) note=null;
    });
    if (active===c.commandId) note=null;
  }
  el("signIn").disabled=false; put("loginStatus","");
  el("loginForm").addEventListener("submit",async event=>{
    event.preventDefault(); el("signIn").disabled=true;
    try { await authSdk.signInWithEmailAndPassword(auth,el("email").value.trim(),el("password").value); }
    catch(error) { put("loginStatus","Sign-in failed ("+error.code+"). Check the operator account and Email/Password provider."); }
    finally { el("password").value=""; el("signIn").disabled=false; }
  });
  el("signOut").onclick=()=>authSdk.signOut(auth).catch(()=>{ note={tone:"bad",text:"Sign-out failed. Please retry."}; paint(); });
  authSdk.onAuthStateChanged(auth,user=>{
    calibrationUser(user);
    clean(); el("login").hidden=!!user; el("controls").hidden=!user; el("probe").checked=false;
    label("network","Status unknown","neutral");
    if (!user) return;
    put("operator",user.email || "Signed-in operator");
    watchers.push(listen(".info/connected",v=>{ obs.connected=v===true; }),
      listen(".info/serverTimeOffset",v=>{ obs.offset=typeof v==="number"?v:0; obs.timeReady=typeof v==="number"; }),
      listen(BASE+"/health",v=>{obs.health=v; obs.healthRead=true;}),
      listen(BASE+"/command",observeCommand),
      listen(BASE+"/websiteTest",v=>{obs.probe=v; obs.probeRead=true; if (v && active===v.commandId) note=null;}));
    paint();
  });
  async function send(state) {
    if (busy || el(state==="ON"?"on":"off").disabled) return;
    const user=auth.currentUser, ours=epoch, probe=el("probe").checked;
    if (!probe && obs.health?.mode === "LIVE" &&
        !window.confirm("Send a physical relay " + state + " command to LG001?")) return;
    const path=BASE+(probe?"/websiteTest":"/command");
    const id=dbSdk.push(ref(path)).key;
    busy=true; active=id; note={tone:"wait",text:"Sending "+state+" command…"}; paint();
    let timeout;
    try {
      const data=commandFor(probe?null:obs.health,obs.command,id,state,now());
      const token=await user.getIdToken();
      if (epoch!==ours || !obs.connected) throw Error("Connection or sign-in changed.");
      const url=new URL(firebaseConfig.databaseURL.replace(/\/$/,"")+"/"+path+".json");
      url.searchParams.set("auth",token);
      const controller=new AbortController(); timeout=setTimeout(()=>controller.abort(),8000);
      // One network write, with a fixed expiry. Never enqueue an offline actuation in the SDK.
      const result=await fetch(url,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:controller.signal,cache:"no-store",referrerPolicy:"no-referrer"});
      if (!result.ok) throw Error("Firebase declined the write (HTTP "+result.status+"). Check the role, session, expiry and pending command.");
      if (epoch!==ours) return;
      const saved=await result.json();
      if (saved?.commandId!==id || !Number.isFinite(saved.issuedAt)) throw Error("Server confirmation could not be verified.");
      if (probe) { obs.probe=saved; note=null; }
      else { if (obs.command?.commandId!==id && (!obs.command || obs.command.issuedAt<=saved.issuedAt)) observeCommand(saved); note=null; }
    } catch(error) {
      if (epoch!==ours) return;
      const seen=(probe?obs.probe:obs.command)?.commandId===id;
      if (!seen) note={tone:"bad",text:error.name==="AbortError" || error instanceof TypeError ?
        "Write confirmation unavailable. Check the command ID in Firebase before sending again. ID "+id+"." : error.message};
    } finally {
      clearTimeout(timeout);
      if (epoch===ours) { busy=false; paint(); }
    }
  }
  el("on").onclick=()=>send("ON"); el("off").onclick=()=>send("OFF");
  el("probe").onchange=()=>{ note=null; paint(); };
  setInterval(paint,500);
}
start().catch(()=>put("loginStatus","Could not load Firebase. Check the internet connection, web configuration and SDK access, then reload."));
