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
 * Admin endpoint to set a user as admin using an email address
 */
router.patch(
	"/setAdmin",
	[
		check(
			"Email",
			"Please provide the email address of the user that you want to set an admin as"
		).isEmail(),
		check("IsAdmin", "Please set true or false").isBoolean(),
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
			const { Email, IsAdmin } = req.body;
			let isAdminValue: boolean;
			if (typeof IsAdmin === "boolean") {
				isAdminValue = IsAdmin;
			} else if (IsAdmin === "true") {
				isAdminValue = true;
			} else if (IsAdmin === "false") {
				isAdminValue = false;
			} else {
				return res
					.status(400)
					.json({ msg: "Please set true or false" });
			}
			const updatedUser = await prisma.user.update({
				where: {
					email: Email,
				},
				data: {
					isAdmin: isAdminValue
				}
			});

			if (!updatedUser) {
				return res.status(404).json({ msg: "No user found" });
			}

			return res.status(200).json({ msg: "Successfully set admin to " + isAdminValue });
		} catch (error) {
			if ((error as any)?.code === "P2025") {
				return res.status(404).json({ msg: "No user found" });
			}
			return res.status(500).json({ msg: "Something went wrong." });
		}
	}
);

export default router;
