import { ApiError } from "./errors.js";
import { hasPermission } from "../services/roles.js";
export { hasPermission };
export const permit = (key) => (req, res, next) => {
  if (!hasPermission(req.user, key))
    throw new ApiError(
      403,
      "Your account does not have permission for this action.",
      "FORBIDDEN",
    );
  next();
};
