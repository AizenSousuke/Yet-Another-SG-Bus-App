import { User } from './../../node_modules/.prisma/client/index.d';
import express from "express";
const router = express.Router();
import authMiddleware from "../../middleware/auth";
import bcrypt from "bcryptjs";
import argon2 from "argon2";
import config from "config";
import { check, validationResult } from "express-validator";
import passport from "passport";
import { rateLimit } from "express-rate-limit";
import { randomBytes, createHash } from "crypto";
import prisma from "../../classes/PrismaSingleton";
import {
	ARGON2ID_OPTIONS,
	hashPassword,
	issueToken,
	lookupToken,
	revokeToken,
	rotateToken,
} from "../../util/tokens";

// Strict limiter for credential/token-check endpoints
const strictAuthLimiter = rateLimit({
	windowMs: 15 * 60 * 1000,
	limit: 10,
	standardHeaders: true,
	legacyHeaders: false,
});

// Token lifetime now lives in util/tokens (single resolver shared with
// AuthToken expiry); re-exported here for existing importers/tests.
export { getTokenExpirySeconds } from "../../util/tokens";

function getFrontendLink(): string {
	if (process.env.FRONTEND_LINK) {
		return process.env.FRONTEND_LINK;
	}
	try {
		return String(config.get("FRONTEND_LINK") ?? "");
	} catch {
		return "";
	}
}

// One-time deep-link codes for the Facebook callback redirect (G6).
// In-memory, single-instance only: codes are lost on restart/redeploy and
// are not shared across replicas. That is acceptable for a 60s single-use
// code; move to a shared store (e.g. Redis) if this ever runs multi-instance.
// Keys are SHA-256(code) hex digests — raw codes are never stored or logged.
export const EXCHANGE_CODE_TTL_MS = 60_000;

type ExchangeEntry = { token: string; expiresAt: number };

export const exchangeCodes = new Map<string, ExchangeEntry>();

export function hashExchangeCode(code: string): string {
	return createHash("sha256").update(code).digest("hex");
}

export function pruneExpiredExchangeCodes(now: number = Date.now()): void {
	exchangeCodes.forEach((entry, key) => {
		if (entry.expiresAt <= now) {
			exchangeCodes.delete(key);
		}
	});
}

export function storeExchangeCode(
	token: string,
	now: number = Date.now()
): string {
	pruneExpiredExchangeCodes(now);
	const code = randomBytes(32).toString("hex");
	exchangeCodes.set(hashExchangeCode(code), {
		token,
		expiresAt: now + EXCHANGE_CODE_TTL_MS,
	});
	return code;
}

export function consumeExchangeCode(
	code: unknown,
	now: number = Date.now()
): string | undefined {
	if (typeof code !== "string" || code.length === 0) {
		return undefined;
	}
	pruneExpiredExchangeCodes(now);
	const key = hashExchangeCode(code);
	const entry = exchangeCodes.get(key);
	// Single-use: delete on first presentation, expired or not.
	exchangeCodes.delete(key);
	if (!entry || entry.expiresAt <= now) {
		return undefined;
	}
	return entry.token;
}

export const exchangeHandler = (req: any, res: any) => {
	try {
		const token = consumeExchangeCode(req.body?.code);
		if (!token) {
			return res.status(401).json({ msg: "Invalid or expired code" });
		}
		return res.status(200).json({ token });
	} catch {
		return res.status(500).json({ msg: "Server error" });
	}
};

router.get('/test', async (req: any, res) => {
	return res.status(200).json("OK");
})

/**
 * Using the auth middleware to check the json web token
 */
router.get("/", authMiddleware, async (req: any, res) => {
	try {
		const user = await prisma.user.findUnique({
			where: {
				id: req.user.id,
			},
			select: {
				id: true,
				name: true,
				email: true,
				avatar: true,
				isAdmin: true,
				createdAt: true,
				updatedAt: true,
			},
		});
		if (!user) {
			return res.status(401).json({ msg: "No user is logged in" });
		}

		return res.status(200).json({ msg: user });
	} catch (error) {
		res.status(500).json({ msg: "Server error" });
	}
});

/**
 * Authentication endpoint for facebook login
 */
router.get(
	"/facebook",
	passport.authenticate("facebook", { scope: ["email"] })
);

/**
 * Callback url for facebook login
 */
router.get(
	"/facebook/callback",
	passport.authenticate("facebook", {
		scope: ["email"],
	}),
	(req: any, res) => {
		const issueCodeAndRedirect = async () => {
			try {
				if (!req.user?.email) {
					throw new Error("Missing authenticated user");
				}
				// Issue a fresh opaque token for this user (its hash is
				// stored in AuthToken; the Facebook access token is
				// never persisted as a credential).
				let userId: string | undefined = req.user.id;
				if (!userId) {
					const dbUser = await prisma.user.findUnique({
						where: { email: req.user.email },
					});
					userId = dbUser?.id;
				}
				if (!userId) {
					throw new Error("Missing authenticated user");
				}
				const opaqueToken = await issueToken(userId, "facebook");

				// Never put the token in the URL: hand the app a one-time
				// code instead, exchanged once at POST /auth/exchange.
				const code = storeExchangeCode(opaqueToken);
				const redirectURL = getFrontendLink() + `?code=${code}`;
				return res.status(302).redirect(
					// Redirect back to app
					redirectURL
				);
			} catch {
				if (!res.headersSent) {
					return res.status(500).json({ msg: "Server error" });
				}
			}
		};

		try {
			if (typeof req.session?.save === "function") {
				req.session.save(() => {
					void issueCodeAndRedirect();
				});
			} else {
				void issueCodeAndRedirect();
			}
		} catch {
			if (!res.headersSent) {
				return res.status(500).json({ msg: "Server error" });
			}
		}
	}
);

/**
 * Exchange a one-time deep-link code for the session token it was issued
 * with. Single-use; valid for 60s. See the in-memory store note above.
 */
router.post("/exchange", strictAuthLimiter, exchangeHandler);

/**
 * Check token expiry endpoint
 */
router.get("/checkTokenExpiry", strictAuthLimiter, async (req: any, res) => {
	try {
		if (!req.header("x-auth-token")) {
			return res
				.status(200)
				.json({ msg: "Token has expired", expired: true });
		}

		const authToken = await lookupToken(req.header("x-auth-token"));

		if (!authToken?.user) {
			return res.status(200).json({ msg: "Cannot find user", expired: true });
		}

		const DateToday = new Date(Date.now());
		const ExpiryDate = new Date(authToken.expiresAt);
		if (DateToday > ExpiryDate) {
			return res
				.status(200)
				.json({ msg: "Token has expired", expired: true });
		}

		return res
			.status(200)
			.json({ msg: "Token has not expired", expired: false });
	} catch (error) {
		return res.status(500).json({ msg: "Server error" });
	}
});

/**
 * Logs the current user out
 */
export const logoutHandler = async (req: any, res) => {
	// Revoke the presented opaque token when we can resolve a user
	// (session user or x-auth-token header). GET /logout may be
	// unauthenticated, so this is best-effort and must never crash.
	try {
		const presentedToken =
			typeof req.header === "function"
				? req.header("x-auth-token")
				: undefined;
		let email = req.user?.email;
		if (!email && presentedToken) {
			try {
				const row = await lookupToken(presentedToken);
				email = row?.user?.email;
			} catch {
				// Best-effort resolution only.
			}
		}
		if (presentedToken) {
			try {
				await revokeToken(presentedToken);
			} catch {
				// Best-effort revocation; session destroy below still runs.
			}
		}
		if (email) {
			try {
				// Clear any legacy plaintext-token column for this user.
				await prisma.user.update({
					where: { email: email },
					data: {
						token: null,
						tokenExpiryDate: new Date(Date.now() - 1000),
					},
				});
			} catch {
				// Best-effort legacy cleanup only.
			}
		}
	} catch (error) {
		// Best-effort token revocation; still destroy the session below.
	}

	// Destroy session best-effort. Passport >=0.6 requires this callback;
	// its error (if any) is ignored — DB revocation above already happened
	// and the session destroy + response below must still run.
	try {
		// Only call Passport logout for a real Passport session. On a
		// DB-token-only request (no session login) Passport throws
		// asynchronously inside its session manager (regenerate of an
		// undefined session), escaping this try/catch. The DB token
		// above is already revoked and the session destroy below runs
		// regardless.
		const hasPassportSession =
			typeof req.isAuthenticated === "function"
				? req.isAuthenticated()
				: !!req.session?.passport?.user;
		if (hasPassportSession && typeof req.logout === "function") {
			req.logout(() => {
				// Intentionally empty: callback errors must not block logout.
			});
		}
	} catch (error) {
		// Ignore; session destroy below is also best-effort.
	}
	try {
		if (req.session) {
			req.session.destroy(() => {});
		}
	} catch (error) {
		// Ignore; always respond below.
	}

	return res.status(200).json(true);
};

router.get("/logout", logoutHandler);
router.post("/logout", logoutHandler);

/**
 * Rotate an opaque token: the presented (still-valid) token is revoked
 * and a fresh one issued. FE auto-refresh wiring is out of scope (G15).
 */
const refreshTokenHandler = async (req: any, res: any) => {
	try {
		// Accept the token from the body (G14 contract) or from the auth
		// header (G15 FE sends it via the x-auth-token interceptor).
		const header = req.headers?.["x-auth-token"];
		const token =
			req.body?.token ?? (typeof header === "string" ? header : undefined);
		if (typeof token !== "string" || token.length === 0) {
			return res
				.status(401)
				.json({ msg: "Invalid or expired token" });
		}
		const newToken = await rotateToken(token);
		if (!newToken) {
			return res
				.status(401)
				.json({ msg: "Invalid or expired token" });
		}
		return res.status(200).json({ token: newToken });
	} catch (error) {
		return res.status(500).json({ msg: "Server error" });
	}
};

router.post("/refresh", strictAuthLimiter, refreshTokenHandler);
// G15 surface alias: the REST redesign documented POST /auth/token/refresh.
// Both paths run the same opaque-token rotation (G14 model).
router.post("/token/refresh", strictAuthLimiter, refreshTokenHandler);

/**
 * Sign in with email and password then returns an opaque token
 */
router.post(
	"/signin",
	strictAuthLimiter,
	[
		check(
			"Email",
			"Email is required. Please enter a valid email."
		).isEmail(),
		check("Password", "Password is required").exists(),
	],
	async (req: any, res) => {
		try {
			const errors = validationResult(req);
			if (!errors.isEmpty()) {
				return res.status(400).json({ msg: errors.array() });
			}

			const { Email, Password } = req.body;

			const user = await prisma.user.findFirst(
				{
					where: {
						email: Email,
					}
				});

			if (!user) {
				return res.status(401).json({ msg: "Invalid credentials" });
			}

			// Social-only accounts (e.g. Facebook users created with
			// password: "") can never password-sign-in. Guard before
			// any hash comparison of an empty stored password.
			if (!user.password) {
				return res.status(401).json({ msg: "Invalid credentials" });
			}

			const storedPassword: string = user.password;
			let isMatch = false;
			let needsRehash = false;
			if (/^\$2[aby]\$/.test(storedPassword)) {
				// Legacy bcrypt hash: verify, then migrate to Argon2id.
				isMatch = await bcrypt.compare(Password, storedPassword);
				needsRehash = isMatch;
			} else {
				try {
					isMatch = await argon2.verify(storedPassword, Password);
				} catch {
					isMatch = false;
				}
				if (isMatch) {
					try {
						needsRehash = argon2.needsRehash(
							storedPassword,
							ARGON2ID_OPTIONS
						);
					} catch {
						needsRehash = false;
					}
				}
			}

			if (!isMatch) {
				return res.status(401).json({ msg: "Invalid credentials" });
			}

			if (needsRehash) {
				// Rehash-on-login migration to Argon2id.
				const newHash = await hashPassword(Password);
				await prisma.user.update({
					where: { id: user.id },
					data: { password: newHash },
				});
			}

			const token = await issueToken(user.id);
			return res.json({ token });
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	}
);

export default router;
