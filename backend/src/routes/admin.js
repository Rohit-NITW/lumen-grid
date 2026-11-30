import { Router } from "express";
import { z } from "zod";
import { User, ApprovalHistory, sequelize } from "../models/index.js";
import { authenticate, requireModerator } from "../middleware/auth.js";
import { ApiError } from "../middleware/errors.js";
import { idSchema, pagination, meta } from "../services/validation.js";
export const adminRouter = Router();
adminRouter.use(authenticate, requireModerator);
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
