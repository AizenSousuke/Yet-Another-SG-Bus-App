import bcrypt from "bcryptjs";

// G15: migrated from the stale Mongoose-mock suite to the Jest
// global-setup DB + real server.ts. The old set-admin-by-email PATCH
// was replaced by PATCH /api/admin/users/:id (keeps
// validation-before-gate and P2025 -> 404 semantics from G3).

jest.setTimeout(60_000);

const request = require("supertest");

let app: any;
let prisma: any;

const ADMIN_EMAIL = "admin-test-admin@example.com";
const USER_EMAIL = "admin-test-target@example.com";
const EMAILS = [ADMIN_EMAIL, USER_EMAIL];
const future = () => new Date(Date.now() + 60 * 60 * 1000);

async function cleanup() {
	await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
}

let admin: any;
let target: any;

beforeAll(async () => {
	({ default: prisma } = await import("../../classes/PrismaSingleton"));
	const { issueToken } = await import("../../util/tokens");
	app = require("../../server.ts");
	await cleanup();

	admin = await prisma.user.create({
		data: {
			name: "Admin Test",
			email: ADMIN_EMAIL,
			socialId: "admin-test-admin-social",
			password: await bcrypt.hash("password123", 10),
			isAdmin: true,
			token: "admin-test-admin-token",
			tokenExpiryDate: future(),
		},
	});
	// G14 opaque-token model: the middleware hashes the presented token,
	// so the header must carry a token issued through util/tokens.
	admin.token = await issueToken(admin.id);
	target = await prisma.user.create({
		data: {
			name: "Target User",
			email: USER_EMAIL,
			socialId: "admin-test-target-social",
			password: await bcrypt.hash("password123", 10),
			isAdmin: false,
			token: "admin-test-target-token",
			tokenExpiryDate: future(),
		},
	});
	target.token = await issueToken(target.id);
});

afterAll(async () => {
	await cleanup();
});

describe("Admin API", () => {
	it("GET / returns 200 for an admin", async () => {
		const res = await request(app)
			.get("/api/admin")
			.set("x-auth-token", admin.token);
		expect(res.status).toBe(200);
	});

	it("validation runs before the admin gate (400 beats 403)", async () => {
		const res = await request(app)
			.patch(`/api/admin/users/${target.id}`)
			.set("x-auth-token", target.token)
			.send({ IsAdmin: "not-a-boolean-value-xyz" });
		expect(res.status).toBe(400);
	});

	it("PATCH /users/:id forbids a non-admin with a valid body (403)", async () => {
		const res = await request(app)
			.patch(`/api/admin/users/${target.id}`)
			.set("x-auth-token", target.token)
			.send({ IsAdmin: true });
		expect(res.status).toBe(403);
		expect(res.body.msg).toBe("You must be an admin to do this");
	});

	it("PATCH /users/:id sets admin for an admin caller (200)", async () => {
		const res = await request(app)
			.patch(`/api/admin/users/${target.id}`)
			.set("x-auth-token", admin.token)
			.send({ IsAdmin: true });
		expect(res.status).toBe(200);
		expect(res.body.msg).toBe("Successfully set admin to true");
		expect(res.body.user.isAdmin).toBe(true);
		expect(res.body.user.password).toBeUndefined();
		expect(res.body.user.token).toBeUndefined();

		const stored = await prisma.user.findUnique({ where: { id: target.id } });
		expect(stored?.isAdmin).toBe(true);
	});

	it("PATCH /users/:id also patches profile fields", async () => {
		const res = await request(app)
			.patch(`/api/admin/users/${target.id}`)
			.set("x-auth-token", admin.token)
			.send({ Name: "Renamed User" });
		expect(res.status).toBe(200);
		expect(res.body.user.name).toBe("Renamed User");
	});

	it("PATCH /users/:id maps an unknown id (P2025) to 404", async () => {
		const res = await request(app)
			.patch("/api/admin/users/64b64c2f4f1a2b3c4d5e6f70")
			.set("x-auth-token", admin.token)
			.send({ IsAdmin: true });
		expect(res.status).toBe(404);
		expect(res.body.msg).toBe("No user found");
	});

	it("the former set-admin route is gone (404)", async () => {
		const res = await request(app)
			.patch("/api/admin/setAdmin")
			.set("x-auth-token", admin.token)
			.send({ Email: USER_EMAIL, IsAdmin: true });
		expect(res.status).toBe(404);
	});
});
