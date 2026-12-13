import type { PaginationParams } from "./pagination";

/**
 * Additive response envelope helpers (G11 contract discipline).
 *
 * `msg` is preserved on every shape because the frontend reads it.
 * `error`/`requestId` are additive: legacy payload keys keep their existing
 * value type/shape when no pagination params are given.
 *
 * Error shape:   `{ msg, error: { code, message }, requestId }`
 * List shape:    `{ [key]: rows, total, pagination: { limit, offset, sort, order }, error: null, requestId, msg? }`
 */

function getRequestId(res: any): string | undefined {
	return (
		res?.locals?.requestId ??
		res?.req?.id ??
		res?.req?.headers?.["x-request-id"] ??
		res?.req?.headers?.["X-Request-Id"]
	);
}

export function sendError(
	res: any,
	status: number,
	code: string,
	message: string
): any {
	const requestId = getRequestId(res);
	return res.status(status).json({
		msg: message,
		error: { code, message },
		requestId,
	});
}

export interface SendListOptions {
	/** HTTP status, default 200 (collection-empty lists are 200, not 404). */
	status?: number;
	/** Legacy `msg` string preserved verbatim when the endpoint sends one. */
	msg?: string;
}

export function sendList(
	res: any,
	key: string,
	rows: unknown,
	total: number,
	pagination: PaginationParams,
	options: SendListOptions = {}
): any {
	const requestId = getRequestId(res);
	const body: Record<string, unknown> = {
		[key]: rows,
		total,
		pagination: {
			limit: pagination.limit,
			offset: pagination.offset,
			sort: pagination.sort,
			order: pagination.order,
		},
		error: null,
		requestId,
	};
	if (options.msg !== undefined) {
		body.msg = options.msg;
	}
	return res.status(options.status ?? 200).json(body);
}
