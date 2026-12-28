import { effectiveRole, capabilities } from "../services/roles.js";
import { ZodError } from "zod";
export class ApiError extends Error {
  constructor(status, message, code = "REQUEST_ERROR") {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function errorHandler(error, req, res, next) {
  if (error instanceof ZodError)
    return res.status(400).json({
      message: error.issues[0]?.message || "Invalid input.",
      code: "VALIDATION_ERROR",
      fields: error.issues.map((i) => ({
        field: i.path.join("."),
        message: i.message,
      })),
    });
  if (error.name === "SequelizeUniqueConstraintError")
    return res.status(409).json({
      message: "A record with these details already exists.",
      code: "CONFLICT",
    });
  if (error.type === "entity.parse.failed")
    return res
      .status(400)
      .json({ message: "Invalid JSON body.", code: "VALIDATION_ERROR" });
  if (error.status)
    return res
      .status(error.status)
      .json({ message: error.message, code: error.code });
  console.error("[request-error]", error);
  res.status(500).json({
    message: "An unexpected error occurred. Please try again.",
    code: "INTERNAL_ERROR",
  });
}
export const safeUser = (user) => {
  const u = user.toJSON ? user.toJSON() : user;
  const { password_hash, ...safe } = u;
  return {
    ...safe,
    access_role: effectiveRole(u),
    permissions: capabilities(u),
  };
};
