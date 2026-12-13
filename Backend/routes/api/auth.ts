import { User } from './../../node_modules/.prisma/client/index.d';
import express from "express";
const router = express.Router();
import authMiddleware from "../../middleware/auth";
import bcrypt from "bcryptjs";
import config from "config";
import jwt from "jsonwebtoken";
import { check, validationResult } from "express-validator";
import passport from "passport";
import { rateLimit } from "express-rate-limit";
import { randomBytes, createHash } from "crypto";
import prisma from "../../classes/PrismaSingleton";

// Strict limiter for credential/token-check endpoints
const strictAuthLimiter = rateLimit({
	windowMs: 15 * 60 * 1000,
	limit: 10,
	standardHeaders: true,
	legacyHeaders: false,
});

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
 * Token lifetime in seconds. Env TOKEN_EXPIRY_DAYS wins, then the legacy
 * config value, then a 1-day default. Used for both the JWT `expiresIn`
 * and the DB tokenExpiryDate so the two never drift apart.
 */
export function getTokenExpirySeconds(): number {
	const fromEnv = parsePositiveDays(process.env.TOKEN_EXPIRY_DAYS);
	if (fromEnv !== undefined) {
		return Math.round(fromEnv * 86400);
	}
	try {
		const fromConfig = parsePositiveDays(config.get("TOKEN_EXPIRY_DAYS"));
		if (fromConfig !== undefined) {
			return Math.round(fromConfig * 86400);
		}
	} catch {
		// Config absent/invalid: fall through to the default.
	}
	return 86400;
}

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
				if (!req.user?.email || !req.user?.token) {
					throw new Error("Missing authenticated user");
				}
				// Update user token
				await prisma.user.update({
					where: {
						email: req.user.email
					},
					data: {
						token: req.user.token
					}
				});

				// Never put the token in the URL: hand the app a one-time
				// code instead, exchanged once at POST /auth/exchange.
				const code = storeExchangeCode(req.user.token);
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

		const user = await prisma.user.findFirst({
			where: {
				token: req.header("x-auth-token"),
			}
		});

		if (!user) {
			return res.status(200).json({ msg: "Cannot find user", expired: true });
		}

		const DateToday = new Date(Date.now());
		const ExpiryDate = new Date(user.tokenExpiryDate);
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
	// Revoke the DB token when we can resolve a user (session user or
	// x-auth-token header). GET /logout may be unauthenticated, so this
	// is best-effort and must never crash the handler.
	try {
		let email = req.user?.email;
		if (!email) {
			const token = req.header("x-auth-token");
			if (token) {
				const userByToken = await prisma.user.findUnique({
					where: { token: token },
				});
				email = userByToken?.email;
			}
		}
		if (email) {
			await prisma.user.update({
				where: { email: email },
				data: {
					token: null,
					tokenExpiryDate: new Date(Date.now() - 1000),
				},
			});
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
 * Refresh the authenticated user's token (G15).
 *
 * Minimal rotation on the CURRENT model: issue a new DB token + expiry
 * for the authenticated user and invalidate the old token (the single
 * User.token column is overwritten, and authMiddleware looks tokens up
 * by exact match, so the old token stops working immediately).
 * The full G14 design — verified short-lived JWT plus rotating hashed
 * refresh tokens (or opaque hashed per-device tokens) — is pending
 * Sprint 1; do not add new schema fields for this endpoint until then.
 */
export const refreshTokenHandler = async (req: any, res: any) => {
	try {
		const payload = {
			user: {
				Id: req.user.id,
				IsAdmin: req.user.isAdmin,
			},
		};

		const tokenExpiresIn = getTokenExpirySeconds();

		let token: string;
		try {
			token = jwt.sign(
				payload,
				process.env.jwtSecret ?? config.get("jwtSecret"),
				{
					expiresIn: tokenExpiresIn,
					// A fresh jwtid guarantees the rotated token differs from
					// the current one even when both are issued inside the
					// same second (JWT iat granularity) — otherwise the
					// "old" token would still match User.token in the DB.
					jwtid: randomBytes(16).toString("hex"),
				}
			);
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}

		// Calculate the token expiration date (mirrors signin, so the JWT
		// expiry and DB tokenExpiryDate never drift apart)
		const expirationDate = new Date();
		expirationDate.setSeconds(
			expirationDate.getSeconds() + tokenExpiresIn
		);

		try {
			await prisma.user.update({
				where: {
					id: req.user.id,
				},
				data: {
					token: token,
					tokenExpiryDate: expirationDate,
				},
			});
		} catch (updateError) {
			return res.status(500).json({ msg: "Server error" });
		}

		return res.status(200).json({ token });
	} catch (error) {
		return res.status(500).json({ msg: "Server error" });
	}
};

router.post("/token/refresh", authMiddleware, refreshTokenHandler);

/**
 * Sign in with email and password then returns jwt_token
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

			const isMatch = await bcrypt.compare(Password, user.password);

			if (!isMatch) {
				return res.status(401).json({ msg: "Invalid credentials" });
			}

			// Return jsonwebtoken (so user can log in straightaway)
			const payload = {
				user: {
					Id: user.id,
					IsAdmin: user.isAdmin,
				},
			};

			const tokenExpiresIn = getTokenExpirySeconds();

			jwt.sign(
				payload,
				process.env.jwtSecret ?? config.get("jwtSecret"),
				{ expiresIn: tokenExpiresIn },
				async (error, token) => {
					if (error) {
						return res.status(500).json({ msg: "Server error" });
					}

					// Calculate the token expiration date
					const expirationDate = new Date();
					expirationDate.setSeconds(
						expirationDate.getSeconds() + tokenExpiresIn
					);

					try {
						// Save token to user entity in db
						await prisma.user.update({
							where: {
								email: Email,
							},
							data: {
								token: token,
								tokenExpiryDate: expirationDate,
								// No refresh token (TODO: Need to generate it above when creating the jwt token)
							}
						}
						);
					} catch (updateError) {
						return res.status(500).json({ msg: "Server error" });
					}

					return res.json({ token });
				}
			);
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	}
);

export default router;
