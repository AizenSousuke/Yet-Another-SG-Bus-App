import { createHash, randomBytes } from "crypto";
import argon2 from "argon2";
import prisma from "../classes/PrismaSingleton";

// Opaque hashed tokens (G14): the client-facing token is a random 32-byte
// secret; only its SHA-256 hash is stored (AuthToken.tokenHash). Plaintext
// tokens are returned exactly once by issueToken/rotateToken and are never
// logged or persisted. Legacy plaintext User.token values are rejected.

export const ARGON2ID_OPTIONS = {
	type: argon2.argon2id,
	memoryCost: 19456,
	timeCost: 2,
	parallelism: 1,
} as const;

export async function hashPassword(password: string): Promise<string> {
	return argon2.hash(password, ARGON2ID_OPTIONS);
}

function parsePositiveDays(value: unknown): number | undefined {
	const days =
		typeof value === "number"
			? value
			: typeof value === "string"
				? Number(value)
				: NaN;
	return Number.isFinite(days) && days > 0 ? days : undefined;
}

/**
 * Token lifetime in days. Env TOKEN_EXPIRY_DAYS wins, then the legacy
 * config value, then a 1-day default — the same resolution pattern auth.ts
 * used for its JWT/DB expiry pair.
 */
export function getTokenExpiryDays(): number {
	const fromEnv = parsePositiveDays(process.env.TOKEN_EXPIRY_DAYS);
	if (fromEnv !== undefined) {
		return fromEnv;
	}
	try {
		// Lazy/defensive require: the config package throws at import time
		// when Backend/config is absent/malformed (see util/env.ts).
		const config = require("config");
		const fromConfig = parsePositiveDays(config?.get?.("TOKEN_EXPIRY_DAYS"));
		if (fromConfig !== undefined) {
			return fromConfig;
		}
	} catch {
		// Config absent/invalid: fall through to the default.
	}
	return 1;
}

export function getTokenExpirySeconds(): number {
	return Math.round(getTokenExpiryDays() * 86400);
}

export function hashToken(plainToken: string): string {
	return createHash("sha256").update(plainToken).digest("hex");
}

export async function issueToken(
	userId: string,
	label?: string
): Promise<string> {
	const plainToken = randomBytes(32).toString("hex");
	const expiresAt = new Date(
		Date.now() + getTokenExpiryDays() * 24 * 60 * 60 * 1000
	);
	await prisma.authToken.create({
		data: {
			userId,
			tokenHash: hashToken(plainToken),
			label: label ?? undefined,
			expiresAt,
		},
	});
	return plainToken;
}

/** Hashed lookup including the owning user. No expiry check, no touch. */
export async function lookupToken(plainToken: unknown): Promise<any | null> {
	if (typeof plainToken !== "string" || plainToken.length === 0) {
		return null;
	}
	return prisma.authToken.findUnique({
		where: { tokenHash: hashToken(plainToken) },
		include: { user: true },
	});
}

const LAST_USED_TOUCH_INTERVAL_MS = 60_000;

export async function verifyToken(plainToken: unknown): Promise<any | null> {
	const row = await lookupToken(plainToken);
	if (!row || !row.user) {
		return null;
	}
	if (new Date(row.expiresAt).getTime() <= Date.now()) {
		return null;
	}
	const now = Date.now();
	const lastUsedAt = row.lastUsedAt ? new Date(row.lastUsedAt).getTime() : 0;
	if (now - lastUsedAt >= LAST_USED_TOUCH_INTERVAL_MS) {
		try {
			await prisma.authToken.update({
				where: { id: row.id },
				data: { lastUsedAt: new Date(now) },
			});
			row.lastUsedAt = new Date(now);
		} catch {
			// Best-effort touch: a failed lastUsedAt write must not
			// invalidate an otherwise valid token.
		}
	}
	return row;
}

export async function revokeToken(plainToken: unknown): Promise<void> {
	if (typeof plainToken !== "string" || plainToken.length === 0) {
		return;
	}
	await prisma.authToken.deleteMany({
		where: { tokenHash: hashToken(plainToken) },
	});
}

export async function revokeAllForUser(userId: string): Promise<void> {
	await prisma.authToken.deleteMany({ where: { userId } });
}

export async function rotateToken(
	plainToken: unknown
): Promise<string | null> {
	const row = await lookupToken(plainToken);
	if (!row || !row.user) {
		return null;
	}
	if (new Date(row.expiresAt).getTime() <= Date.now()) {
		return null;
	}
	await revokeToken(plainToken);
	return issueToken(row.userId, row.label ?? undefined);
}
