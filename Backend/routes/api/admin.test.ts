// Admin router tests (Prisma era).
//
// The previous version mocked the auth middleware with the stale Mongoose
// field name `IsAdmin` and mocked a commented-out Mongoose `User` model,
// which masked the real `isAdmin` checks. This suite mounts the real router
// and real auth middleware with `classes/PrismaSingleton` mocked, keyed by
// token lookup like production.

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
import prisma from "../../classes/PrismaSingleton";
import adminRouter from "./admin";

import { createHash } from "crypto";
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

const mockPrisma = prisma as any;

const app = express();
app.use(express.json());
app.use("/api/admin", adminRouter);

const adminUser = {
	id: "admin-1",
	email: "admin@example.com",
	isAdmin: true,
	token: "admin-token",
	tokenExpiryDate: new Date(Date.now() + 3600000),
};

const plainUser = {
	id: "user-1",
	email: "user@example.com",
	isAdmin: false,
	token: "user-token",
	tokenExpiryDate: new Date(Date.now() + 3600000),
};

const adminTokenRow = { id: "tok-admin", tokenHash: hashToken(adminUser.token), expiresAt: adminUser.tokenExpiryDate, lastUsedAt: new Date(0), user: adminUser };
const userTokenRow = { id: "tok-user", tokenHash: hashToken(plainUser.token), expiresAt: plainUser.tokenExpiryDate, lastUsedAt: new Date(0), user: plainUser };

beforeEach(() => {
	jest.clearAllMocks();

	mockPrisma.authToken.findUnique.mockImplementation(async (args: any) => {
		const tokenHash = args?.where?.tokenHash;
		if (tokenHash === adminTokenRow.tokenHash) return adminTokenRow;
		if (tokenHash === userTokenRow.tokenHash) return userTokenRow;
		return null;
	});
	mockPrisma.authToken.update.mockResolvedValue({});

	mockPrisma.user.update.mockImplementation(async (args: any) => {
		const email = args?.where?.email;
		if (email === plainUser.email) {
			return { ...plainUser, isAdmin: args.data.isAdmin };
		}
		if (email === adminUser.email) {
			return { ...adminUser, isAdmin: args.data.isAdmin };
		}
		// Mirror Prisma's not-found error for an unknown email.
		const err: any = new Error("Record to update not found.");
		err.code = "P2025";
		throw err;
	});
});

describe("Admin API", () => {
	it("GET / - should return 401 without a token", async () => {
		const response = await request(app).get("/api/admin/");

		expect(response.status).toBe(401);
	});

	it("GET / - should return 403 for a non-admin user", async () => {
		const response = await request(app)
			.get("/api/admin/")
			.set("x-auth-token", "user-token");

		expect(response.status).toBe(403);
	});

	it("GET / - should return 200 for an admin user", async () => {
		const response = await request(app)
			.get("/api/admin/")
			.set("x-auth-token", "admin-token");

		expect(response.status).toBe(200);
		expect(response.body.msg).toBe("Ok");
	});

	it("PATCH /setAdmin - should return 403 when the caller is not an admin", async () => {
		const response = await request(app)
			.patch("/api/admin/setAdmin")
			.set("x-auth-token", "user-token")
			.send({ Email: "user@example.com", IsAdmin: true });

		expect(response.status).toBe(403);
		expect(response.body.msg).toBe("You must be an admin to do this");
	});

	it("PATCH /setAdmin - should set admin for an admin caller", async () => {
		const response = await request(app)
			.patch("/api/admin/setAdmin")
			.set("x-auth-token", "admin-token")
			.send({ Email: "user@example.com", IsAdmin: true });

		expect(response.status).toBe(200);
	});

	it("PATCH /setAdmin - should return 400 for an invalid body", async () => {
		const response = await request(app)
			.patch("/api/admin/setAdmin")
			.set("x-auth-token", "admin-token")
			.send({ Email: "not-an-email" });

		expect(response.status).toBe(400);
	});

	it("PATCH /setAdmin - should return 404 for an unknown email", async () => {
		const response = await request(app)
			.patch("/api/admin/setAdmin")
			.set("x-auth-token", "admin-token")
			.send({ Email: "ghost@example.com", IsAdmin: true });

		expect(response.status).toBe(404);
	});
});
