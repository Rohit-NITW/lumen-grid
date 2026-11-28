import { z } from "zod";
export const idSchema = z.coerce.number().int().positive();
export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export function pagination(query) {
  const p = pageSchema.parse(query);
  return { ...p, offset: (p.page - 1) * p.limit };
}
export function meta(page, limit, total) {
  return { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) };
}
export const email = z
  .email()
  .max(255)
  .transform((s) => s.trim().toLowerCase());
export const password = z
  .string()
  .min(10, "Use at least 10 characters for your password.")
  .max(72, "Password must be at most 72 characters.")
  .refine(
    (s) => Buffer.byteLength(s, "utf8") <= 72,
    "Password must be at most 72 bytes.",
  );
export const name = z.string().trim().min(2).max(100);
export const registrationSchema = z
  .object({
    full_name: name,
    email,
    password,
    confirm_password: z.string(),
    designation: name,
    contact_number: z
      .string()
      .trim()
      .regex(/^[+\d ()-]{7,25}$/, "Enter a valid contact number."),
  })
  .strict()
  .refine((v) => v.password === v.confirm_password, {
    message: "Passwords do not match.",
    path: ["confirm_password"],
  });
