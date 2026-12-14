// The express server
import express from "express";
import crypto from "crypto";
const app = express();
import cors from "cors";
import helmet from "helmet";
import { createApiLimiters } from "./util/rateLimit";
import session from "express-session";
import cookieParser from "cookie-parser";
import compression from "compression";
import prisma, { disconnectPrisma } from "./classes/PrismaSingleton";
import { env } from "./util/env";
import logger from "./util/logger";
import { sendError } from "./util/envelope";

const PORT = env.PORT;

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

// Prisma connects lazily on first query; there is no DB connection to
// await before listening (the old Mongoose connect gate was removed, G10).
(async () => {
	if (env.NODE_ENV !== "test") {
		// To get HTTPS
		// var server = https.createServer(options, app);
		// server.listen(PORT, (error, result) => {
		// 	logger.info({ port: PORT }, "HTTPS server started");
		// });

		// Normal way to get http
		const server = app.listen(PORT, () => {
			logger.info({ port: PORT }, "Listening on port %s", PORT);
		});

		let shuttingDown = false;
		const shutdown = (signal: string) => {
			if (shuttingDown) return;
			shuttingDown = true;
			logger.info({ signal }, `Received ${signal}, shutting down...`);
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
// No auto-generated ETags: the RN client's networking layer answers
// conditional GETs with body-less 304s, which axios surfaces as empty
// bodies and the app mistakes for empty payloads (wiping tracked
// flags/settings). The arrivals endpoint sets its own ETag explicitly.
app.disable("etag");
app.set("trust proxy", 1);
// Express 5 changed the default query parser from 'extended' (qs) to
// 'simple'. Pin 'extended' so query parsing stays byte-identical to
// Express 4 (this API reads only flat string params either way).
app.set("query parser", "extended");
app.use(helmet());

// Adds middlewares
// Add body-parser middleware
app.use(express.json({ limit: "100kb" }));
// Gzip responses (G17). Mounted after JSON body parsing, before routes;
// response-side only, so it is unaffected by the (not-yet-landed) G11
// pagination ordering.
app.use(compression());

// Request id: generated per request, exposed on the response header and in
// res.locals so the 404/error envelopes below can correlate responses.
app.use((req, res, next) => {
	const requestId = crypto.randomUUID();
	(req as any).id = requestId;
	res.locals.requestId = requestId;
	res.setHeader("X-Request-Id", requestId);
	const requestLog = logger.child({ requestId });
	(req as any).log = requestLog;
	const startedAt = Date.now();
	res.on("finish", () => {
		requestLog.info(
			{
				method: req.method,
				path: req.path,
				statusCode: res.statusCode,
				durationMs: Date.now() - startedAt,
			},
			"Request completed"
		);
	});
	next();
});

// Session store: the default express-session MemoryStore is single-instance
// dev/test only (sessions are lost on restart and not shared across
// instances). Production/multi-instance deployments must set
// SESSION_STORE=mongo (with DATABASE_URL) to use connect-mongo instead.
// The mongo store is required lazily so boot never breaks when the mongo
// session env is absent; any failure falls back to MemoryStore.
function createSessionStore() {
	if (env.SESSION_STORE !== "mongo") {
		return undefined;
	}
	if (!env.DATABASE_URL) {
		logger.warn(
			"SESSION_STORE=mongo but DATABASE_URL is not set; falling back to the in-memory session store (single-instance dev only)."
		);
		return undefined;
	}
	try {
		const connectMongo = require("connect-mongo");
		const MongoStore = connectMongo.default ?? connectMongo;
		const store = MongoStore.create({
			mongoUrl: env.DATABASE_URL,
			collectionName: "sessions",
			ttl: 24 * 60 * 60,
		});
		// connect-mongo keeps its connection promise on `collectionP`; if
		// Mongo is unreachable and no session is ever touched, that rejection
		// would otherwise be unhandled and kill the process after boot.
		// Swallow it here (message only, no connection details): session
		// operations will surface their own errors to express-session.
		const collectionP = (store as any)?.collectionP;
		if (collectionP && typeof collectionP.catch === "function") {
			collectionP.catch((error: any) => {
				logger.error(
					{ errMessage: error?.message ?? "unknown error" },
					"Session store error"
				);
			});
		}
		if (store && typeof store.on === "function") {
			store.on("error", (error: any) => {
				logger.error(
					{ errMessage: error?.message ?? "unknown error" },
					"Session store error"
				);
			});
		}
		return store;
	} catch (error) {
		logger.warn(
			"SESSION_STORE=mongo could not be initialised; falling back to the in-memory session store (single-instance dev only)."
		);
		return undefined;
	}
}

app.use(
	session({
		secret: env.SESSION_SECRET,
		store: createSessionStore(),
		name: "yasgba.sid",
		saveUninitialized: false,
		resave: false,
		cookie: {
			httpOnly: true,
			secure: env.NODE_ENV === "production",
			sameSite: "lax",
			maxAge: 24 * 60 * 60 * 1000,
		},
	})
);
app.use(cookieParser());

// Add CORS
const corsOrigins = env.corsOrigins;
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

// Rate limit API routes by method class: generous for the app's read
// polling, strict for writes (see util/rateLimit.ts).
const [apiReadLimiter, apiWriteLimiter] = createApiLimiters();
app.use("/api", apiReadLimiter, apiWriteLimiter);

// Passport.js
app.use(passport.initialize());
app.use(passport.session());

passport.use(
	new FacebookStrategy(
		{
			clientID: env.FACEBOOK_APP_ID,
			clientSecret: env.FACEBOOK_APP_SECRET,
			callbackURL: env.FACEBOOK_CALLBACK_URL,
			profileFields: ["id", "emails", "name"],
		},
		async (_accessToken, _refreshToken, profile, cb) => {
			// The Facebook access/refresh tokens are deliberately NOT
			// persisted as credentials (opaque AuthToken model, G14);
			// the FB callback issues a fresh opaque token instead.
			const user = await prisma.user.findFirst({
				where: {
					email: profile.emails[0].value,
					socialId: profile.id,
				}
			});

			if (!user) {
				await prisma.user.create({
					data: {
						// Add social id
						socialId: profile.id,
						name: profile.name.givenName,
						email: profile.emails[0].value,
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
				return cb(null, user);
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
// G15 REST redesign: /api/me (settings + self-delete) and /api/bus-stops
// (arrivals + tracked-services) replace the former settings and bus
// mounts, which are removed.
app.use("/api/me", require("./routes/api/me").default);
app.use("/api/bus-stops", require("./routes/api/bus-stops").default);
app.use("/api/admin", require("./routes/api/admin").default);

app.get("/", (req, res) => {
	res.send(`Server is on port ${PORT}`);
});

// 404 + generic error handler (must stay after all route mounts)
// Additive envelope: `msg` is kept byte-identical for FE backward-compat,
// `error`/`requestId` are added. Stacks and Prisma/driver internals are
// never sent to clients.
app.use((req, res) => {
	sendError(res, 404, "not_found", "Not found");
});

app.use((err, req, res, next) => {
	const requestId = (res.locals.requestId as string | undefined) ??
		((req as any).id as string | undefined);
	const requestLog = (req as any).log ?? logger.child({ requestId });
	requestLog.error(
		{
			errMessage: err instanceof Error ? err.message : "non-Error thrown",
		},
		"Request failed"
	);
	return sendError(res, 500, "internal_error", "Server error");
});

module.exports = app;
