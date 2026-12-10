import jwt from "jsonwebtoken";
import config from "config";
import { PrismaClient } from "@prisma/client";
import PrismaSingleton from "../classes/PrismaSingleton";
import prisma from "../classes/PrismaSingleton";

// const prisma: PrismaClient = PrismaSingleton.getPrisma();

const Auth = async (req, res, next) => {
	try {
		// Get token from headers
		const token = req.header("x-auth-token");

		// Check if no token is provided
		if (!token) {
			return res
				.status(401)
				.json({ msg: "No token provided. Authorization denied." });
		}

		// Get user whose token match in mongo
		const user = await prisma.user.findUnique({
			where: { token: token }
		});

		if (!user) {
			return res.status(401).json({
				msg: "Token is not valid. It might have expired. Please relogin.",
			});
		}

		// Check token has not expired
		if (user.tokenExpiryDate > new Date()) {
			req.user = user;
			return next();
		}

		// If expired
		return res
			.status(401)
			.json({ msg: "Token has expired. Please re-login." });
	} catch (error) {
		return res.status(401).json({
			msg: "Token is not valid. It might have expired. Please relogin.",
		});
	}

	// Verify token
	// try {
	// 	const decoded = jwt.verify(token, config.get("jwtSecret"));
	// 	req.user = decoded.user;
	// 	next();
	// } catch (error) {
	// 	return res.status(401).json({ msg: "Token is not valid" });
	// }
};

export default Auth;
