import { enforceLocation } from "./location-access.js";
import jwt from "jsonwebtoken";
import { User } from "../models/index.js";
import { config } from "../config/env.js";
import { ApiError } from "./errors.js";
export const cookieOptions = () => ({
  httpOnly: true,
  secure: config.production,
  sameSite: "strict",
  path: "/",
  maxAge: 8 * 60 * 60 * 1000,
});
export async function authenticate(req, res, next) {
  const token =
    req.cookies?.candela_session ||
    (req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7)
      : null);
  if (!token)
    throw new ApiError(401, "Please sign in to continue.", "UNAUTHENTICATED");
  let decoded;
  try {
    decoded = jwt.verify(token, config.jwtSecret, {
      algorithms: ["HS256"],
      issuer: "candela-technologies",
      audience: "candela-technologies-app",
    });
  } catch {
    throw new ApiError(
      401,
      "Your session has expired. Please sign in again.",
      "UNAUTHENTICATED",
    );
  }
  const user = await User.findByPk(decoded.sub);
  if (!user || user.approval_status !== "APPROVED")
    throw new ApiError(403, "This account is not approved.", "NOT_APPROVED");
  req.user = user;
  if (!req.locationChecked) { await enforceLocation(req,res); req.locationChecked=true; }
  next();
}
export function requireModerator(req, res, next) {
  if (req.user.role !== "MODERATOR")
    throw new ApiError(403, "Moderator access is required.", "FORBIDDEN");
  next();
}
export function originGuard(req, res, next) {
  if (
    ["GET", "HEAD", "OPTIONS"].includes(req.method) ||
    req.path.startsWith("/api/controller/")
  )
    return next();
  const origin = req.get("origin");
  const expected = `${req.protocol}://${req.get("host")}`;
  if (origin && origin !== expected && !config.origins.includes(origin))
    throw new ApiError(
      403,
      "This request origin is not allowed.",
      "INVALID_ORIGIN",
    );
  if (req.get("sec-fetch-site") === "cross-site")
    throw new ApiError(
      403,
      "Cross-site requests are not allowed.",
      "INVALID_ORIGIN",
    );
  next();
}
