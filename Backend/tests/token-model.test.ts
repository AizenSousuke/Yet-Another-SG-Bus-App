import express from "express";
import request from "supertest";
import { createHash } from "crypto";

// Hermetic config: the gitignored local Backend/config may be absent.
jest.mock("config", () => {
	const values: Record<string, unknown> = {
		TOKEN_EXPIRY_DAYS: 1,
		jwtSecret: "test-secret-for-token-model-tests-only",
		FRONTEND_LINK: "exp+yasgba://test",
	};
	return {
		get: (key: string) => values[key],
		has: (key: string) => key in values,
		FRONTEND_LINK: values.FRONTEND_LINK,
	};
});

jest.mock("../classes/PrismaSingleton", () => ({
	__esModule: true,
	default: {
		user: {
			create: jest.fn(),
			update: jest.fn(),
			findFirst: jest.fn(),
			findUnique: jest.fn(),
		},
		authToken: {
			create: jest.fn(),
			findUnique: jest.fn(),
			update: jest.fn(),
			deleteMany: jest.fn(),
		},
	},
}));

// Wrap the real implementations so legacy-bcrypt / Argon2id behaviour is
// exercised for real, while compare/verify calls stay assertable.
jest.mock("bcryptjs", () => {
	const actual: any = jest.requireActual("bcryptjs");
	return {
		...actual,
		compare: jest.fn(actual.compare),
		hash: jest.fn(actual.hash),
		genSalt: jest.fn(actual.genSalt),
	};
});

jest.mock("argon2", () => {
	const actual: any = jest.requireActual("argon2");
	const mocked: any = jest.fn(actual);
	mocked.argon2id = actual.argon2id;
	mocked.argon2i = actual.argon2i;
	mocked.argon2d = actual.argon2d;
	mocked.hash = jest.fn(actual.hash);
	mocked.verify = jest.fn(actual.verify);
	mocked.needsRehash = jest.fn(actual.needsRehash);
	return mocked;
});

import argon2 from "argon2";
import bcrypt from "bcryptjs";
import prisma from "../classes/PrismaSingleton";
import authRouter from "../routes/api/auth";
import usersRouter from "../routes/api/users";
import Auth from "../middleware/auth";
import {
	hashToken,
	issueToken,
	revokeAllForUser,
	revokeToken,
	rotateToken,
	verifyToken,
} from "../util/tokens";

type AnyRecord = Record<string, any>;

const tokenStore = new Map<string, AnyRecord>();
const usersById = new Map<string, AnyRecord>();
let userSeq = 0;
let tokenSeq = 0;

const prismaMock: AnyRecord = prisma as AnyRecord;
const bcryptCompareMock = (bcrypt as any).compare as jest.Mock;
const argon2VerifyMock = (argon2 as any).verify as jest.Mock;

function seedUser(overrides: AnyRecord = {}): AnyRecord {
	userSeq += 1;
	const user: AnyRecord = {
		id: `user-${userSeq}`,
		name: "Test User",
		email: `user${userSeq}@example.com`,
		password: "placeholder-password-hash",
		avatar: null,
		isAdmin: false,
		socialId: null,
		token: null,
		refreshToken: null,
		tokenExpiryDate: null,
		createdAt: new Date(),
		updatedAt: new Date(),
		...overrides,
	};
	usersById.set(user.id, user);
	return user;
}

function findUser(where: AnyRecord): AnyRecord | undefined {
	return Array.from(usersById.values()).find((user) => {
		if (where.id !== undefined) return user.id === where.id;
		if (where.email !== undefined) return user.email === where.email;
		if (where.token !== undefined) return user.token === where.token;
		return false;
	});
}

function installMockImplementations(): void {
	prismaMock.authToken.create.mockImplementation(async ({ data }: AnyRecord) => {
		tokenSeq += 1;
		const row: AnyRecord = {
			id: `tok-${tokenSeq}`,
			label: null,
			lastUsedAt: null,
			createdAt: new Date(),
			updatedAt: new Date(),
			...data,
		};
		tokenStore.set(data.tokenHash, row);
		return { ...row };
	});

	prismaMock.authToken.findUnique.mockImplementation(
		async ({ where }: AnyRecord) => {
			const row = tokenStore.get(where.tokenHash);
			if (!row) return null;
			return { ...row, user: usersById.get(row.userId) ?? null };
		}
	);

	prismaMock.authToken.update.mockImplementation(async ({ where, data }: AnyRecord) => {
		const row =
			where.id !== undefined
				? Array.from(tokenStore.values()).find((r) => r.id === where.id)
				: tokenStore.get(where.tokenHash);
		if (!row) throw new Error("authToken not found");
		Object.assign(row, data);
		row.updatedAt = new Date();
		return { ...row };
	});

	prismaMock.authToken.deleteMany.mockImplementation(
		async ({ where }: AnyRecord) => {
			let count = 0;
			for (const [key, row] of Array.from(tokenStore.entries())) {
				if (where.tokenHash !== undefined && key === where.tokenHash) {
					tokenStore.delete(key);
					count += 1;
				} else if (where.userId !== undefined && row.userId === where.userId) {
					tokenStore.delete(key);
					count += 1;
				}
			}
			return { count };
		}
	);

	prismaMock.user.create.mockImplementation(async ({ data }: AnyRecord) => {
		userSeq += 1;
		const user: AnyRecord = {
			id: `user-${userSeq}`,
			isAdmin: false,
			socialId: null,
			token: null,
			refreshToken: null,
			tokenExpiryDate: null,
			avatar: null,
			createdAt: new Date(),
			updatedAt: new Date(),
			...data,
		};
		usersById.set(user.id, user);
		return user;
	});

	prismaMock.user.findFirst.mockImplementation(async ({ where }: AnyRecord) => {
		return findUser(where) ?? null;
	});

	prismaMock.user.findUnique.mockImplementation(
		async ({ where, select }: AnyRecord) => {
			const user = findUser(where);
			if (!user) return null;
			if (!select) return user;
			const picked: AnyRecord = {};
			for (const key of Object.keys(select)) {
				if (select[key]) picked[key] = user[key];
			}
			return picked;
		}
	);

	prismaMock.user.update.mockImplementation(async ({ where, data }: AnyRecord) => {
		const user = findUser(where);
		if (!user) throw new Error("user not found");
		Object.assign(user, data);
		user.updatedAt = new Date();
		return user;
	});
}

function makeApp() {
	const app = express();
	app.use(express.json());
	app.use("/api/auth", authRouter);
	app.use("/api/users", usersRouter);
	return app;
}

function makeRes() {
	const res: AnyRecord = {
		statusCode: undefined,
		body: undefined,
		status: jest.fn(function (this: AnyRecord, code: number) {
			this.statusCode = code;
			return this;
		}),
		json: jest.fn(function (this: AnyRecord, body: any) {
			this.body = body;
			return this;
		}),
	};
	return res;
}

beforeEach(() => {
	tokenStore.clear();
	usersById.clear();
	jest.clearAllMocks();
	installMockImplementations();
});

describe("opaque token util (mocked Prisma)", () => {
	it("issue → verify round-trips and stores only the SHA-256 hash", async () => {
		const user = seedUser();
		const plain = await issueToken(user.id, "test-device");

		expect(typeof plain).toBe("string");
		expect(plain).toMatch(/^[0-9a-f]{64}$/);

		const verified = await verifyToken(plain);
		expect(verified).not.toBeNull();
		expect(verified.userId).toBe(user.id);
		expect(verified.user.id).toBe(user.id);

		const createCall = prismaMock.authToken.create.mock.calls[0][0];
		expect(createCall.data.userId).toBe(user.id);
		expect(createCall.data.tokenHash).not.toBe(plain);
		expect(createCall.data.tokenHash).toBe(
			createHash("sha256").update(plain).digest("hex")
		);
		expect(hashToken(plain)).toBe(createCall.data.tokenHash);

		// lastUsedAt touched once, then throttled within the minute.
		expect(prismaMock.authToken.update).toHaveBeenCalledTimes(1);
		const verifiedAgain = await verifyToken(plain);
		expect(verifiedAgain).not.toBeNull();
		expect(prismaMock.authToken.update).toHaveBeenCalledTimes(1);
	});

	it("expired tokens verify as null", async () => {
		const user = seedUser();
		const plain = await issueToken(user.id);
		Array.from(tokenStore.values()).forEach((row) => {
			row.expiresAt = new Date(Date.now() - 1000);
		});
		expect(await verifyToken(plain)).toBeNull();
	});


	it("revoked tokens verify as null; revokeAllForUser clears the rest", async () => {
		const user = seedUser();
		const first = await issueToken(user.id);
		const second = await issueToken(user.id);

		await revokeToken(first);
		expect(await verifyToken(first)).toBeNull();
		expect(await verifyToken(second)).not.toBeNull();

		await revokeAllForUser(user.id);
		expect(await verifyToken(second)).toBeNull();
	});

	it("rotate revokes the old token and issues a live new one", async () => {
		const user = seedUser();
		const oldPlain = await issueToken(user.id, "rotation-device");
		const newPlain = await rotateToken(oldPlain);

		expect(typeof newPlain).toBe("string");
		expect(newPlain).not.toBe(oldPlain);
		expect(await verifyToken(oldPlain)).toBeNull();
		const verifiedNew = await verifyToken(newPlain as string);
		expect(verifiedNew).not.toBeNull();
		expect(verifiedNew.userId).toBe(user.id);
		expect(verifiedNew.label).toBe("rotation-device");

		expect(await rotateToken("not-a-real-token")).toBeNull();
	});
});

describe("auth middleware (opaque tokens)", () => {
	async function runMiddleware(headerValue: string | undefined) {
		const req: AnyRecord = {
			header: jest.fn(() => headerValue),
		};
		const res = makeRes();
		const next = jest.fn();
		await Auth(req, res, next);
		return { req, res, next };
	}

	it("401s verbatim when no token header is presented", async () => {
		const { res, next } = await runMiddleware(undefined);
		expect(next).not.toHaveBeenCalled();
		expect(res.statusCode).toBe(401);
		expect(res.body).toEqual({
			msg: "No token provided. Authorization denied.",
		});
	});

	it("401s verbatim for a garbage token", async () => {
		const { res, next } = await runMiddleware("garbage-token-value");
		expect(next).not.toHaveBeenCalled();
		expect(res.statusCode).toBe(401);
		expect(res.body).toEqual({
			msg: "Token is not valid. It might have expired. Please relogin.",
		});
	});

	it("401s verbatim for an expired token", async () => {
		const user = seedUser();
		const plain = await issueToken(user.id);
		Array.from(tokenStore.values()).forEach((row) => {
			row.expiresAt = new Date(Date.now() - 1000);
		});
		const { res, next } = await runMiddleware(plain);
		expect(next).not.toHaveBeenCalled();
		expect(res.statusCode).toBe(401);
		expect(res.body).toEqual({
			msg: "Token has expired. Please re-login.",
		});
	});

	it("sets req.user and req.authToken for a valid token", async () => {
		const user = seedUser();
		const plain = await issueToken(user.id);
		const { req, res, next } = await runMiddleware(plain);
		expect(next).toHaveBeenCalledTimes(1);
		expect(res.status).not.toHaveBeenCalled();
		expect(req.user.id).toBe(user.id);
		expect(req.authToken.userId).toBe(user.id);
		expect(req.authToken.tokenHash).toBe(hashToken(plain));
	});
});

describe("signin / register / refresh (Argon2id + opaque tokens)", () => {
	it("signin with an empty stored password is 401 before any compare", async () => {
		const user = seedUser({ password: "" });
		const app = makeApp();

		const response = await request(app)
			.post("/api/auth/signin")
			.send({ Email: user.email, Password: "whatever-password" });

		expect(response.status).toBe(401);
		expect(response.body).toEqual({ msg: "Invalid credentials" });
		expect(bcryptCompareMock).not.toHaveBeenCalled();
		expect(argon2VerifyMock).not.toHaveBeenCalled();
	});

	it("legacy bcrypt hash signs in and is rehashed to Argon2id on login", async () => {
		const actualBcrypt: AnyRecord = jest.requireActual("bcryptjs");
		const legacyHash = actualBcrypt.hashSync("correct-password", 4);
		expect(String(legacyHash).slice(0, 4)).toMatch(/^\$2[aby]\$$/);
		const user = seedUser({ password: legacyHash });
		const app = makeApp();

		const response = await request(app)
			.post("/api/auth/signin")
			.send({ Email: user.email, Password: "correct-password" });

		expect(response.status).toBe(200);
		expect(typeof response.body.token).toBe("string");
		expect(response.body.token).toMatch(/^[0-9a-f]{64}$/);

		const passwordUpdates = prismaMock.user.update.mock.calls
			.map((call: any[]) => call[0])
			.filter(
				(arg: AnyRecord) =>
					typeof arg?.data?.password === "string" &&
					String(arg.data.password).startsWith("$argon2id$")
			);
		expect(passwordUpdates.length).toBe(1);
		expect(String(user.password).startsWith("$argon2id$")).toBe(true);

		const verified = await verifyToken(response.body.token);
		expect(verified).not.toBeNull();
		expect(verified.userId).toBe(user.id);
	});

	it("register hashes the password with Argon2id and returns {token}", async () => {
		const app = makeApp();

		const response = await request(app)
			.post("/api/users")
			.send({
				Name: "New User",
				Email: "registered@example.com",
				Password: "secret-password",
			});

		expect(response.status).toBe(200);
		expect(typeof response.body.token).toBe("string");
		expect(response.body.token).toMatch(/^[0-9a-f]{64}$/);

		const createCall = prismaMock.user.create.mock.calls[0][0];
		expect(String(createCall.data.password).startsWith("$argon2id$")).toBe(true);

		const verified = await verifyToken(response.body.token);
		expect(verified).not.toBeNull();
		expect(verified.user.email).toBe("registered@example.com");
	});

	it("refresh rotates the token; invalid tokens get the verbatim 401", async () => {
		const user = seedUser();
		const plain = await issueToken(user.id);
		const app = makeApp();

		const rotated = await request(app)
			.post("/api/auth/refresh")
			.send({ token: plain });
		expect(rotated.status).toBe(200);
		expect(typeof rotated.body.token).toBe("string");
		expect(rotated.body.token).not.toBe(plain);
		expect(await verifyToken(plain)).toBeNull();
		expect(await verifyToken(rotated.body.token)).not.toBeNull();

		const invalid = await request(app)
			.post("/api/auth/refresh")
			.send({ token: "garbage-token-value" });
		expect(invalid.status).toBe(401);
		expect(invalid.body).toEqual({ msg: "Invalid or expired token" });

		const missing = await request(app).post("/api/auth/refresh").send({});
		expect(missing.status).toBe(401);
		expect(missing.body).toEqual({ msg: "Invalid or expired token" });
	});
});
