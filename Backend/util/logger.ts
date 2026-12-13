import pino from "pino";

/**
 * Pino logger with redaction for tokens, passwords, auth codes and secrets.
 *
 * Redact paths cover the canonical spellings from the task plus the common
 * case variants pino/fast-redact supports (paths are case-sensitive, so each
 * casing is listed explicitly). Both top-level (`token`) and nested
 * (`*.token`, `**.token`) occurrences are covered, and header paths are
 * covered for a logged `req`/`headers` object (`req.headers.authorization`,
 * `req.headers["x-auth-token"]`).
 *
 * Never log token/secret/code values deliberately; this redaction is the
 * safety net that makes accidental ones safe.
 */
const SECRET_FIELD_NAMES = [
	"token",
	"Token",
	"TOKEN",
	"accessToken",
	"refreshToken",
	"password",
	"Password",
	"PASSWORD",
	"AccountKey",
	"accountKey",
	"accountkey",
	"secret",
	"Secret",
	"SECRET",
	"clientSecret",
	"code",
	"Code",
	"CODE",
] as const;

/**
 * Lower-cased secret field names. The pino `redact` paths below are
 * case-sensitive and `*` only spans one level, so a log formatter also
 * deep-redacts plain objects/arrays at any depth, case-insensitively.
 * `busStopCode` etc. are unaffected (only exact key matches are censored).
 */
const SECRET_KEYS_LOWER = new Set([
	"token",
	"accesstoken",
	"refreshtoken",
	"password",
	"accountkey",
	"secret",
	"clientsecret",
	"code",
	"authorization",
	"x-auth-token",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== "object") {
		return false;
	}
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/** Deep-redact secret keys (any depth/casing) without mutating the input. */
export function redactSecrets(
	value: unknown,
	seen: WeakSet<object> = new WeakSet()
): unknown {
	if (Array.isArray(value)) {
		if (seen.has(value)) {
			return "[Circular]";
		}
		seen.add(value);
		return value.map((item) => redactSecrets(item, seen));
	}
	if (isPlainObject(value)) {
		if (seen.has(value)) {
			return "[Circular]";
		}
		seen.add(value);
		const out: Record<string, unknown> = {};
		for (const [key, entry] of Object.entries(value)) {
			out[key] = SECRET_KEYS_LOWER.has(key.toLowerCase())
				? "[Redacted]"
				: redactSecrets(entry, seen);
		}
		return out;
	}
	return value;
}

export const REDACT_PATHS: string[] = [
	// Headers on a logged request object.
	"req.headers.authorization",
	"req.headers.Authorization",
	'req.headers["x-auth-token"]',
	'req.headers["X-Auth-Token"]',
	"*.headers.authorization",
	"*.headers.Authorization",
	'*.headers["x-auth-token"]',
	'*.headers["X-Auth-Token"]',
	"headers.authorization",
	"headers.Authorization",
	'headers["x-auth-token"]',
	'headers["X-Auth-Token"]',
	// Bare authorization header value.
	"authorization",
	"Authorization",
	// Secret-bearing fields, top-level, one level deep, and any depth.
	...SECRET_FIELD_NAMES.flatMap((name) => [name, `*.${name}`, `**.${name}`]),
];

export type LoggerDestination = pino.DestinationStream;

function defaultLevel(): string {
	if (process.env.LOG_LEVEL) {
		return process.env.LOG_LEVEL;
	}
	return process.env.NODE_ENV === "test" ? "silent" : "info";
}

/**
 * Create a logger, optionally writing to a custom destination stream
 * (used by tests to capture output). When a destination is supplied and no
 * level is given, defaults to `info` so captured output is observable even
 * under `NODE_ENV=test` (where the process-wide singleton is silent).
 */
export function createLogger(
	destination?: LoggerDestination,
	level?: string
): pino.Logger {
	const options: pino.LoggerOptions = {
		level: level ?? (destination ? "info" : defaultLevel()),
		redact: {
			paths: REDACT_PATHS,
			censor: "[Redacted]",
		},
		formatters: {
			log: (object: Record<string, any>) =>
				redactSecrets(object) as Record<string, any>,
		},
	};
	return destination ? pino(options, destination) : pino(options);
}

const logger: pino.Logger = createLogger();

/**
 * Child logger bound to a request's id (`req.id`, set by the request-id
 * middleware in server.ts). Falls back to the `x-request-id` header, then to
 * the root logger child without an id.
 */
export function requestLogger(req: any): pino.Logger {
	const requestId: string | undefined =
		req?.id ?? req?.headers?.["x-request-id"] ?? req?.headers?.["X-Request-Id"];
	return requestId ? logger.child({ requestId }) : logger;
}

/**
 * Return the per-request logger attached by the server middleware (`req.log`)
 * when present, otherwise a fresh child carrying the request id.
 */
export function getRequestLogger(req: any): pino.Logger {
	if (req?.log && typeof req.log.info === "function") {
		return req.log;
	}
	return requestLogger(req);
}

/** Express middleware: attach `req.log` (child logger with `requestId`). */
export function assignRequestLogger(req: any, _res: any, next: any): void {
	req.log = requestLogger(req);
	if (typeof next === "function") {
		next();
	}
}

export default logger;
