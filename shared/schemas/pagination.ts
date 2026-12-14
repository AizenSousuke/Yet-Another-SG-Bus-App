import { z } from "../../Backend/node_modules/zod"; // resolution note in index.ts

/**
 * G11 list-pagination query contract (implemented in parallel by the G11
 * worker; schemas here are the agreed shape):
 *   limit  int, default 100 (out-of-range is CLAMPED to 1..100, matching
 *          the G11 runtime parser; non-numeric/non-integer is rejected)
 *   offset int >= 0, default 0
 *   sort   string (whitelist of sortable fields is enforced per-route)
 *   order  "asc" | "desc", default "asc"
 * Query values arrive as strings, hence z.coerce.
 */
export const PaginationQuerySchema = z.object({
	limit: z.coerce
		.number()
		.int()
		.default(100)
		.transform((value) => Math.min(100, Math.max(1, value))),
	offset: z.coerce.number().int().min(0).default(0),
	sort: z.string().min(1).optional(),
	order: z.enum(["asc", "desc"]).default("asc"),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

/**
 * Pagination block echoed in list responses alongside the legacy keys and a
 * numeric `total` (G11 contract).
 */
export const PaginationInfoSchema = z.object({
	limit: z.number().int().min(1).max(100),
	offset: z.number().int().min(0),
	sort: z.string().optional(),
	order: z.enum(["asc", "desc"]),
});
export type PaginationInfo = z.infer<typeof PaginationInfoSchema>;
