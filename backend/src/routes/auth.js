import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { User } from "../models/index.js";
import { registrationSchema, email } from "../services/validation.js";
import { config } from "../config/env.js";
import { ApiError, safeUser } from "../middleware/errors.js";
import { authenticate, cookieOptions } from "../middleware/auth.js";
export const authRouter = Router();
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.demo ? 100 : 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many attempts. Please try again in 15 minutes." },
});
authRouter.post("/register", limiter, async (req, res) => {
  const input = registrationSchema.parse(req.body);
  const user = await User.create({
    full_name: input.full_name,
    email: input.email,
    designation: input.designation,
    contact_number: input.contact_number,
    password_hash: await bcrypt.hash(input.password, 12),
    role: "ADMIN",
    approval_status: "PENDING",
  });
  res
    .status(201)
    .json({
      message: "Your registration request has been submitted successfully.",
      user: safeUser(user),
    });
});
async function login(req, res, admin = false) {
  const input = z
    .object({ email, password: z.string().min(1).max(200) })
    .parse(req.body);
  const user = await User.scope("withPassword").findOne({
    where: { email: input.email },
  });
  if (!user || !(await bcrypt.compare(input.password, user.password_hash)))
    throw new ApiError(
      401,
      "Email or password is incorrect.",
      "INVALID_CREDENTIALS",
    );
  if (admin && user.role !== "MODERATOR")
    throw new ApiError(403, "This sign-in is reserved for moderators.");
  if (!admin && user.role === "MODERATOR")
    throw new ApiError(403, "Use the moderator sign-in page.");
  if (user.approval_status === "PENDING")
    throw new ApiError(
      403,
      "Your registration is pending approval.",
      "PENDING_APPROVAL",
    );
  if (user.approval_status === "REJECTED")
    throw new ApiError(
      403,
      "Your registration was rejected. Please contact a moderator.",
      "REGISTRATION_REJECTED",
    );
  const token = jwt.sign({}, config.jwtSecret, {
    subject: String(user.id),
    algorithm: "HS256",
    expiresIn: "8h",
    issuer: "candela-technologies",
    audience: "candela-technologies-app",
  });
  res
    .cookie("candela_session", token, cookieOptions())
    .json({ user: safeUser(user) });
}
authRouter.post("/login", limiter, (req, res) => login(req, res));
authRouter.post(["/moderator-login", "/admin-login"], limiter, (req, res) => login(req, res, true));
authRouter.post("/logout", (req, res) => {
  const { maxAge, ...options } = cookieOptions();
  res.clearCookie("candela_session", options).json({ message: "Signed out." });
});
authRouter.get("/profile", authenticate, (req, res) =>
  res.json({ user: safeUser(req.user) }),
);
