import express from "express";
const router = express.Router();
import { check, validationResult } from "express-validator";
import gravatar from "gravatar";
import bcrypt from "bcryptjs";
import config from "config";
import jwt from "jsonwebtoken";
import authMiddleware from "../../middleware/auth";
import PrismaSingleton from "../../classes/PrismaSingleton";
import prisma from "../../classes/PrismaSingleton";
// const prisma = PrismaSingleton.getPrisma();

router.get("/", authMiddleware, async (req: any, res) => {
	try {
		if (!req.user.isAdmin) {
			return res
				.status(403)
				.json({ msg: "You must be an admin to do this" });
		}

		const users = await prisma.user.findMany({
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

		if (!users || users.length === 0) {
			return res.status(404).json({ msg: "No user(s) found" });
		}

		return res
			.status(200)
			.json({ msg: "Successfully got the user", users: users });
	} catch (error) {
		return res.status(500).json({ msg: "Server error" });
	}
});

router.post(
	"/",
	[
		check("Name", "Name is required").not().isEmpty(),
		check("Email", "Please include a valid email").isEmail(),
		check(
			"Password",
			"Please enter a password with 6 or more characters"
		).isLength({ min: 6 }),
	],
	async (req, res) => {
		try {
			const errors = validationResult(req);
			if (!errors.isEmpty()) {
				return res.status(400).json({ errors: errors.array() });
			}
			const { Name, Email, Password } = req.body;

			// See if user exists
			let user = await prisma.user.findFirst({ where: { email: Email } });

			if (user) {
				return res.status(400).json({
					errors: [{ msg: "User already exists" }],
				});
			}

			// Get users gravatar
			const Avatar = gravatar.url(Email, {
				s: "200",
				r: "pg",
				d: "mm",
			});

			// Encrypt password
			const salt = await bcrypt.genSalt(10);

			if (!user) {
				user = await prisma.user.create({
					data: {
						name: Name,
						email: Email,
						avatar: Avatar,
						password: await bcrypt.hash(Password, salt)
					}
				});
			} else {
				user = await prisma.user.update({
					where: {
						id: user.id
					},
					data: {
						name: Name,
						email: Email,
						avatar: Avatar,
						password: await bcrypt.hash(Password, salt)
					}
				});
			}

			// Return jsonwebtoken (so user can log in straightaway)
			const payload = {
				user: {
					id: user.id,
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
								id: user.id,
							},
							data: {
								token: token,
								tokenExpiryDate: expirationDate,
							},
						});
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

router.delete("/", authMiddleware, async (req: any, res) => {
	try {
		const email = req.query.email;

		if (!email || typeof email !== "string") {
			return res.status(400).json({ msg: "Invalid email address" });
		}

		if (!req.user.isAdmin && req.user.email !== email) {
			return res
				.status(403)
				.json({ msg: "You must be an admin to do this" });
		}

		let user = await prisma.user.findFirst({ where: { email: email } });

		if (!user) {
			return res.status(404).json({ msg: "User not found" });
		}

		const deletedUser = await prisma.user.delete({
			where: {
				id: user.id
			}
		});

		return res
			.status(200)
			.json({ msg: `Removed user with email: ${deletedUser.email}` });
	} catch (error) {
		return res.status(500).json({ msg: "Server error" });
	}
});

export default router;
