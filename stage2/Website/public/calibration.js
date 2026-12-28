const endpoint = "/api/LG001/RLY1/CT1";
const formatTime = value => Number.isFinite(value) ? new Date(value).toLocaleString() : "Time unknown";
const number = (value, digits, unit = "") => Number.isFinite(value) ? value.toFixed(digits) + unit : "—";

function graph(canvas, points, axis, label) {
  const context = canvas.getContext("2d");
  const { width, height } = canvas;
  context.clearRect(0, 0, width, height);
  if (!points.length) {
    axis.textContent = "Awaiting samples";
    return;
  }
  const ys = points.map(p => p[1]);
  const lo = Math.min(...ys), hi = Math.max(...ys);
  const first = points[0][0], span = Math.max(1, points.at(-1)[0] - first);
  context.strokeStyle = "#cddbd1";
  context.lineWidth = 1;
  for (const y of [2, height / 2, height - 2]) {
    context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
  }
  context.beginPath();
  points.forEach(([x, y], index) => {
    const px = (x - first) * width / span;
    const py = hi === lo ? height / 2 : height - 3 - (y - lo) * (height - 6) / (hi - lo);
    if (index === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  });
  context.strokeStyle = "#217047";
  context.lineWidth = 2;
  context.stroke();
  axis.textContent = label + " · " + number(lo, 1) + "–" + number(hi, 1) + " counts";
}

export function setupCalibration(auth) {
  const panel = document.getElementById("calibration");
  const el = id => panel.querySelector("#" + id);
  const actionButton = name => panel.querySelector('[data-action="' + name + '"]');
  let user = null, generation = 0, revision = 0, busy = false, loading = false;
  let latest = null, cursor = null, historical = false;

  async function request(path, body, csv = false) {
    const owner = user;
    if (!owner || owner !== auth.currentUser) throw Error("Sign in again to continue.");
    const token = await owner.getIdToken();
    const response = await fetch(endpoint + path, {
      method: body === undefined ? "GET" : "POST", cache: "no-store",
      headers: {Authorization: "Bearer " + token, "Content-Type": "application/json"},
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) {
      const message = await response.text();
      throw Error(response.status === 401 || response.status === 403 ?
        "Access denied. Check the Firebase operator assignment and sign in again." :
        "Request failed (" + response.status + "). " + (message.startsWith("<") ? "Check the backend service." : message.slice(0, 180)));
    }
    if (body !== undefined) return;
    return csv ? response.blob() : response.json();
  }
  function rows(items) {
    const tbody = el("history");
    tbody.replaceChildren();
    for (const item of items) {
      const tr = tbody.insertRow();
      for (const value of [item.timeKnown === 0 ? "Received " + formatTime(item.received) + " · clock unknown" : formatTime(item.time), item.state ?? "UNKNOWN", number(item.amps, 4), number(item.rms, 2)]) {
        tr.insertCell().textContent = value;
      }
    }
    if (!items.length) tbody.insertRow().insertCell().textContent = "No readings";
  }
  function buttons() {
    const s = latest?.session;
    const active = s?.status === "running";
    const ready = !!latest && !busy && !!user;
    const live = latest?.gateway?.online && latest.gateway.mode === "LIVE";
    const inhibited=latest?.gateway?.online && latest.gateway.mode==="TEST" && latest.gateway.output==="DISABLED";
    el("reference").disabled = !ready || !(live||inhibited) || active;
    el("method").disabled = !ready || !(live||inhibited) || active;
    el("method").querySelector('[value="observed"]').disabled=!inhibited;
    el("method").querySelector('[value="guided"]').disabled=!live;
    const auto = el("method").querySelector('[value="automatic"]');
    auto.disabled = !live || !latest.automaticAllowed;
    if (active) el("method").value=s.mode;
    else if (inhibited) el("method").value="observed";
    else if (el("method").selectedOptions[0]?.disabled) el("method").value = "guided";
    actionButton("start").disabled = !ready || !(live||inhibited) || active;
    actionButton("collect").disabled = !ready || !active || !!s.armed || s.mode === "automatic" || !latest.gateway?.online;
    actionButton("stop").disabled = !ready || !active;
    actionButton("restore").disabled = !ready || active || !el("versions").value;
    actionButton("export").disabled = !ready;
    actionButton("older").disabled = !ready || !cursor;
    actionButton("latest").disabled = !ready || !historical;
  }
  function paint(data) {
    latest = data;
    const s = data.session, r = data.rows[0];
    el("loadState").textContent = r?.state ?? "Unknown";
    el("current").textContent = Number.isFinite(r?.amps) ? number(r.amps, 4, " A") : "Unavailable";
    el("currentDetail").textContent = !r ? "Waiting for a waveform" :
      Number.isFinite(r.amps) ? "Converted using the reading’s calibration profile" :
      (!data.profile || !Number.isFinite(data.profile.amperesPerCount)) ? "A measured reference current is needed for conversion to amperes." :
      "This reading has no valid conversion. Check its quality and calibration history.";
    el("rms").textContent = number(r?.rms, 2, " counts");
    el("measurement").textContent = r ? (r.timeKnown === 0 ? "Capture time unknown · received " + formatTime(r.received) : "Last recorded " + formatTime(r.time)) : "Waiting for first waveform";
    el("energy").textContent = number(data.energy.kwh, 6, " kWh");
    el("cost").textContent = Number.isFinite(data.energy.cost) ? "₹" + data.energy.cost.toFixed(4) : "—";
    el("thresholds").textContent = data.profile ?
      "Active thresholds · OFF ≤ " + number(data.profile.offThreshold, 2) + " counts · ON ≥ " + number(data.profile.onThreshold, 2) + " counts" + (data.profile.source==="operator-observed"?" · Operator-observed bench profile":"") :
      "No active calibration profile";
    panel.querySelector("output").textContent = s ?
      [s.status, s.message, s.status === "running" && (s.armed ? "Waiting for stable " : s.mode === "automatic" ? "Automatic step " : s.mode==="observed" ? "Confirm bench load " : "Set relay to ") + s.expect,
        (s.on?.length || 0) + " of 3 ON captures", (s.off?.length || 0) + " of 3 OFF captures"].filter(Boolean).join(" · ") :
      (data.gateway?.mode === "LIVE" && data.gateway.online ? "Ready to calibrate" : data.gateway?.online && data.gateway.mode==="TEST" && data.gateway.output==="DISABLED" ? "Ready for CT-only bench calibration" : "Waiting for an eligible gateway");
    const observations=(s?.status==="running" && s.mode==="observed" ? s.observations : data.profile?.observations) || [];
    const accepted=observations.filter(item=>item.batchId);
    el("captures").hidden=!accepted.length;
    el("captureLog").replaceChildren(...accepted.map(item=>{
      const line=document.createElement("li");
      line.textContent=item.state+" · "+formatTime(item.capturedAt)+" · "+item.batchId;
      return line;
    }));
    const versions = el("versions"), previous = versions.value;
    versions.replaceChildren(...data.versions.map(v => new Option(v.version, v.version)));
    if (data.versions.some(v => v.version === previous)) versions.value = previous;
    const samples = data.raw?.samples || [];
    graph(el("wave"), samples.map((y, i) => [i,y]), el("waveScale"), samples.length + " samples");
    const ordered = data.rows.slice().reverse().filter(r => r.timeKnown !== 0 && Number.isFinite(r.rms) && Number.isFinite(r.time));
    graph(el("trend"), ordered.map(r => [r.time,r.rms]), el("trendScale"),
      ordered.length ? formatTime(ordered[0].time) + " – " + formatTime(ordered.at(-1).time) : "");
    el("alerts").replaceChildren(...(data.alerts.length ? data.alerts.map(a => formatTime(a.time) + " · " + a.message) : ["No recorded alerts"]).map(text => {
      const li = document.createElement("li"); li.textContent = text; return li;
    }));
    buttons(); describeMethod();
  }
  async function historyPage(before) {
    const result = await request("/history" + (before ? "?before=" + encodeURIComponent(before) : ""));
    return result;
  }
  async function refresh() {
    if (!user || loading || busy || document.hidden) return;
    const owner = generation, currentRevision = revision;
    loading = true;
    try {
      const data = await request("");
      const page = !historical ? await historyPage() : null;
      if (owner !== generation || currentRevision !== revision) return;
      if (page) {cursor = page.nextCursor; rows(page.rows);}
      paint(data);
      el("ctError").textContent = "";
    } catch (error) {
      if (owner === generation && currentRevision === revision) {
        latest = null; buttons();
        el("ctError").textContent = "Displayed readings may be stale. " + error.message;
      }
    } finally { if (owner === generation) loading = false; }
  }
  panel.addEventListener("click", async event => {
    const action = event.target.dataset.action;
    if (!action || busy || event.target.disabled) return;
    const owner = generation;
    revision++; busy = true; buttons();
    try {
      if (action === "older" || action === "latest") {
        const page = await historyPage(action === "older" ? cursor : "");
        if (owner !== generation) return;
        rows(page.rows); cursor = page.nextCursor; historical = action === "older";
      } else if (action === "export") {
        const blob = await request("/history.csv", undefined, true);
        if (owner !== generation) return;
        const url = URL.createObjectURL(blob), anchor = document.createElement("a");
        anchor.href = url; anchor.download = "LG001-CT1-history.csv"; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
      } else {
        const body = {};
        if(action === "start"){
          body.reference = el("reference").value === "" ? null : el("reference").valueAsNumber;
          if (body.reference !== null && (!Number.isFinite(body.reference) || body.reference <= 0)) throw Error("Enter a positive measured current or leave the field empty.");
          body.mode = el("method").value;
          if (body.mode==="observed"){
            if (!window.confirm("Start CT-only calibration using an approved independently switched bench load? You must observe and confirm each OFF and ON condition."))return;
            body.confirmBench=true;
          }
          if(body.mode === "automatic"){
            if (!window.confirm("Run three physical OFF/ON cycles on LG001? The last cycle leaves the relay ON. A command already sent can finish after Stop. Confirm the area is clear.")) return;
            body.confirmAutomatic = true;
          }
        }
        if(action==="collect" && latest.session?.mode==="observed"){
          const expected=latest.session.expect;
          if(!window.confirm("Have you independently set and observed the bench load "+expected+"? Keep it "+expected+" until the capture completes."))return;
          body.confirmObserved=true;body.observedState=expected;
        }
        if(action === "restore") body.version = el("versions").value;
        await request("/" + action, body);
      }
      if (owner === generation) el("ctError").textContent = "";
    } catch(error) {
      if (owner === generation) el("ctError").textContent = error.message;
      return;
    } finally { if (owner === generation) {busy = false; buttons();} }
    await refresh();
  });
  function describeMethod() {
    if(latest?.gateway?.mode==="TEST"){
      el("instructions").textContent="Physical relay output is inhibited. Use an approved independently switched bench load. Observe and confirm OFF, then ON, for three cycles. Each capture uses a fresh waveform.";
      return;
    }
    el("instructions").textContent = el("method").value === "automatic" ?
      "Automatic calibration sends three physical OFF/ON cycles and finishes ON. An accepted command may complete after you stop." :
      "Use the relay buttons above. Collect one stable OFF window, then one ON window. Repeat for three cycles.";
  }
  el("method").onchange=describeMethod;
  setInterval(refresh, 5000);
  return signedIn => {
    generation++; user=signedIn; latest=null; historical=false; cursor=null; busy=false; loading=false;
    el("captures").hidden=true; el("captureLog").replaceChildren();
    rows([]); el("versions").replaceChildren(); el("alerts").replaceChildren();
    for(const id of ["energy","cost","current","currentDetail","rms","loadState","thresholds","measurement","ctError","waveScale","trendScale"]) el(id).textContent="";
    for(const id of ["wave","trend"]) {const canvas=el(id);canvas.getContext("2d").clearRect(0,0,canvas.width,canvas.height);}
    el("reference").value=""; el("method").value="guided"; el("method").onchange();
    panel.querySelector("output").textContent="Connecting…";
    buttons(); void refresh();
  };
}
