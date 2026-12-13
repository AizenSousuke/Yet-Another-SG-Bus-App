// The express server
import express from "express";
const app = express();
const PORT = process.env.PORT || 8080;
import { connectDB } from "./db";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import config from "config";
import session from "express-session";
import cookieParser from "cookie-parser";
import prisma, { disconnectPrisma } from "./classes/PrismaSingleton";

// Add self signed key for https
// const https = require("https");
// const fs = require("fs");
// var key = fs.readFileSync(__dirname + "/config/selfsigned.key");
// var cert = fs.readFileSync(__dirname + "/config/selfsigned.crt");
// var options = {
// 	key: key,
// 	cert: cert,
// };

// Passport
import passport from "passport";
const FacebookStrategy = require("passport-facebook").Strategy;

// Connect Database
(async () => {
	await connectDB();

	if (process.env.NODE_ENV !== "test") {
		// To get HTTPS
		// var server = https.createServer(options, app);
		// server.listen(PORT, (error, result) => {
		// 	console.log(`HTTPS Server started on port ${PORT}`);
		// });

		// Normal way to get http
		const server = app.listen(PORT, () => {
			console.log("Listening on port %s", PORT);
		});

		let shuttingDown = false;
		const shutdown = (signal: string) => {
			if (shuttingDown) return;
			shuttingDown = true;
			console.log(`Received ${signal}, shutting down...`);
			const forceExit = setTimeout(() => process.exit(1), 10000);
			forceExit.unref();
			server.close(async () => {
				await disconnectPrisma();
				process.exit(0);
			});
		};
		process.on("SIGINT", () => shutdown("SIGINT"));
		process.on("SIGTERM", () => shutdown("SIGTERM"));
	}
})();

// Express hardening
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet());

// Adds middlewares
// Add body-parser middleware
app.use(express.json({ limit: "100kb" }));
app.use(
	session({
		secret:
			process.env.SESSION_SECRET ??
			process.env.jwtSecret ??
			config.get("jwtSecret"),
		name: "yasgba.sid",
		saveUninitialized: false,
		resave: false,
		cookie: {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "lax",
			maxAge: 24 * 60 * 60 * 1000,
		},
	})
);
app.use(cookieParser());

// Add CORS
const corsOrigins = (process.env.CORS_ORIGINS ?? "")
	.split(",")
	.map((origin) => origin.trim())
	.filter((origin) => origin.length > 0);
app.use(
	cors(
		corsOrigins.length > 0
			? {
					origin: (origin, callback) => {
						if (!origin || corsOrigins.includes(origin)) {
							return callback(null, true);
						}
						return callback(new Error("Not allowed by CORS"));
					},
					credentials: true,
			  }
			: {
					// No CORS_ORIGINS configured: allow any origin but without
					// credentials, so credentialed browser requests cannot be
					// abused via a reflected wildcard origin.
					origin: true,
					credentials: false,
			  }
	)
);

// Rate limit all API routes
const apiLimiter = rateLimit({
	windowMs: 60 * 1000,
	limit: 100,
	standardHeaders: true,
	legacyHeaders: false,
});
app.use("/api", apiLimiter);

// Passport.js
app.use(passport.initialize());
app.use(passport.session());

passport.use(
	new FacebookStrategy(
		{
			clientID: process.env.FACEBOOK_APP_ID ?? config.FACEBOOK_APP_ID,
			clientSecret:
				process.env.FACEBOOK_APP_SECRET ?? config.FACEBOOK_APP_SECRET,
			callbackURL:
				process.env.FACEBOOK_CALLBACK_URL ??
				config.FACEBOOK_CALLBACK_URL,
			profileFields: ["id", "emails", "name"],
		},
		async (accessToken, refreshToken, profile, cb) => {
			// FB does not provide refresh token. So it should be undefined.
			const user = await prisma.user.findFirst({
				where: {
					email: profile.emails[0].value,
					socialId: profile.id,
				}
			});

			if (!user) {
				var date = new Date(Date.now());
				var expiryDate = new Date(date.setDate(
					date.getDate() +
					(process.env.TOKEN_EXPIRY_DAYS ??
						config.get("TOKEN_EXPIRY_DAYS"))
				));

				await prisma.user.create({
					data: {
						// Add social id
						socialId: profile.id,
						name: profile.name.givenName,
						email: profile.emails[0].value,
						token: accessToken,
						refreshToken: refreshToken,
						tokenExpiryDate: expiryDate,
						password: ""
					}
				});

				const user = await prisma.user.findFirstOrThrow({
					where: {
						email: profile.emails[0].value,
					}
				});

				return cb(null, user);
			} else {
				// Save new accessToken
				var date = new Date(Date.now());
				var expiryDate = new Date(date.setDate(
					date.getDate() +
					(process.env.TOKEN_EXPIRY_DAYS ??
						config.get("TOKEN_EXPIRY_DAYS"))
				));

				const updatedUser = await prisma.user.update({
					where: {
						id: user.id
					},
					data: {
						token: accessToken,
						refreshToken: refreshToken,
						tokenExpiryDate: expiryDate
					}
				});

				return cb(null, updatedUser);
			}
		}
	)
);

passport.serializeUser((user: any, done) => {
	done(null, user.id);
});

passport.deserializeUser(async (idOrLegacy: any, done) => {
	try {
		// Legacy sessions serialized the whole user object (with email/id).
		// New sessions store only the user id.
		let prismaUser;
		if (idOrLegacy && typeof idOrLegacy === "object" && idOrLegacy.id) {
			prismaUser = await prisma.user.findUniqueOrThrow({
				where: {
					id: idOrLegacy.id,
				},
			});
		} else if (typeof idOrLegacy === "string" && idOrLegacy.includes("@")) {
			prismaUser = await prisma.user.findUniqueOrThrow({
				where: {
					email: idOrLegacy,
				},
			});
		} else {
			prismaUser = await prisma.user.findUniqueOrThrow({
				where: {
					id: idOrLegacy,
				},
			});
		}
		done(null, prismaUser);
	} catch (error) {
		done(error, null);
	}
});

// Define routes
app.use("/api/auth", require("./routes/api/auth").default);
app.use("/api/users", require("./routes/api/users").default);
app.use("/api/busstops", require("./routes/api/busstops").default);
app.use("/api/busroutes", require("./routes/api/busroutes").default);
app.use("/api/busservices", require("./routes/api/busservices").default);
app.use("/api/bus", require("./routes/api/bus").default);
app.use("/api/settings", require("./routes/api/settings").default);
app.use("/api/admin", require("./routes/api/admin").default);

app.get("/", (req, res) => {
	res.send(`Server is on port ${PORT}`);
});

// 404 + generic error handler (must stay after all route mounts)
app.use((req, res) => {
	res.status(404).json({ msg: "Not found" });
});

app.use((err, req, res, next) => {
	console.error(err);
	return res.status(500).json({ msg: "Server error" });
});

module.exports = app;
