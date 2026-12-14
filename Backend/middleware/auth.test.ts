// Auth middleware tests (Prisma era).
//
// The previous version of this suite mocked the dead commented-out Mongoose
// `models/User` and referenced an undefined `User` global, so it never
// compiled. It now exercises the real middleware with `classes/PrismaSingleton`
// mocked: the middleware SHA-256-hashes the presented token and looks it up
// in AuthToken (G14 opaque model), checking expiresAt.

jest.mock("../classes/PrismaSingleton", () => {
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
import prisma from "../classes/PrismaSingleton";
import Auth from "./auth";

import { createHash } from "crypto";
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

const mockPrisma = prisma as any;

const validUser = {
	id: "user-1",
	email: "user@example.com",
	token: "valid-token",
	tokenExpiryDate: new Date(Date.now() + 3600000),
};

const expiredUser = {
	...validUser,
	id: "user-2",
	email: "expired@example.com",
	token: "expired-token",
	tokenExpiryDate: new Date(Date.now() - 3600000),
};

const validTokenRow = { id: "tok-1", tokenHash: hashToken(validUser.token), expiresAt: validUser.tokenExpiryDate, lastUsedAt: new Date(0), user: validUser };
const expiredTokenRow = { id: "tok-2", tokenHash: hashToken(expiredUser.token), expiresAt: expiredUser.tokenExpiryDate, lastUsedAt: new Date(0), user: expiredUser };

const app = express();
app.use(express.json());
app.get("/probe", Auth, (req: any, res) => {
	res.status(200).json({ userId: req.user.id });
});

beforeEach(() => {
	jest.clearAllMocks();
	mockPrisma.authToken.findUnique.mockImplementation(async (args: any) => {
		const tokenHash = args?.where?.tokenHash;
		if (tokenHash === validTokenRow.tokenHash) return validTokenRow;
		if (tokenHash === expiredTokenRow.tokenHash) return expiredTokenRow;
		return null;
	});
	mockPrisma.authToken.update.mockResolvedValue({});
});

describe("Auth Middleware", () => {
	it("should return 401 when no token is provided", async () => {
		const response = await request(app).get("/probe");

		expect(response.status).toBe(401);
	});

	it("should return 401 when the token does not match any user", async () => {
		const response = await request(app)
			.get("/probe")
			.set("x-auth-token", "unknown-token");

		expect(response.status).toBe(401);
	});

	it("should return 401 when the token has expired", async () => {
		const response = await request(app)
			.get("/probe")
			.set("x-auth-token", "expired-token");

		expect(response.status).toBe(401);
		expect(response.body.msg).not.toBeNull();
	});

	it("should return 200 and set req.user when a valid token is provided", async () => {
		const response = await request(app)
			.get("/probe")
			.set("x-auth-token", "valid-token");

		expect(response.status).toBe(200);
		expect(response.body.userId).toBe("user-1");
	});
});
