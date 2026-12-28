import legacyChannel from "./legacy-channel.json" with {type:"json"};
import {physicalPermission,isolatedRelayFixture} from "./commissioning.mjs";
import {mountHistory} from "./history.mjs";
import express from "express";
import { applicationDefault } from "firebase-admin/app";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Storage, path, validKey, clientError } from "./storage.mjs";
import { Coordinator } from "./coordinator.mjs";
import { firebaseTransport } from "./transport.mjs";

export function channelsConfig(input) {
  const channels=input ? JSON.parse(input) : [{...legacyChannel}];
  if(!Array.isArray(channels)) throw Error("Configure a list of channels.");
  const relays=new Set(), sensorCounts=new Map();
  for(const c of channels) {
    if(!c || ![c.device,c.relay,c.ct].every(validKey)) throw Error("Invalid channel");
    const relayAddress=c.device+"/"+c.relay, sensorAddress=c.device+"/"+c.ct;
    if(relays.has(relayAddress)) throw Error("A physical relay can only have one current sensor mapping.");
    relays.add(relayAddress); sensorCounts.set(sensorAddress,(sensorCounts.get(sensorAddress)??0)+1);
    if(c.automaticCommissioned!=null && typeof c.automaticCommissioned!=="boolean") throw Error("Invalid commissioning flag");
    for(const key of ["ratedWatts","tariff"]) if(c[key]!=null &&
       (!Number.isFinite(c[key]) || c[key]<0 || (key==="ratedWatts" && c[key]===0))) throw Error("Invalid "+key);
  }
  for(const c of channels) c.sensorShared=sensorCounts.get(c.device+"/"+c.ct)>1;
  return channels;
}

export function buildApp({ storage, io, channels, coordinator, portalOrigin }) {
  const app = express(),
    route = "/api/:device/:relay/:ct";
  if (
    portalOrigin &&
    (new URL(portalOrigin).protocol !== "https:" ||
      new URL(portalOrigin).origin !== portalOrigin ||
      portalOrigin.includes("*"))
  )
    throw Error("PORTAL_ORIGIN must be an exact HTTPS origin");
  app.use((req, res, next) => {
    res.set(
      "Content-Security-Policy",
      "frame-ancestors 'self'" + (portalOrigin ? " " + portalOrigin : ""),
    );
    next();
  });
  app.use(express.json({ limit: "8kb" }));
  app.use(route, async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const c = channels.find(
      (c) =>
        c.device === req.params.device &&
        c.relay === req.params.relay &&
        c.ct === req.params.ct,
    );
    if (!c) return res.sendStatus(404);
    const token = /^Bearer ([^\s]+)$/.exec(req.get("authorization") || "");
    if (!token) return res.sendStatus(401);
    let uid;
    try {
      uid = await io.verify(token[1]);
    } catch {
      return res.sendStatus(401);
    }
    if (!(await io.authorized(c, uid))) return res.sendStatus(403);
    req.channel = c;
    req.operator = uid;
    next();
  });
  app.get(route, async (req, res) => {
    const c = req.channel,
      { gateway } = await io.status(c);
    res.json({
      ...storage.overview(path(c)),
      gateway,
      automaticAllowed: c.automaticCommissioned === true && gateway.online && gateway.mode === "LIVE",
    });
  });
  mountHistory(app,route,storage);
  app.post(route + "/:action", async (req, res) => {
    if (!req.is("application/json") || !req.body || Array.isArray(req.body))
      throw clientError("Expected a JSON object");
    if(req.channel.sensorShared && ["start","collect","restore"].includes(req.params.action))
      throw clientError("This current sensor is shared across relays. Independent calibration requires a dedicated sensor.",409);
    await coordinator.operate(
      req.channel,
      req.params.action,
      req.body,
      req.operator,
    );
    res.sendStatus(204);
  });
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.use(
    express.static(
      fileURLToPath(new URL("../Website/public/", import.meta.url)),
    ),
  );
  app.use((err, _req, res, _next) => {
    const status = Number.isInteger(err.status) ? err.status : 503;
    res
      .status(status)
      .send(status < 500 ? err.message : "Backend service unavailable");
  });
  return app;
}
export function startStandalone({emulatedRelayTest=false}={}) {
  if(emulatedRelayTest && !isolatedRelayFixture(process.env))throw Error("A loopback demo project is required.");
  const channels = channelsConfig(process.env.CHANNELS_JSON ?? process.env.STAGE2_CHANNELS),
    storage = new Storage(process.env.STORE_PATH || "stage2.sqlite", Date.now, { source: emulatedRelayTest ? "simulation" : "physical" });
  for(const c of channels)c.automaticCommissioned=!c.sensorShared && c.automaticCommissioned===true &&
    (emulatedRelayTest || physicalPermission(process.env,c,"automatic"));
  const io = firebaseTransport({
    credential: applicationDefault(),
    databaseURL: process.env.FIREBASE_DATABASE_URL,
    projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT,
  }, {emulatedRelayTest});
  const coordinator = new Coordinator(storage, io);
  async function poll() {
    for (const c of channels) {
      try {
        await coordinator.sync(c);
      } catch (e) {
        console.error(
          "Telemetry sync failed",
          path(c),
          e.status || e.code || e.name,
        );
      }
    }
    storage.releaseRaw();
    setTimeout(poll, 5000).unref();
  }
  buildApp({
    storage,
    io,
    channels,
    coordinator,
    portalOrigin: process.env.PORTAL_ORIGIN,
  }).listen(process.env.PORT || 3000, () => void poll());
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)startStandalone();
