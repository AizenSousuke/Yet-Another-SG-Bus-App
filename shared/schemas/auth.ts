import { z } from "../../Backend/node_modules/zod"; // resolution note in index.ts

// POST /api/auth/signin -- mirrors the express-validator checks in
// Backend/routes/api/auth.ts (Email isEmail, Password exists -> min 1 here).
export const SignInBodySchema = z.object({
	Email: z.string().email(),
	Password: z.string().min(1),
});
export type SignInBody = z.infer<typeof SignInBodySchema>;

// POST /api/users -- mirrors the express-validator checks in
// Backend/routes/api/users.ts (Name non-empty, Email isEmail, Password >= 6).
export const RegisterBodySchema = z.object({
	Name: z.string().min(1),
	Email: z.string().email(),
	Password: z.string().min(6),
});
export type RegisterBody = z.infer<typeof RegisterBodySchema>;

// POST /api/auth/exchange -- one-time deep-link code redemption
// (handler requires a non-empty string `code`).
export const ExchangeBodySchema = z.object({
	code: z.string().min(1),
});
export type ExchangeBody = z.infer<typeof ExchangeBodySchema>;

// POST /api/auth/refresh -- opaque-token rotation
// (handler requires a non-empty string `token`; invalid/expired -> 401).
export const RefreshBodySchema = z.object({
	token: z.string().min(1),
});
export type RefreshBody = z.infer<typeof RefreshBodySchema>;

// PATCH /api/admin/setAdmin -- validator is isBoolean() and the handler
// accepts boolean | "true" | "false"; schema mirrors the handler set.
export const SetAdminBodySchema = z.object({
	Email: z.string().email(),
	IsAdmin: z.union([z.boolean(), z.literal("true"), z.literal("false")]),
});
export type SetAdminBody = z.infer<typeof SetAdminBodySchema>;
