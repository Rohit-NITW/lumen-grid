import { fieldRouter } from "./routes/field.js";
import express from "express";
import legacyChannel from "../../stage2/Backend/legacy-channel.json" with {type:"json"};
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { localStage2Review } from "./services/stage2-store.js";
import { config, requireSecrets } from "./config/env.js";
import { sequelize } from "./models/index.js";
import { authenticate, originGuard } from "./middleware/auth.js";
import { errorHandler } from "./middleware/errors.js";
import { workspaceRouter } from "./routes/workspace.js";
import { equipmentRouter } from "./routes/equipment.js";
import { automationRouter } from "./routes/automation.js";
import { alertsRouter } from "./routes/alerts.js";
import { inventoryRouter } from "./routes/inventory.js";
import { authRouter } from "./routes/auth.js";
import { adminRouter } from "./routes/admin.js";
import { monitoringRouter } from "./routes/monitoring.js";
import { ingest } from "./services/ingestion.js";
requireSecrets();
export const localReview = localStage2Review(process.env);
export const stage2 =
  process.env.STAGE2_ENABLED === "true"
    ? await (await import("./routes/stage2.js")).openStage2(process.env)
    : null;
const consoleOrigin = stage2 ? undefined : process.env.STAGE2_CONSOLE_ORIGIN;
if (consoleOrigin) {
  const url = new URL(consoleOrigin);
  if (
    url.protocol !== "https:" ||
    url.origin !== consoleOrigin ||
    consoleOrigin.includes("*")
  ) {
    throw new Error(
      "STAGE2_CONSOLE_ORIGIN requires an HTTPS origin without a trailing slash.",
    );
  }
}
export const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https://tile.openstreetmap.org"],
        connectSrc: ["'self'"],
        frameSrc: consoleOrigin ? ["'self'", consoleOrigin] : ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: config.production ? [] : null,
      },
    },
  }),
);
app.use(cors({ origin: config.origins, credentials: true }));
app.use("/api/field/tickets/:ticket/photos", express.json({ limit: "3mb" }));
app.use("/api/equipment", express.json({ limit: "512kb" }));
app.use(express.json({ limit: "32kb" }), cookieParser(), originGuard);
app.get("/api/health", async (req, res) => {
  await sequelize.authenticate();
  res.json({ status: "ok", database: "postgresql" });
});
app.get("/api/config", (req,res,next)=>req.cookies?.candela_session || req.headers.authorization ? authenticate(req,res,next) : next(), (req, res) =>
  res.json({
    demo: config.demo,
    timezone: "Asia/Kolkata",
    currency: "INR",
    stage2_enabled: !!stage2,
    stage2_channels: req.user ? stage2?.channels || [] : [],
    stage2_legacy_channel: req.user && stage2?.channels?.some(c=>c.device===legacyChannel.device && c.relay===legacyChannel.relay && c.ct===legacyChannel.ct) ? legacyChannel : null,
    stage2_local_review: localReview,
    stage2_console: config.demo ? null : consoleOrigin || null,
    refresh_seconds: 30,
  }),
);
app.use("/api/auth", authRouter);
if (config.demo)
  app.post(
    "/api/controller/energy-update",
    rateLimit({
      windowMs: 60000,
      limit: 600,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { message: "Controller request rate exceeded." },
    }),
    async (req, res) => {
      const result = await ingest(req.body, req.get("x-api-key"));
      res.status(result.duplicate ? 200 : 201).json(result);
    },
  );
app.use("/api/field", fieldRouter);
app.use("/api/workspace", workspaceRouter);
app.use("/api/equipment", equipmentRouter);
app.use("/api/automation", automationRouter);
app.use("/api/alerts", alertsRouter);
app.use("/api/admin/inventory", inventoryRouter);
app.use("/api/admin", adminRouter);
if (stage2) app.use("/api/stage2", stage2.router);
app.use("/api", monitoringRouter);
app.use("/api", (req, res) =>
  res.status(404).json({ message: "API endpoint not found." }),
);
const dist = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../frontend/dist",
);
if (fs.existsSync(path.join(dist, "index.html"))) {
  app.use(express.static(dist));
  app.get("/{*path}", (req, res) =>
    res.sendFile(path.join(dist, "index.html")),
  );
}
app.use(errorHandler);
