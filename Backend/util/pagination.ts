/**
 * Shared list-pagination parsing for the G11 contract work.
 *
 * Query params (all optional):
 * - `limit`  default 100, clamped to 1..100. Non-numeric / non-integer -> 400.
 * - `offset` default 0, must be a non-negative integer -> otherwise 400.
 * - `sort`   per-endpoint whitelisted Prisma field name only. Unknown -> 400.
 *            Never interpolate an unvalidated value into a Prisma `orderBy`.
 * - `order`  `asc` | `desc` (case-insensitive), default `asc`. Otherwise 400.
 *
 * Every endpoint supplies a default sort field so paging is deterministic
 * even when the caller passes no params (backwards compatible: the payload
 * key/shape is unchanged, only the universal `limit <= 100` cap applies).
 *
 * Result shape is `{ pagination, error }` with exactly one of them non-null
 * (this package compiles without strict mode, so callers check `error`
 * rather than relying on discriminated-union narrowing).
 */

export type SortOrder = "asc" | "desc";

export interface PaginationParams {
	limit: number;
	offset: number;
	sort: string | null;
	order: SortOrder;
}

export interface PaginationParseResult {
	pagination: PaginationParams | null;
	error: string | null;
}

export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 100;
export const DEFAULT_OFFSET = 0;

const INTEGER_PATTERN = /^-?\d+$/;

function failure(message: string): PaginationParseResult {
	return { pagination: null, error: message };
}

function parseIntegerParam(
	value: unknown,
	name: string
): { value: number; error: string | null } {
	if (typeof value !== "string" || !INTEGER_PATTERN.test(value.trim())) {
		return { value: 0, error: `${name} must be a number` };
	}
	return { value: parseInt(value.trim(), 10), error: null };
}

export function parsePagination(
	query: Record<string, unknown>,
	allowedSorts: readonly string[],
	defaultSort: string | null = null
): PaginationParseResult {
	let limit = DEFAULT_LIMIT;
	if (query.limit !== undefined) {
		const parsed = parseIntegerParam(query.limit, "limit");
		if (parsed.error) {
			return failure(parsed.error);
		}
		limit = Math.min(MAX_LIMIT, Math.max(1, parsed.value));
	}

	let offset = DEFAULT_OFFSET;
	if (query.offset !== undefined) {
		const parsed = parseIntegerParam(query.offset, "offset");
		if (parsed.error) {
			return failure(parsed.error);
		}
		if (parsed.value < 0) {
			return failure("offset must be a non-negative integer");
		}
		offset = parsed.value;
	}

	let sort: string | null = defaultSort;
	if (query.sort !== undefined) {
		if (
			typeof query.sort !== "string" ||
			!query.sort ||
			!allowedSorts.includes(query.sort)
		) {
			return failure(`sort must be one of: ${allowedSorts.join(", ")}`);
		}
		sort = query.sort;
	}

	let order: SortOrder = "asc";
	if (query.order !== undefined) {
		if (typeof query.order !== "string") {
			return failure("order must be asc or desc");
		}
		const normalized = query.order.toLowerCase();
		if (normalized !== "asc" && normalized !== "desc") {
			return failure("order must be asc or desc");
		}
		order = normalized;
	}

	return {
		pagination: { limit, offset, sort, order },
		error: null,
	};
}

/**
 * Prisma `take`/`skip`/`orderBy` fragment for a parsed pagination. The sort
 * field here is already whitelist-validated by `parsePagination`.
 */
export function prismaPagination(pagination: PaginationParams): {
	take: number;
	skip: number;
	orderBy?: Record<string, SortOrder>;
} {
	return {
		take: pagination.limit,
		skip: pagination.offset,
		...(pagination.sort
			? { orderBy: { [pagination.sort]: pagination.order } }
			: {}),
	};
}
