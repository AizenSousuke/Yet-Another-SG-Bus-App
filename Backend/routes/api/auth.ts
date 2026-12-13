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
import PrismaSingleton from "../../classes/PrismaSingleton";
import prisma from "../../classes/PrismaSingleton";

// const prisma = PrismaSingleton.getPrisma();

// Strict limiter for credential/token-check endpoints
const strictAuthLimiter = rateLimit({
	windowMs: 15 * 60 * 1000,
	limit: 10,
	standardHeaders: true,
	legacyHeaders: false,
});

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
		req.session.save(async (error) => {
			// Update user token
			await prisma.user.update({
				where: {
					email: req.user.email
				},
				data: {
					token: req.user.token
				}
			});

			const redirectURL =
				(process.env.FRONTEND_LINK ?? config.FRONTEND_LINK) +
				`?token=${req.user.token}`;
			return res.status(302).redirect(
				// Redirect back to app
				redirectURL
			);
		});
	}
);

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
const logoutHandler = async (req: any, res) => {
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

	// Destroy session best-effort
	try {
		if (typeof req.logout === "function") {
			req.logout(() => {});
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

			const tokenExpiresIn = 86400;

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
