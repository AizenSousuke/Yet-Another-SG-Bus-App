import bcrypt from "bcryptjs";

// G15: the former settings routes were replaced by /api/me/settings
// (routes/api/me.ts). This suite is the migrated tail of the old
// settings.test.ts (its commented-out Mongoose-era block was dropped);
// it exercises sign-in followed by GET /api/me/settings against the
// Jest global-setup DB. The old GET returned 200 { settings: null }
// when the user had no settings (never 404), and so does the new one.

jest.setTimeout(60_000);

const request = require("supertest");

let app: any;
let prisma: any;

async function cleanup() {
	const existing = await prisma.user.findUnique({
		where: { email: "test@example.com" },
	});
	if (existing) {
		await prisma.settingSchema.deleteMany({ where: { userId: existing.id } });
		await prisma.setting.deleteMany({ where: { userId: existing.id } });
	}
	await prisma.user.deleteMany({ where: { email: "test@example.com" } });
}

beforeAll(async () => {
	({ default: prisma } = await import("../../classes/PrismaSingleton"));
	app = require("../../server.ts");
	await cleanup();

	await prisma.user.create({
		data: {
			name: "Test User",
			email: "test@example.com",
			socialId: "settings-test-social",
			// Distinct non-null token: MongoDB unique indexes are not
			// sparse, so parallel suites must not both omit token.
			token: "settings-test-initial-token",
			tokenExpiryDate: new Date(Date.now() + 60 * 60 * 1000),
			password: await bcrypt.hash("hashedpassword123", 10),
		},
	});
});

afterAll(async () => {
	await cleanup();
});

describe("GET /api/me/settings", () => {
	it("returns 200 { settings: null } for a signed-in user with no settings", async () => {
		const login = await request(app)
			.post("/api/auth/signin")
			.send({
				Email: "test@example.com",
				Password: "hashedpassword123",
			});
		expect(login.status).toBe(200);
		const token = login.body.token;
		expect(token).toBeTruthy();

		const res = await request(app)
			.get("/api/me/settings")
			.set("x-auth-token", token);

		expect(res.status).toBe(200);
		expect(res.body.settings).toBeNull();
		expect(res.body.msg).toBe("There are no settings for this user.");
	});
});
