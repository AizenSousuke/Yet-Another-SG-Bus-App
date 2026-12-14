import { z } from "zod";

// Boot-validated environment (G10). Resolution order per field is
// `process.env` first, then the legacy `config` package value, so existing
// local `Backend/config/*.json` setups keep working during the transition.
// Validation failures throw an error naming the offending FIELDS ONLY --
// secret values are never included in the message (or logged anywhere).
// When NODE_ENV=test the module never throws on missing values (test suites
// import route modules without a full environment); safe test-only
// placeholders are supplied instead.

const isTest = process.env.NODE_ENV === "test";

type RawValue = string | number | undefined;

function legacyConfigValue(key: string): RawValue {
	try {
		// Lazy/defensive require: the `config` package throws at import time
		// when Backend/config is absent or malformed. Treat that as "no legacy
		// value" rather than crashing boot/tests that rely on process.env only.
		const config = require("config");
		if (config && typeof config.has === "function" && !config.has(key)) {
			return undefined;
		}
		const value =
			config && typeof config.get === "function"
				? config.get(key)
				: config?.[key];
		return typeof value === "string" || typeof value === "number"
			? value
			: undefined;
	} catch (error) {
		return undefined;
	}
}

function pick(...values: RawValue[]): RawValue {
	for (const value of values) {
		if (value === undefined || value === null || value === "") {
			continue;
		}
		return value;
	}
	return undefined;
}

// In test mode an unusable numeric value falls back to the schema default
// instead of failing; in non-test mode the raw value reaches the strict
// schema so the field is reported by name.
function numericValue(
	raw: RawValue,
	options: { integer?: boolean; max?: number } = {}
): RawValue {
	if (raw === undefined || raw === "") {
		return undefined;
	}
	if (!isTest) {
		return raw;
	}
	const num = Number(raw);
	if (
		!Number.isFinite(num) ||
		num <= 0 ||
		(options.integer && !Number.isInteger(num)) ||
		(options.max !== undefined && num > options.max)
	) {
		return undefined;
	}
	return raw;
}

const candidate = {
	DATABASE_URL: pick(process.env.DATABASE_URL),
	JWT_SECRET: pick(
		process.env.JWT_SECRET,
		process.env.jwtSecret,
		legacyConfigValue("jwtSecret")
	),
	SESSION_SECRET: pick(process.env.SESSION_SECRET),
	FACEBOOK_APP_ID: pick(
		process.env.FACEBOOK_APP_ID,
		legacyConfigValue("FACEBOOK_APP_ID")
	),
	FACEBOOK_APP_SECRET: pick(
		process.env.FACEBOOK_APP_SECRET,
		legacyConfigValue("FACEBOOK_APP_SECRET")
	),
	FACEBOOK_CALLBACK_URL: pick(
		process.env.FACEBOOK_CALLBACK_URL,
		legacyConfigValue("FACEBOOK_CALLBACK_URL")
	),
	FRONTEND_LINK: pick(
		process.env.FRONTEND_LINK,
		legacyConfigValue("FRONTEND_LINK")
	),
	LTA_API_KEY: pick(
		process.env.LTA_API_KEY,
		process.env.LTADataMallAPI,
		legacyConfigValue("LTADataMallAPI")
	),
	TOKEN_EXPIRY_DAYS: numericValue(
		pick(process.env.TOKEN_EXPIRY_DAYS, legacyConfigValue("TOKEN_EXPIRY_DAYS")),
		{ integer: true }
	),
	MAX_DISTANCE_IN_METRES: numericValue(
		pick(
			process.env.MAX_DISTANCE_IN_METRES,
			legacyConfigValue("MAX_DISTANCE_IN_METRES")
		)
	),
	PORT: numericValue(pick(process.env.PORT), { integer: true, max: 65535 }),
	NODE_ENV: pick(process.env.NODE_ENV),
	CORS_ORIGINS: pick(process.env.CORS_ORIGINS),
	SESSION_STORE: pick(process.env.SESSION_STORE),
};

const strictSchema = z
	.object({
		DATABASE_URL: z.string().min(1),
		JWT_SECRET: z.string().min(32),
		SESSION_SECRET: z.string().min(32),
		FACEBOOK_APP_ID: z.string().min(1),
		FACEBOOK_APP_SECRET: z.string().min(1),
		FACEBOOK_CALLBACK_URL: z.string().min(1),
		FRONTEND_LINK: z.string().min(1),
		LTA_API_KEY: z.string().min(1),
		TOKEN_EXPIRY_DAYS: z.coerce.number().int().positive().default(1),
		MAX_DISTANCE_IN_METRES: z.coerce.number().positive().default(300),
		PORT: z.coerce.number().int().min(1).max(65535).default(8080),
		NODE_ENV: z.string().min(1).default("development"),
		CORS_ORIGINS: z.string().default(""),
		SESSION_STORE: z.enum(["memory", "mongo"]).default("memory"),
	})
	.refine((data) => data.SESSION_SECRET !== data.JWT_SECRET, {
		message: "SESSION_SECRET must differ from JWT_SECRET",
		path: ["SESSION_SECRET"],
	});

const lenientSchema = z.object({
	DATABASE_URL: z.string().min(1).optional(),
	JWT_SECRET: z.string().optional(),
	SESSION_SECRET: z.string().optional(),
	FACEBOOK_APP_ID: z.string().min(1).optional(),
	FACEBOOK_APP_SECRET: z.string().min(1).optional(),
	FACEBOOK_CALLBACK_URL: z.string().min(1).optional(),
	FRONTEND_LINK: z.string().min(1).optional(),
	LTA_API_KEY: z.string().min(1).optional(),
	TOKEN_EXPIRY_DAYS: z.coerce.number().int().positive().default(1),
	MAX_DISTANCE_IN_METRES: z.coerce.number().positive().default(300),
	PORT: z.coerce.number().int().min(1).max(65535).default(8080),
	NODE_ENV: z.string().min(1).optional(),
	CORS_ORIGINS: z.string().default(""),
	SESSION_STORE: z.string().optional(),
});

export interface EnvConfig {
	DATABASE_URL?: string;
	JWT_SECRET?: string;
	SESSION_SECRET?: string;
	FACEBOOK_APP_ID?: string;
	FACEBOOK_APP_SECRET?: string;
	FACEBOOK_CALLBACK_URL?: string;
	FRONTEND_LINK?: string;
	LTA_API_KEY?: string;
	TOKEN_EXPIRY_DAYS: number;
	MAX_DISTANCE_IN_METRES: number;
	PORT: number;
	NODE_ENV: string;
	CORS_ORIGINS: string;
	SESSION_STORE: "memory" | "mongo";
	corsOrigins: string[];
}

function parseEnv(): EnvConfig {
	const result = (isTest ? lenientSchema : strictSchema).safeParse(candidate);
	if (!result.success) {
		const fields = Array.from(
			new Set(
				result.error.issues.map((issue) =>
					issue.path.length > 0 ? issue.path.join(".") : "env"
				)
			)
		);
		// Field names only: never embed issue values or the raw error text.
		throw new Error(
			`Invalid environment configuration. Missing or invalid field(s): ${fields.join(
				", "
			)}`
		);
	}
	return result.data as unknown as EnvConfig;
}

const parsed = parseEnv();

// Test-only placeholders (not real secrets): let modules import/boot under
// NODE_ENV=test without a full environment. Never used outside test mode.
const TEST_JWT_SECRET = "test-only-jwt-secret-placeholder-0123456789";
const TEST_SESSION_SECRET = "test-only-session-secret-placeholder-0123456";

const jwtSecret =
	isTest && (!parsed.JWT_SECRET || parsed.JWT_SECRET.length < 32)
		? TEST_JWT_SECRET
		: parsed.JWT_SECRET;

let sessionSecret =
	isTest && (!parsed.SESSION_SECRET || parsed.SESSION_SECRET.length < 32)
		? TEST_SESSION_SECRET
		: parsed.SESSION_SECRET;
if (isTest && sessionSecret !== undefined && sessionSecret === jwtSecret) {
	sessionSecret = TEST_SESSION_SECRET;
}

const corsOrigins = (parsed.CORS_ORIGINS ?? "")
	.split(",")
	.map((origin) => origin.trim())
	.filter((origin) => origin.length > 0);

export const env: EnvConfig = {
	DATABASE_URL: isTest && !parsed.DATABASE_URL
		? "mongodb://127.0.0.1:27017/yasgba-test"
		: parsed.DATABASE_URL,
	JWT_SECRET: jwtSecret,
	SESSION_SECRET: sessionSecret,
	FACEBOOK_APP_ID: isTest && !parsed.FACEBOOK_APP_ID
		? "test-facebook-app-id"
		: parsed.FACEBOOK_APP_ID,
	FACEBOOK_APP_SECRET: isTest && !parsed.FACEBOOK_APP_SECRET
		? "test-facebook-app-secret"
		: parsed.FACEBOOK_APP_SECRET,
	FACEBOOK_CALLBACK_URL: isTest && !parsed.FACEBOOK_CALLBACK_URL
		? "http://localhost:8080/api/auth/facebook/callback"
		: parsed.FACEBOOK_CALLBACK_URL,
	FRONTEND_LINK: isTest && !parsed.FRONTEND_LINK
		? "exp+yasgba://test"
		: parsed.FRONTEND_LINK,
	LTA_API_KEY: isTest && !parsed.LTA_API_KEY
		? "test-lta-api-key"
		: parsed.LTA_API_KEY,
	TOKEN_EXPIRY_DAYS: parsed.TOKEN_EXPIRY_DAYS,
	MAX_DISTANCE_IN_METRES: parsed.MAX_DISTANCE_IN_METRES,
	PORT: parsed.PORT,
	NODE_ENV: parsed.NODE_ENV ?? (isTest ? "test" : "development"),
	CORS_ORIGINS: parsed.CORS_ORIGINS ?? "",
	SESSION_STORE: parsed.SESSION_STORE === "mongo" ? "mongo" : "memory",
	corsOrigins,
};

export type Env = EnvConfig;

export default env;
