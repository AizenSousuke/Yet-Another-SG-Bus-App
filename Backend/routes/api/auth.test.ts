// Auth router tests (Prisma era).
//
// The previous version seeded a Mongoose `UserModel` that no longer exists
// (undefined at runtime) and ran against an in-memory Mongoose connection.
// The router now uses Prisma, so this suite mounts the real router with
// `classes/PrismaSingleton` mocked and simulates Prisma `select` filtering.

jest.mock("../../classes/PrismaSingleton", () => {
	const makeModel = () => ({
		findMany: jest.fn(),
		findFirst: jest.fn(),
		findUnique: jest.fn(),
		findUniqueOrThrow: jest.fn(),
		findFirstOrThrow: jest.fn(),
		create: jest.fn(),
		update: jest.fn(),
		delete: jest.fn(),
		deleteMany: jest.fn(),
		count: jest.fn(),
		upsert: jest.fn(),
	});

	const mockPrisma: any = {
		user: makeModel(),
		authToken: makeModel(),
		busStop: makeModel(),
		busService: makeModel(),
		busRoute: makeModel(),
		setting: makeModel(),
		settingSchema: makeModel(),
		busStopSetting: makeModel(),
		busStopService: makeModel(),
		$disconnect: jest.fn(async () => {}),
	};

	return {
		__esModule: true,
		default: mockPrisma,
		prisma: mockPrisma,
		disconnectPrisma: jest.fn(async () => {}),
	};
});

import express from "express";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createHash } from "crypto";
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
import prisma from "../../classes/PrismaSingleton";
import authRouter from "./auth";

process.env.jwtSecret = "test-jwt-secret-for-auth-tests-0123456789";

const mockPrisma = prisma as any;

const app = express();
app.use(express.json());
app.use("/api/auth", authRouter);

let testUser: any;
let issuedTokens: any[] = [];

function pickSelect(row: any, select: any) {
	if (!select) return row;
	const out: any = {};
	for (const key of Object.keys(select)) {
		if (select[key]) out[key] = row[key];
	}
	return out;
}

beforeEach(async () => {
	jest.clearAllMocks();

	testUser = {
		id: "user-1",
		name: "Test User",
		email: "testuser@example.com",
		avatar: null,
		isAdmin: false,
		password: await bcrypt.hash("password123", 10),
		token: "initial-token",
		refreshToken: "initial-refresh-token",
		tokenExpiryDate: new Date(Date.now() + 3600000),
		createdAt: new Date(),
		updatedAt: new Date(),
	};

	mockPrisma.user.findFirst.mockImplementation(async (args: any) => {
		const where = args?.where ?? {};
		if (where.email && where.email === testUser.email) return testUser;
		if (where.token && where.token === testUser.token) return testUser;
		return null;
	});

	mockPrisma.user.findUnique.mockImplementation(async (args: any) => {
		const where = args?.where ?? {};
		if (where.token && where.token === testUser.token) return testUser;
		if (where.id && where.id === testUser.id) {
			return pickSelect(testUser, args?.select);
		}
		if (where.email && where.email === testUser.email) {
			return pickSelect(testUser, args?.select);
		}
		return null;
	});

	mockPrisma.user.update.mockImplementation(async (args: any) => {
		Object.assign(testUser, args?.data ?? {});
		return pickSelect(testUser, args?.select);
	});

	issuedTokens = [];
	mockPrisma.authToken.create.mockImplementation(async (args: any) => {
		const row = { id: `tok-${issuedTokens.length + 1}`, lastUsedAt: new Date(), user: testUser, ...(args?.data ?? {}) };
		issuedTokens.push(row);
		return row;
	});
	mockPrisma.authToken.findUnique.mockImplementation(async (args: any) => {
		const tokenHash = args?.where?.tokenHash;
		return issuedTokens.find((r) => r.tokenHash === tokenHash) ?? null;
	});
	mockPrisma.authToken.update.mockImplementation(async (args: any) => {
		const row = issuedTokens.find((r) => r.id === args?.where?.id);
		if (row) Object.assign(row, args?.data ?? {});
		return row ?? {};
	});
	mockPrisma.authToken.deleteMany.mockImplementation(async (args: any) => {
		const tokenHash = args?.where?.tokenHash;
		issuedTokens = issuedTokens.filter((r) => r.tokenHash !== tokenHash);
		return { count: 1 };
	});
});

describe("Auth API", () => {
	it("POST /signin - should return 400 for an invalid body", async () => {
		const res = await request(app)
			.post("/api/auth/signin")
			.send({ Email: "not-an-email" });

		expect(res.statusCode).toEqual(400);
	});

	it("POST /signin - should return 401 Invalid credentials for a wrong password", async () => {
		const res = await request(app)
			.post("/api/auth/signin")
			.send({ Email: "testuser@example.com", Password: "wrongpassword" });

		expect(res.statusCode).toEqual(401);
		expect(res.body.msg).toEqual("Invalid credentials");
	});

	it("POST /signin - should return a token on successful login", async () => {
		const res = await request(app)
			.post("/api/auth/signin")
			.send({ Email: "testuser@example.com", Password: "password123" });

		expect(res.statusCode).toEqual(200);
		expect(res.body.token).toBeDefined();
		// Opaque token model: plaintext returned once, only its SHA-256 hash stored.
		expect(issuedTokens).toHaveLength(1);
		expect(issuedTokens[0].tokenHash).toBe(hashToken(res.body.token));
		expect(issuedTokens[0].tokenHash).not.toBe(res.body.token);
	});

	it("GET / - should return the user if authenticated, without secrets", async () => {
		const signin = await request(app)
			.post("/api/auth/signin")
			.send({ Email: "testuser@example.com", Password: "password123" });

		expect(signin.statusCode).toEqual(200);
		const token = signin.body.token;

		const res = await request(app)
			.get("/api/auth/")
			.set("x-auth-token", token);

		expect(res.statusCode).toEqual(200);
		expect(res.body.msg.email).toEqual(testUser.email);
		expect(res.body.msg.password).toBeUndefined();
		expect(res.body.msg.token).toBeUndefined();
		expect(res.body.msg.refreshToken).toBeUndefined();
	});

	it("GET /checkTokenExpiry - should report an expired token", async () => {
		const signin = await request(app)
			.post("/api/auth/signin")
			.send({ Email: "testuser@example.com", Password: "password123" });

		expect(signin.statusCode).toEqual(200);
		const token = signin.body.token;

		issuedTokens[0].expiresAt = new Date(Date.now() - 3600000);

		const res = await request(app)
			.get("/api/auth/checkTokenExpiry")
			.set("x-auth-token", token);

		expect(res.statusCode).toEqual(200);
		expect(res.body.expired).toBe(true);
	});
});
