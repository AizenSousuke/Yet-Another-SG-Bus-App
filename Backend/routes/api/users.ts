import express from "express";
const router = express.Router();
import { check, validationResult } from "express-validator";
import gravatar from "gravatar";
import authMiddleware from "../../middleware/auth";
import prisma from "../../classes/PrismaSingleton";
import { hashPassword, issueToken } from "../../util/tokens";
import { getRequestLogger } from "../../util/logger";
import { sendError, sendList } from "../../util/envelope";
import { parsePagination, prismaPagination } from "../../util/pagination";

const USER_SORT_FIELDS = [
	"id",
	"name",
	"email",
	"createdAt",
	"updatedAt",
] as const;

router.get("/", authMiddleware, async (req: any, res) => {
	try {
		if (!req.user.isAdmin) {
			return sendError(res, 403, "forbidden", "You must be an admin to do this");
		}

		const parsed = parsePagination(req.query, USER_SORT_FIELDS, "createdAt");
		if (parsed.error || !parsed.pagination) {
			return sendError(res, 400, "invalid_pagination", parsed.error ?? "Invalid pagination");
		}
		const pagination = parsed.pagination;

		const [users, total] = await Promise.all([
			prisma.user.findMany({
				select: {
					id: true,
					name: true,
					email: true,
					avatar: true,
					isAdmin: true,
					createdAt: true,
					updatedAt: true,
				},
				...prismaPagination(pagination),
			}),
			prisma.user.count(),
		]);

		return sendList(res, "users", users, total, pagination, {
			msg: "Successfully got the user",
		});
	} catch (error) {
		getRequestLogger(req).error(
			{ errMessage: error instanceof Error ? error.message : "unknown error" },
			"Failed to list users"
		);
		return sendError(res, 500, "internal_error", "Server error");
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

			user = await prisma.user.create({
				data: {
					name: Name,
					email: Email,
					avatar: Avatar,
					password: await hashPassword(Password)
				}
			});

			// Issue an opaque token (hash stored in AuthToken) so the
			// user can log in straightaway; response shape unchanged.
			const token = await issueToken(user.id);
			return res.json({ token });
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
