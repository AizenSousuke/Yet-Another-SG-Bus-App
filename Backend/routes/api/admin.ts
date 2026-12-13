import express from "express";
const router = express.Router();
import auth from "../../middleware/auth";
import { check, validationResult } from "express-validator";
import prisma from "../../classes/PrismaSingleton";

router.get("/", auth, async (req: any, res) => {
	if (!req.user?.isAdmin) {
		return res
			.status(403)
			.json({ msg: "You must be an admin to do this" });
	}
	return res.status(200).json({ msg: "Ok" });
});

/**
 * Admin endpoint to patch a user by id (role and/or profile fields).
 * Body (all optional, at least one required): { IsAdmin/isAdmin, Name/name,
 * Email/email, Avatar/avatar }.
 * (Formerly the set-admin PATCH keyed by an Email in the body; the
 * target is now :id in the path instead of an email in the body.)
 * Validation runs before the admin gate (400 beats 403, as before);
 * a missing user (Prisma P2025) maps to 404, as before.
 */
router.patch(
	"/users/:id",
	[
		check("IsAdmin", "Please set true or false").optional().isBoolean(),
		check("isAdmin", "Please set true or false").optional().isBoolean(),
		check("Name", "Name must be a non-empty string").optional().isString().not().isEmpty(),
		check("name", "Name must be a non-empty string").optional().isString().not().isEmpty(),
		check("Email", "Please include a valid email").optional().isEmail(),
		check("email", "Please include a valid email").optional().isEmail(),
		check("Avatar", "Avatar must be a string").optional().isString(),
		check("avatar", "Avatar must be a string").optional().isString(),
	],
	auth,
	async (req: any, res) => {
		try {
			const errors = validationResult(req);
			if (!errors.isEmpty()) {
				return res.status(400).json({ msg: errors.array() });
			}
			if (!req.user.isAdmin) {
				return res
					.status(403)
					.json({ msg: "You must be an admin to do this" });
			}

			const data: {
				isAdmin?: boolean;
				name?: string;
				email?: string;
				avatar?: string;
			} = {};

			const rawIsAdmin = req.body?.IsAdmin ?? req.body?.isAdmin;
			if (rawIsAdmin !== undefined) {
				if (typeof rawIsAdmin === "boolean") {
					data.isAdmin = rawIsAdmin;
				} else if (rawIsAdmin === "true") {
					data.isAdmin = true;
				} else if (rawIsAdmin === "false") {
					data.isAdmin = false;
				} else {
					return res
						.status(400)
						.json({ msg: "Please set true or false" });
				}
			}

			const name = req.body?.Name ?? req.body?.name;
			if (name !== undefined) {
				data.name = name;
			}

			const email = req.body?.Email ?? req.body?.email;
			if (email !== undefined) {
				data.email = email;
			}

			const avatar = req.body?.Avatar ?? req.body?.avatar;
			if (avatar !== undefined) {
				data.avatar = avatar;
			}

			if (Object.keys(data).length === 0) {
				return res.status(400).json({
					msg: "Provide at least one of IsAdmin, Name, Email or Avatar to update",
				});
			}

			const updatedUser = await prisma.user.update({
				where: {
					id: req.params.id,
				},
				data: data,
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

			if (!updatedUser) {
				return res.status(404).json({ msg: "No user found" });
			}

			if (data.isAdmin !== undefined) {
				return res.status(200).json({
					msg: "Successfully set admin to " + data.isAdmin,
					user: updatedUser,
				});
			}

			return res.status(200).json({
				msg: "Successfully updated user",
				user: updatedUser,
			});
		} catch (error) {
			if ((error as any)?.code === "P2025") {
				return res.status(404).json({ msg: "No user found" });
			}
			return res.status(500).json({ msg: "Something went wrong." });
		}
	}
);

export default router;
