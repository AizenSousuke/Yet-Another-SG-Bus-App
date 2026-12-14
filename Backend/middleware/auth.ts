import { lookupToken, verifyToken } from "../util/tokens";

// Opaque token model: only the SHA-256 hash of the presented secret is stored — no JWT is verified.
// Legacy plaintext User.token values are rejected (the hashed lookup misses them).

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

		const verified = await verifyToken(token);

		if (!verified?.user) {
			// Preserve the distinct expired message: a hashed row that
			// exists but is past expiresAt is "expired", anything else
			// (garbage, revoked, legacy) is "not valid".
			let expired = false;
			try {
				const row = await lookupToken(token);
				expired =
					!!row && new Date(row.expiresAt).getTime() <= Date.now();
			} catch {
				expired = false;
			}
			if (expired) {
				return res
					.status(401)
					.json({ msg: "Token has expired. Please re-login." });
			}
			return res.status(401).json({
				msg: "Token is not valid. It might have expired. Please relogin.",
			});
		}

		req.user = verified.user;
		req.authToken = verified;
		return next();
	} catch (error) {
		return res.status(401).json({
			msg: "Token is not valid. It might have expired. Please relogin.",
		});
	}
};

export default Auth;
