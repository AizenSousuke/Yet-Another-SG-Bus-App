import { rateLimit } from "express-rate-limit";
import type { RequestHandler } from "express";

/**
 * Split API rate limiters by method class.
 *
 * The mobile app polls read endpoints heavily (per saved stop, every
 * 30s: stop details + arrivals + tracked-services + route hours), from
 * a single device/IP — a single 100/min budget trips 429s under normal
 * use. Reads therefore get a generous budget (1000/min) while writes
 * keep the strict 100/min. Credential endpoints keep their own strict
 * limiter in routes/api/auth.ts. Limits injectable for tests.
 */
export function createApiLimiters(options?: {
	readLimit?: number;
	writeLimit?: number;
	windowMs?: number;
}): [RequestHandler, RequestHandler] {
	const windowMs = options?.windowMs ?? 60 * 1000;
	const readLimiter = rateLimit({
		windowMs,
		limit: options?.readLimit ?? 1000,
		standardHeaders: true,
		legacyHeaders: false,
		skip: (req) => req.method !== "GET",
	});
	const writeLimiter = rateLimit({
		windowMs,
		limit: options?.writeLimit ?? 100,
		standardHeaders: true,
		legacyHeaders: false,
		skip: (req) =>
			req.method === "GET" ||
			req.method === "HEAD" ||
			req.method === "OPTIONS",
	});
	return [readLimiter, writeLimiter];
}
