import { Router } from "express";
import { z } from "zod";
import { User, ApprovalHistory, sequelize } from "../models/index.js";
import { permit } from "../middleware/access.js";
import { accessRoles, permissions, effectiveRole } from "../services/roles.js";
import { authenticate } from "../middleware/auth.js";
import { ApiError } from "../middleware/errors.js";
import { idSchema, pagination, meta } from "../services/validation.js";
export const adminRouter = Router();
adminRouter.use(authenticate, permit("users.manage"));
async function listUsers(req, res, pending = false) {
  const { page, limit, offset } = pagination(req.query);
  const status = pending
    ? "PENDING"
    : req.query.status
      ? z.enum(["PENDING", "APPROVED", "REJECTED"]).parse(req.query.status)
      : null;
  const { rows, count } = await User.findAndCountAll({
    where: status ? { approval_status: status } : {},
    order: [["created_at", "DESC"]],
    limit,
    offset,
  });
  res.json({ data: rows, pagination: meta(page, limit, count) });
}
adminRouter.get("/requests", (req, res) => listUsers(req, res, true));
adminRouter.get("/users", (req, res) => listUsers(req, res));
adminRouter.get("/history", async (req, res) => {
  const { page, limit, offset } = pagination(req.query);
  const { rows, count } = await ApprovalHistory.findAndCountAll({
    include: [
      {
        model: User,
        as: "applicant",
        attributes: ["id", "full_name", "email"],
      },
      { model: User, as: "administrator", attributes: ["id", "full_name"] },
    ],
    order: [
      ["action_date", "DESC"],
      ["id", "DESC"],
    ],
    limit,
    offset,
  });
  res.json({ data: rows, pagination: meta(page, limit, count) });
});
async function decide(req, res, action) {
  const id = idSchema.parse(req.params.id);
  const { remarks } = z
    .object({ remarks: z.string().trim().max(1000).default("") })
    .parse(req.body || {});
  if (id === req.user.id)
    throw new ApiError(409, "You cannot change your own approval status.");
  const user = await sequelize.transaction(async (transaction) => {
    const applicant = await User.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!applicant) throw new ApiError(404, "User not found.");
    if (applicant.role === "MODERATOR")
      throw new ApiError(403, "Moderator accounts cannot be changed here.");
    if (applicant.approval_status !== "PENDING")
      throw new ApiError(409, "This request has already been reviewed.");
    await applicant.update({ approval_status: action }, { transaction });
    await ApprovalHistory.create(
      {
        user_id: id,
        admin_id: req.user.id,
        action,
        remarks,
        action_date: new Date(),
      },
      { transaction },
    );
    return applicant;
  });
  res.json({
    user,
    message:
      action === "APPROVED"
        ? "Registration approved."
        : "Registration rejected.",
  });
}
adminRouter.put("/users/:id/approve", (req, res) =>
  decide(req, res, "APPROVED"),
);
adminRouter.put("/users/:id/reject", (req, res) =>
  decide(req, res, "REJECTED"),
);

adminRouter.get("/roles", (_req, res) =>
  res.json({ roles: accessRoles, permissions }),
);
adminRouter.put("/users/:id/access", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const input = z
    .object({
      role: z.enum(accessRoles),
      location_id: z.number().int().positive().optional(),
      denied: z
        .array(z.enum(permissions.filter((p) => p !== "monitor")))
        .max(permissions.length)
        .default([]),
    })
    .strict()
    .parse(req.body);
  if ((input.role==="LOCATION_ADMIN") !== (input.location_id!=null)) throw new ApiError(400,"Choose one assigned location for a location administrator.");
  if (id === req.user.id)
    throw new ApiError(
      409,
      "Ask another super administrator to change your access.",
    );
  await sequelize.transaction(async (transaction) => {
    const target = await User.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!target) throw new ApiError(404, "Account not found.");
    if (target.role === "MODERATOR")
      throw new ApiError(409, "The original moderator account is protected.");
    if (target.approval_status !== "APPROVED")
      throw new ApiError(
        409,
        "Approve the account before changing its access.",
      );
    const previous = {
      role: effectiveRole(target), location_id: target.access_location_id,
      denied: target.denied_permissions,
    };
    await target.update(
      {
        access_role: input.role, access_location_id: input.location_id ?? null,
        denied_permissions: [...new Set(input.denied)],
      },
      { transaction },
    );
    await sequelize.query(
      "INSERT INTO access_changes(account_id,editor_id,previous,updated) VALUES ($1,$2,$3::jsonb,$4::jsonb)",
      {
        bind: [
          id,
          req.user.id,
          JSON.stringify(previous),
          JSON.stringify(input),
        ],
        transaction,
      },
    );
  });
  res.json({ message: "Access updated." });
});
