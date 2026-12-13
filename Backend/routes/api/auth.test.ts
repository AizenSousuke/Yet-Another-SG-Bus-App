import bcrypt from "bcryptjs";

// G15: migrated from the stale Mongoose-era suite (undefined UserModel)
// to the Jest global-setup DB + real server.ts. Covers the current
// auth surface used by the redesign: signin (generic 401), GET /,
// checkTokenExpiry, POST /auth/logout revocation and
// POST /auth/token/refresh rotation.

jest.setTimeout(60_000);

const request = require("supertest");

let app: any;
let prisma: any;

const EMAIL = "auth-test@example.com";

async function cleanup() {
	await prisma.user.deleteMany({ where: { email: EMAIL } });
}

beforeAll(async () => {
	({ default: prisma } = await import("../../classes/PrismaSingleton"));
	app = require("../../server.ts");
	await cleanup();
	await prisma.user.create({
		data: {
			name: "Auth Test",
			email: EMAIL,
			socialId: "auth-test-social",
			// Distinct non-null token: MongoDB unique indexes are not
			// sparse, so parallel suites must not both omit token.
			token: "auth-test-initial-token",
			tokenExpiryDate: new Date(Date.now() + 60 * 60 * 1000),
			password: await bcrypt.hash("password123", 10),
		},
	});
});

afterAll(async () => {
	await cleanup();
});

async function signin() {
	const res = await request(app)
		.post("/api/auth/signin")
		.send({ Email: EMAIL, Password: "password123" });
	expect(res.status).toBe(200);
	expect(res.body.token).toBeTruthy();
	return res.body.token as string;
}

describe("Auth API", () => {
	it("POST /signin returns generic 401 for a wrong password", async () => {
		const res = await request(app)
			.post("/api/auth/signin")
			.send({ Email: EMAIL, Password: "wrongpassword" });

		expect(res.status).toBe(401);
		expect(res.body.msg).toBe("Invalid credentials");
	});

	it("POST /signin returns a token on successful login", async () => {
		await signin();
	});

	it("GET / returns the authenticated user (allowlisted fields)", async () => {
		const token = await signin();

		const res = await request(app)
			.get("/api/auth/")
			.set("x-auth-token", token);

		expect(res.status).toBe(200);
		expect(res.body.msg.email).toBe(EMAIL);
		expect(res.body.msg.password).toBeUndefined();
		expect(res.body.msg.token).toBeUndefined();
	});

	it("GET /checkTokenExpiry reports an expired token", async () => {
		const token = await signin();
		await prisma.user.update({
			where: { email: EMAIL },
			data: { tokenExpiryDate: new Date(Date.now() - 3600000) },
		});

		const res = await request(app)
			.get("/api/auth/checkTokenExpiry")
			.set("x-auth-token", token);

		expect(res.status).toBe(200);
		expect(res.body.expired).toBe(true);
	});

	it("POST /auth/token/refresh rotates and invalidates the old token", async () => {
		const token = await signin();

		const refreshed = await request(app)
			.post("/api/auth/token/refresh")
			.set("x-auth-token", token);
		expect(refreshed.status).toBe(200);
		expect(refreshed.body.token).toBeTruthy();
		expect(refreshed.body.token).not.toBe(token);

		const oldRes = await request(app)
			.get("/api/auth/")
			.set("x-auth-token", token);
		expect(oldRes.status).toBe(401);
	});

	it("POST /auth/logout revokes the DB token", async () => {
		const token = await signin();

		const out = await request(app)
			.post("/api/auth/logout")
			.set("x-auth-token", token);
		expect(out.status).toBe(200);

		const after = await request(app)
			.get("/api/auth/")
			.set("x-auth-token", token);
		expect(after.status).toBe(401);
	});
});
