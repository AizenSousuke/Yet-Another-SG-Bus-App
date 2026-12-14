// API contract suite (G13): supertest against the real Express app from
// `Backend/server.ts`, with `classes/PrismaSingleton` mocked so the suite is
// deterministic and database-free. Dummy env is set BEFORE the dynamic
// import of the app (env is validated at import time).
//
// Assertions marked G11 / G14 encode the Sprint 1 specs:
//   - G11 pagination (`limit`/`total`/clamping/`sort` validation on
//     GET /api/busservices/?). These were `it.skip` in the G13 worktree
//     pending the parallel G11 merge; un-skipped by the coordinator when
//     the G11 diff was applied to the base.
//   - G14 token model: signin for a Facebook-created user whose stored
//     `password` is "" must fail with the generic 401 "Invalid credentials".
//     This already holds today (bcryptjs compare against "" is false and
//     the route answers generically), so that test runs now.

jest.mock("../../classes/PrismaSingleton", () => {
	const makeModel = (): any => ({
		findMany: jest.fn(async () => []),
		findFirst: jest.fn(async () => null),
		findUnique: jest.fn(async () => null),
		findUniqueOrThrow: jest.fn(async () => null),
		findFirstOrThrow: jest.fn(async () => null),
		create: jest.fn(async (args: any) => args?.data ?? {}),
		update: jest.fn(async (args: any) => args?.data ?? {}),
		delete: jest.fn(async () => ({})),
		deleteMany: jest.fn(async () => ({ count: 0 })),
		count: jest.fn(async () => 0),
		upsert: jest.fn(async (args: any) => args?.create ?? {}),
		findRaw: jest.fn(async () => []),
		aggregateRaw: jest.fn(async () => []),
	});

	const future = new Date(Date.now() + 3600000);
	const users: any[] = [
		{
			id: "admin-1",
			name: "Admin User",
			email: "admin@example.com",
			avatar: null,
			isAdmin: true,
			password: "$2a$10$admin-has",
			token: "admin-token",
			refreshToken: "admin-refresh-token",
			tokenExpiryDate: future,
			createdAt: new Date(),
			updatedAt: new Date(),
		},
		{
			id: "user-1",
			name: "Plain User",
			email: "user@example.com",
			avatar: null,
			isAdmin: false,
			password: "$2a$10$user-hash",
			token: "user-token",
			refreshToken: "user-refresh-token",
			tokenExpiryDate: future,
			createdAt: new Date(),
			updatedAt: new Date(),
		},
		{
			// Facebook-created account: password signin must never succeed.
			id: "fb-1",
			name: "Fb User",
			email: "fb@example.com",
			avatar: null,
			isAdmin: false,
			password: "",
			token: "fb-token",
			refreshToken: "fb-refresh-token",
			tokenExpiryDate: future,
			createdAt: new Date(),
			updatedAt: new Date(),
		},
	];

	const services: any[] = ["12", "24", "61", "972", "985"].map(
		(serviceNo, i) => ({
			id: `svc-${i + 1}`,
			serviceNo,
			direction: 1,
			operator: "SBST",
			originCode: "77001",
			destinationCode: "77009",
		})
	);

	const pickSelect = (row: any, select: any) => {
		if (!select) return row;
		const out: any = {};
		for (const key of Object.keys(select)) {
			if (select[key]) out[key] = row[key];
		}
		return out;
	};

	const findUser = (where: any) => {
		if (!where) return null;
		if (where.token) return users.find((u) => u.token === where.token) ?? null;
		if (where.id) return users.find((u) => u.id === where.id) ?? null;
		if (where.email) return users.find((u) => u.email === where.email) ?? null;
		return null;
	};

	const user = makeModel();
	user.findUnique.mockImplementation(
		async (args: any) => pickSelect(findUser(args?.where), args?.select)
	);
	user.findFirst.mockImplementation(
		async (args: any) => pickSelect(findUser(args?.where), args?.select)
	);
	user.findMany.mockImplementation(async (args: any) => {
		let rows = [...users];
		if (typeof args?.skip === "number") rows = rows.slice(args.skip);
		if (typeof args?.take === "number") rows = rows.slice(0, args.take);
		return rows.map((row) => pickSelect(row, args?.select));
	});
	user.count.mockImplementation(async () => users.length);
	user.update.mockImplementation(async (args: any) => {
		const row = findUser(args?.where);
		if (!row) {
			const err: any = new Error("Record to update not found.");
			err.code = "P2025";
			throw err;
		}
		Object.assign(row, args?.data ?? {});
		return pickSelect(row, args?.select);
	});
	user.create.mockImplementation(async (args: any) => {
		const row = { id: `user-new-${users.length + 1}`, ...(args?.data ?? {}) };
		users.push(row);
		return row;
	});

	const busService = makeModel();
	busService.findMany.mockImplementation(async (args: any) => {
		let rows = [...services];
		const orderBy = args?.orderBy;
		if (orderBy && typeof orderBy === "object") {
			for (const [field, dir] of Object.entries(orderBy)) {
				rows.sort((a, b) => {
					const av = String(a[field] ?? "");
					const bv = String(b[field] ?? "");
					const cmp = av.localeCompare(bv, undefined, { numeric: true });
					return dir === "desc" ? -cmp : cmp;
				});
			}
		}
		if (typeof args?.skip === "number") rows = rows.slice(args.skip);
		if (typeof args?.take === "number") rows = rows.slice(0, args.take);
		return rows;
	});
	busService.count.mockImplementation(async () => services.length);

	const setting = makeModel();
	setting.findFirst.mockResolvedValue(null);

	const { createHash } = require("crypto");
	const authToken = makeModel();
	const tokenRows = users.map((u: any, i: number) => ({
		id: `tok-${i + 1}`,
		tokenHash: createHash("sha256").update(String(u.token)).digest("hex"),
		expiresAt: future,
		lastUsedAt: new Date(),
		user: u,
	}));
	authToken.findUnique.mockImplementation(async (args: any) => tokenRows.find((r) => r.tokenHash === args?.where?.tokenHash) ?? null);
	authToken.update.mockImplementation(async (args: any) => args?.data ?? {});
	authToken.create.mockImplementation(async (args: any) => {
		const row = { id: `tok-${tokenRows.length + 1}`, lastUsedAt: new Date(), user: users.find((u: any) => u.id === args?.data?.userId) ?? null, ...(args?.data ?? {}) };
		tokenRows.push(row);
		return row;
	});
	authToken.deleteMany.mockImplementation(async (args: any) => {
		const h = args?.where?.tokenHash;
		for (let i = tokenRows.length - 1; i >= 0; i--) if (!h || tokenRows[i].tokenHash === h) tokenRows.splice(i, 1);
		return { count: 1 };
	});

	const mockPrisma: any = {
		user,
		authToken,
		busService,
		busStop: makeModel(),
		busRoute: makeModel(),
		setting,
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

import request from "supertest";

let app: any;

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.JWT_SECRET = "test-jwt-secret-contract-0123456789abcdef";
	process.env.SESSION_SECRET = "test-session-secret-contract-fedcba987654";
	process.env.jwtSecret = "test-jwt-secret-contract-0123456789abcdef";
	process.env.FACEBOOK_APP_ID = "test-facebook-app-id";
	process.env.FACEBOOK_APP_SECRET = "test-facebook-app-secret";
	process.env.FACEBOOK_CALLBACK_URL =
		"http://localhost:8080/api/auth/facebook/callback";
	process.env.FRONTEND_LINK = "exp+yasgba://test";
	process.env.DATABASE_URL = "mongodb://127.0.0.1:27017/yasgba-contract-test";
	process.env.SUPPRESS_NO_CONFIG_WARNING = "1";

	const mod: any = await import("../../server");
	app = mod.default ?? mod;
});

function forbiddenKeys(value: unknown, path = "$"): string[] {
	const forbidden = ["password", "token", "refreshToken"];
	if (Array.isArray(value)) {
		return value.flatMap((entry, i) => forbiddenKeys(entry, `${path}[${i}]`));
	}
	if (value && typeof value === "object") {
		return Object.entries(value as Record<string, unknown>).flatMap(
			([key, entry]) => {
				const hit = forbidden.includes(key) ? [`${path}.${key}`] : [];
				return [...hit, ...forbiddenKeys(entry, `${path}.${key}`)];
			}
		);
	}
	return [];
}

function serviceRows(body: any): any[] {
	const rows = body?.services ?? body?.data ?? body?.items ?? body?.results;
	return Array.isArray(rows) ? rows : [];
}

describe("API contract: auth matrix", () => {
	it("GET /api/me/settings without a token -> 401", async () => {
		const res = await request(app).get("/api/me/settings");
		expect(res.status).toBe(401);
	});

	it("GET /api/users without a token -> 401", async () => {
		const res = await request(app).get("/api/users");
		expect(res.status).toBe(401);
	});

	it("GET /api/admin/ without a token -> 401", async () => {
		const res = await request(app).get("/api/admin/");
		expect(res.status).toBe(401);
	});

	it("GET /api/users with a non-admin token -> 403", async () => {
		const res = await request(app)
			.get("/api/users")
			.set("x-auth-token", "user-token");
		expect(res.status).toBe(403);
	});

	it("GET /api/users with an admin token -> 200", async () => {
		const res = await request(app)
			.get("/api/users")
			.set("x-auth-token", "admin-token");
		expect(res.status).toBe(200);
		expect(Array.isArray(res.body.users)).toBe(true);
	});

	it("GET /api/admin/ with a non-admin token -> 403, with admin -> 200", async () => {
		const denied = await request(app)
			.get("/api/admin/")
			.set("x-auth-token", "user-token");
		expect(denied.status).toBe(403);

		const allowed = await request(app)
			.get("/api/admin/")
			.set("x-auth-token", "admin-token");
		expect(allowed.status).toBe(200);
	});

	it("GET /api/me/settings with a valid token -> 200 {settings:null} when empty", async () => {
		const res = await request(app)
			.get("/api/me/settings")
			.set("x-auth-token", "user-token");
		expect(res.status).toBe(200);
		expect(res.body.settings).toBeNull();
	});
});

describe("API contract: validation", () => {
	it("POST /api/auth/signin with an invalid body -> 400", async () => {
		const res = await request(app).post("/api/auth/signin").send({});
		expect(res.status).toBe(400);
	});

	it("POST /api/auth/signin with a malformed email -> 400", async () => {
		const res = await request(app)
			.post("/api/auth/signin")
			.send({ Email: "not-an-email", Password: "whatever1" });
		expect(res.status).toBe(400);
	});

	it("POST /api/users with an invalid body -> 400", async () => {
		const res = await request(app)
			.post("/api/users")
			.send({ Name: "", Email: "not-an-email", Password: "123" });
		expect(res.status).toBe(400);
	});

	it("POST /api/me/settings/tracked-services with a bad direction -> 400", async () => {
		const res = await request(app)
			.post("/api/me/settings/tracked-services")
			.set("x-auth-token", "user-token")
			.send({ direction: "Sideways", code: "44229", serviceNo: "12" });
		expect(res.status).toBe(400);
	});
});

describe("API contract: secret-leak regression", () => {
	it("GET /api/users never exposes password/token/refreshToken keys", async () => {
		const res = await request(app)
			.get("/api/users")
			.set("x-auth-token", "admin-token");
		expect(res.status).toBe(200);
		expect(forbiddenKeys(res.body)).toEqual([]);
		// The mocked rows DO carry the secret fields; the route's Prisma
		// `select` allowlist (simulated by the mock) must strip them.
		expect(JSON.stringify(res.body)).not.toContain("admin-refresh-token");
		expect(JSON.stringify(res.body)).not.toContain("user-refresh-token");
	});

	it("GET /api/auth/ never exposes password/token/refreshToken keys", async () => {
		const res = await request(app)
			.get("/api/auth/")
			.set("x-auth-token", "user-token");
		expect(res.status).toBe(200);
		expect(forbiddenKeys(res.body)).toEqual([]);
		expect(res.body.msg.email).toBe("user@example.com");
	});
});

describe("API contract: envelope and session shape", () => {
	it("404 body carries error.code + requestId and legacy msg, with X-Request-Id header", async () => {
		const res = await request(app).get("/api/this-route-does-not-exist");
		expect(res.status).toBe(404);
		expect(typeof res.body.error?.code).toBe("string");
		expect(res.body.error.code.length).toBeGreaterThan(0);
		expect(typeof res.body.requestId).toBe("string");
		expect(res.body.requestId.length).toBeGreaterThan(0);
		expect(res.body.msg).toBeTruthy();
		expect(res.headers["x-request-id"]).toBe(res.body.requestId);
	});

	it("responses carry an X-Request-Id header", async () => {
		const res = await request(app)
			.get("/api/users")
			.set("x-auth-token", "admin-token");
		expect(res.status).toBe(200);
		expect(typeof res.headers["x-request-id"]).toBe("string");
		expect(res.headers["x-request-id"].length).toBeGreaterThan(0);
	});
});

describe("API contract: busservices list (current behaviour)", () => {
	it("GET /api/busservices/ -> 200 with the services array", async () => {
		const res = await request(app).get("/api/busservices/");
		expect(res.status).toBe(200);
		expect(serviceRows(res.body).length).toBe(5);
	});
});

// G11 pagination spec assertions (un-skipped post-merge by coordinator).
describe("API contract: pagination (G11)", () => {
	it("GET /api/busservices/?limit=2 returns at most 2 rows plus numeric total", async () => {
		const res = await request(app).get("/api/busservices/?limit=2");
		expect(res.status).toBe(200);
		const rows = serviceRows(res.body);
		expect(rows.length).toBeLessThanOrEqual(2);
		expect(typeof res.body.total).toBe("number");
		expect(res.body.total).toBe(5);
	});

	it("GET /api/busservices/?limit=999 clamps to 100 rows with numeric total", async () => {
		const res = await request(app).get("/api/busservices/?limit=999");
		expect(res.status).toBe(200);
		const rows = serviceRows(res.body);
		expect(rows.length).toBeLessThanOrEqual(100);
		expect(typeof res.body.total).toBe("number");
	});

	it("GET /api/busservices/?sort=<invalid> -> 400", async () => {
		const res = await request(app).get("/api/busservices/?sort=notAField");
		expect(res.status).toBe(400);
	});
});

describe("API contract: token model (G14 spec)", () => {
	it("signin for a user with password \"\" -> generic 401 Invalid credentials", async () => {
		const res = await request(app)
			.post("/api/auth/signin")
			.send({ Email: "fb@example.com", Password: "anything-at-all" });
		expect(res.status).toBe(401);
		expect(res.body.msg).toBe("Invalid credentials");
	});
});
