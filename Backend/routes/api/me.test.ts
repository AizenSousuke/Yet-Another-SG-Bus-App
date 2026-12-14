import bcrypt from "bcryptjs";

// G15 contract tests for the new /api/me and /api/bus-stops surface.
// Uses the Jest global setup DB (tests/prisma-environment-setup.ts):
// DATABASE_URL in workers points at the in-memory replica set, so the
// real PrismaSingleton + server.ts can be imported after setup.
// The LTA client is mocked so arrivals tests never hit the network.
jest.mock("../../util/ltaClient", () => ({
	getBusArrivals: jest.fn(async (code: string, serviceNo?: string) => ({
		BusStopCode: code,
		Services: serviceNo ? [{ ServiceNo: serviceNo }] : [],
	})),
	isLtaMisconfiguredError: () => false,
}));

jest.setTimeout(60_000);

const request = require("supertest");

let app: any;
let prisma: any;

const USER_EMAIL = "me-test@example.com";
const REFRESH_EMAIL = "me-refresh@example.com";
const LOGOUT_EMAIL = "me-logout@example.com";
const DISPOSABLE_EMAIL = "me-disposable@example.com";
const EMAILS = [USER_EMAIL, REFRESH_EMAIL, LOGOUT_EMAIL, DISPOSABLE_EMAIL];
const STOP_CODES = ["88888", "88889"];
const future = () => new Date(Date.now() + 60 * 60 * 1000);

async function cleanup() {
	await prisma.busStopService.deleteMany({
		where: { busService: { serviceNo: { in: ["888", "999"] } } },
	});
	await prisma.busStopSetting.deleteMany({
		where: { busStop: { busStopCode: { in: STOP_CODES } } },
	});
	const users = await prisma.user.findMany({
		where: { email: { in: EMAILS } },
		select: { id: true },
	});
	const userIds = users.map((u: any) => u.id);
	if (userIds.length > 0) {
		await prisma.settingSchema.deleteMany({ where: { userId: { in: userIds } } });
		await prisma.setting.deleteMany({ where: { userId: { in: userIds } } });
		await prisma.authToken.deleteMany({ where: { userId: { in: userIds } } });
	}
	await prisma.busRoute.deleteMany({ where: { serviceNo: { in: ["888", "999"] } } });
	await prisma.busService.deleteMany({ where: { serviceNo: { in: ["888", "999"] } } });
	await prisma.busStop.deleteMany({ where: { busStopCode: { in: STOP_CODES } } });
	await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
}

async function seedUser(email: string) {
	return prisma.user.create({
		data: {
			name: "Me Test",
			email,
			socialId: `social-${email}`,
			password: await bcrypt.hash("password123", 10),
			// Non-sparse unique indexes: every user needs distinct values
			// here or the second NULL collides (see STRUCTURE.md note).
			token: `legacy-${email}`,
			refreshToken: `legacy-refresh-${email}`,
			tokenExpiryDate: future(),
		},
	});
}

let token: string;
let refreshOldToken: string;
let logoutToken: string;
let disposableToken: string;

beforeAll(async () => {
	({ default: prisma } = await import("../../classes/PrismaSingleton"));
	const { issueToken } = await import("../../util/tokens");
	app = require("../../server.ts");
	await cleanup();

	// G14 opaque-token model: the middleware hashes the presented token,
	// so tokens must be issued through util/tokens (never stored raw).
	const user = await seedUser(USER_EMAIL);
	const refreshUser = await seedUser(REFRESH_EMAIL);
	const logoutUser = await seedUser(LOGOUT_EMAIL);
	const disposableUser = await seedUser(DISPOSABLE_EMAIL);
	token = await issueToken(user.id);
	refreshOldToken = await issueToken(refreshUser.id);
	logoutToken = await issueToken(logoutUser.id);
	disposableToken = await issueToken(disposableUser.id);

	await prisma.busStop.createMany({
		data: STOP_CODES.map((busStopCode) => ({
			busStopCode,
			roadName: "Test Road",
			description: `Test Stop ${busStopCode}`,
			location: { type: "Point", coordinates: [103.8198, 1.3521] },
		})),
	});
	await prisma.busService.create({
		data: {
			serviceNo: "888",
			operator: "TEST",
			direction: 1,
			category: "TRUNK",
			originCode: "88888",
			destinationCode: "88889",
			am_peak_freq: "5",
			am_offpeak_freq: "10",
			pm_peak_freq: "5",
			pm_offpeak_freq: "10",
			loopDesc: "Test Loop",
		},
	});
	await prisma.busRoute.create({
		data: {
			serviceNo: "888",
			operator: "TEST",
			direction: 1,
			stopSequence: 1,
			busStopCode: "88888",
			distance: 0.5,
			wd_firstBus: "06:00",
			wd_lastBus: "23:00",
			sat_firstBus: "06:30",
			sat_lastBus: "23:00",
			sun_firstBus: "07:00",
			sun_lastBus: "22:00",
		},
	});
	// Per-stop tracking feature tests: a second service (999) serving both
	// stops, plus 888 at 88889, so stops can track different subsets.
	await prisma.busService.create({
		data: {
			serviceNo: "999",
			operator: "TEST",
			direction: 1,
			category: "TRUNK",
			originCode: "88889",
			destinationCode: "88888",
			am_peak_freq: "5",
			am_offpeak_freq: "10",
			pm_peak_freq: "5",
			pm_offpeak_freq: "10",
			loopDesc: "Test Loop 999",
		},
	});
	const route = (serviceNo: string, busStopCode: string, stopSequence: number) => ({
		serviceNo,
		operator: "TEST",
		direction: 1,
		stopSequence,
		busStopCode,
		distance: 0.5,
		wd_firstBus: "06:00",
		wd_lastBus: "23:00",
		sat_firstBus: "06:30",
		sat_lastBus: "23:00",
		sun_firstBus: "07:00",
		sun_lastBus: "22:00",
	});
	await prisma.busRoute.createMany({
		data: [route("999", "88888", 2), route("888", "88889", 1), route("999", "88889", 2)],
	});
});

afterAll(async () => {
	await cleanup();
});

describe("G15 /api/me/settings", () => {
	it("PUT then GET /api/me/settings round-trips both lists", async () => {
		const put = await request(app)
			.put("/api/me/settings")
			.set("x-auth-token", token)
			.send({ goingOut: ["88888"], goingHome: ["88889"] });
		expect(put.status).toBe(200);
		expect(put.body.msg).toMatch(/updated/);

		const get = await request(app)
			.get("/api/me/settings")
			.set("x-auth-token", token);
		expect(get.status).toBe(200);
		const schema = get.body.settings.settingsSchema;
		expect(schema.goingOut.map((s: any) => s.busStop.busStopCode)).toEqual(["88888"]);
		expect(schema.goingHome.map((s: any) => s.busStop.busStopCode)).toEqual(["88889"]);
	});

	it("PUT /api/me/settings accepts the legacy settings shape too", async () => {
		const put = await request(app)
			.put("/api/me/settings")
			.set("x-auth-token", token)
			.send({ settings: { GoingOut: ["88888"], GoingHome: ["88889"] } });
		expect(put.status).toBe(200);
	});

	it("POST + DELETE /api/me/settings/bus-stops/:code", async () => {
		const del = await request(app)
			.delete("/api/me/settings/bus-stops/88889?direction=goingHome")
			.set("x-auth-token", token);
		expect(del.status).toBe(200);

		let get = await request(app).get("/api/me/settings").set("x-auth-token", token);
		expect(get.body.settings.settingsSchema.goingHome).toHaveLength(0);

		const post = await request(app)
			.post("/api/me/settings/bus-stops")
			.set("x-auth-token", token)
			.send({ code: "88889", direction: "goingHome" });
		expect(post.status).toBe(200);

		get = await request(app).get("/api/me/settings").set("x-auth-token", token);
		expect(
			get.body.settings.settingsSchema.goingHome.map((s: any) => s.busStop.busStopCode)
		).toEqual(["88889"]);
	});

	it("POST bus-stops rejects a bad direction with 400", async () => {
		const res = await request(app)
			.post("/api/me/settings/bus-stops")
			.set("x-auth-token", token)
			.send({ code: "88889", direction: "sideways" });
		expect(res.status).toBe(400);
	});

	it("requires auth (401 without a token)", async () => {
		const res = await request(app).get("/api/me/settings");
		expect(res.status).toBe(401);
	});
});

describe("G15 tracked-services", () => {
	it("POST tracked-service, GET tracked-services flag, DELETE tracked-service", async () => {
		// Ensure 88888 is in goingOut for this user.
		await request(app)
			.put("/api/me/settings")
			.set("x-auth-token", token)
			.send({ goingOut: ["88888"], goingHome: ["88889"] });

		const track = await request(app)
			.post("/api/me/settings/tracked-services")
			.set("x-auth-token", token)
			.send({ code: "88888", direction: "goingOut", serviceNo: "888" });
		expect(track.status).toBe(200);

		const details = await request(app)
			.get("/api/bus-stops/88888/tracked-services?direction=goingOut")
			.set("x-auth-token", token);
		expect(details.status).toBe(200);
		const entry = details.body.data.find((d: any) => d.busService === "888");
		expect(entry.tracked).toBe(true);

		const untrack = await request(app)
			.delete("/api/me/settings/tracked-services/888?code=88888&direction=goingOut")
			.set("x-auth-token", token);
		expect(untrack.status).toBe(200);

		const after = await request(app)
			.get("/api/bus-stops/88888/tracked-services?direction=goingOut")
			.set("x-auth-token", token);
		const afterEntry = after.body.data.find((d: any) => d.busService === "888");
		expect(afterEntry.tracked).toBe(false);
	});

	it("GET tracked-services without direction is 400", async () => {
		const res = await request(app)
			.get("/api/bus-stops/88888/tracked-services")
			.set("x-auth-token", token);
		expect(res.status).toBe(400);
	});

	it("conditional GET (If-None-Match) still returns the body, never a body-less 304", async () => {
		// The RN client's networking layer revalidates with ETags; a 304
		// arrives there with an empty body, wiping tracked data in the
		// app. The API must not emit auto ETags (arrivals sets its own
		// explicitly and is unaffected).
		const first = await request(app)
			.get("/api/bus-stops/88888/tracked-services?direction=goingOut")
			.set("x-auth-token", token);
		expect(first.status).toBe(200);
		expect(first.body.data.length).toBeGreaterThan(0);

		const second = await request(app)
			.get("/api/bus-stops/88888/tracked-services?direction=goingOut")
			.set("x-auth-token", token)
			.set("If-None-Match", first.headers.etag ?? '"does-not-matter"');
		expect(second.status).toBe(200);
		expect(second.body.data.length).toBeGreaterThan(0);
	});
});

describe("per-stop tracked buses (settings toggles)", () => {
	const trackedMap = async (code: string, direction = "goingOut") => {
		const res = await request(app)
			.get(`/api/bus-stops/${code}/tracked-services?direction=${direction}`)
			.set("x-auth-token", token);
		expect(res.status).toBe(200);
		return Object.fromEntries(
			res.body.data.map((d: any) => [d.busService, d.tracked])
		) as Record<string, boolean>;
	};

	const untrack = (serviceNo: string, code: string, direction = "goingOut") =>
		request(app)
			.delete(`/api/me/settings/tracked-services/${serviceNo}?code=${code}&direction=${direction}`)
			.set("x-auth-token", token);

	const track = (serviceNo: string, code: string, direction = "goingOut") =>
		request(app)
			.post("/api/me/settings/tracked-services")
			.set("x-auth-token", token)
			.send({ code, direction, serviceNo });

	it("a newly saved stop defaults to tracking every bus through it", async () => {
		// Move 88889 out of goingHome first (a stop lives in one list), then
		// save both stops to goingOut with no explicit tracked services.
		const del = await request(app)
			.delete("/api/me/settings/bus-stops/88889?direction=goingHome")
			.set("x-auth-token", token);
		expect(del.status).toBe(200);
		const put = await request(app)
			.put("/api/me/settings")
			.set("x-auth-token", token)
			.send({ goingOut: ["88888", "88889"], goingHome: [] });
		expect(put.status).toBe(200);

		expect(await trackedMap("88888")).toEqual({ "888": true, "999": true });
		expect(await trackedMap("88889")).toEqual({ "888": true, "999": true });
	});

	it("untracking is per-stop: the other stop keeps its own buses", async () => {
		const res = await untrack("999", "88888");
		expect(res.status).toBe(200);

		expect(await trackedMap("88888")).toEqual({ "888": true, "999": false });
		// Regression: tracked flags must not leak across stops in the list.
		expect(await trackedMap("88889")).toEqual({ "888": true, "999": true });
	});

	it("untracking every bus at a stop leaves none tracked there", async () => {
		const res = await untrack("888", "88888");
		expect(res.status).toBe(200);

		expect(await trackedMap("88888")).toEqual({ "888": false, "999": false });
		expect(await trackedMap("88889")).toEqual({ "888": true, "999": true });
	});

	it("untracking an already-untracked bus is idempotent (200)", async () => {
		const res = await untrack("999", "88888");
		expect(res.status).toBe(200);
		expect(await trackedMap("88888")).toEqual({ "888": false, "999": false });
	});

	it("tracking is idempotent and services are listed once per stop", async () => {
		expect((await track("999", "88889")).status).toBe(200);
		expect((await track("999", "88889")).status).toBe(200);

		const res = await request(app)
			.get("/api/bus-stops/88889/tracked-services?direction=goingOut")
			.set("x-auth-token", token);
		expect(res.status).toBe(200);
		const serviceNos = res.body.data.map((d: any) => d.busService);
		expect(new Set(serviceNos).size).toBe(serviceNos.length);
		expect(await trackedMap("88889")).toEqual({ "888": true, "999": true });
	});

	it("tracking a bus at a stop that is not in that direction is 404", async () => {
		// 88888 is only in goingOut for this user.
		const res = await track("888", "88888", "goingHome");
		expect(res.status).toBe(404);
	});

	it("tracking a bus that does not serve the stop is 404", async () => {
		const res = await track("777", "88888");
		expect(res.status).toBe(404);
	});

	it("tracking/untracking without a token is 401", async () => {
		const post = await request(app)
			.post("/api/me/settings/tracked-services")
			.send({ code: "88888", direction: "goingOut", serviceNo: "888" });
		expect(post.status).toBe(401);
		const del = await request(app)
			.delete("/api/me/settings/tracked-services/888?code=88888&direction=goingOut");
		expect(del.status).toBe(401);
	});
});

describe("G15 GET /api/bus-stops/:code/arrivals (single endpoint)", () => {
	it("returns arrivals data for the stop", async () => {
		const res = await request(app).get("/api/bus-stops/88888/arrivals");
		expect(res.status).toBe(200);
		expect(res.body.data.BusStopCode).toBe("88888");
	});

	it("forwards ?serviceNo= to the LTA client", async () => {
		const res = await request(app).get("/api/bus-stops/88888/arrivals?serviceNo=888");
		expect(res.status).toBe(200);
		expect(res.body.data.Services[0].ServiceNo).toBe("888");
	});
});

describe("G15 POST /api/auth/token/refresh (minimal rotation)", () => {
	it("issues a new token, invalidates the old one, new one works", async () => {
		const refresh = await request(app)
			.post("/api/auth/token/refresh")
			.set("x-auth-token", refreshOldToken);
		expect(refresh.status).toBe(200);
		const newToken = refresh.body.token;
		expect(newToken).toBeTruthy();
		expect(newToken).not.toBe(refreshOldToken);

		const oldWorks = await request(app)
			.get("/api/me/settings")
			.set("x-auth-token", refreshOldToken);
		expect(oldWorks.status).toBe(401);

		const newWorks = await request(app)
			.get("/api/me/settings")
			.set("x-auth-token", newToken);
		expect(newWorks.status).toBe(200);
	});

	it("requires auth (401 without a token)", async () => {
		const res = await request(app).post("/api/auth/token/refresh");
		expect(res.status).toBe(401);
	});
});

describe("G15 POST /api/auth/logout revokes the DB token", () => {
	it("logout then the same token is rejected", async () => {
		const out = await request(app)
			.post("/api/auth/logout")
			.set("x-auth-token", logoutToken);
		expect(out.status).toBe(200);
		expect(out.body).toBe(true);

		const after = await request(app)
			.get("/api/me/settings")
			.set("x-auth-token", logoutToken);
		expect(after.status).toBe(401);
	});
});

describe("G15 DELETE /api/me (authenticated self-delete)", () => {
	it("deletes only the authenticated user", async () => {
		const add = await request(app)
			.post("/api/me/settings/bus-stops")
			.set("x-auth-token", disposableToken)
			.send({ code: "88888", direction: "goingOut" });
		expect(add.status).toBe(200);

		const del = await request(app)
			.delete("/api/me")
			.set("x-auth-token", disposableToken);
		expect(del.status).toBe(200);
		expect(del.body.msg).toContain(DISPOSABLE_EMAIL);

		const gone = await prisma.user.findUnique({ where: { email: DISPOSABLE_EMAIL } });
		expect(gone).toBeNull();

		const after = await request(app)
			.get("/api/me/settings")
			.set("x-auth-token", disposableToken);
		expect(after.status).toBe(401);

		// The other user is untouched.
		const stillThere = await request(app)
			.get("/api/me/settings")
			.set("x-auth-token", token);
		expect(stillThere.status).toBe(200);
	});

	it("requires auth (401 without a token)", async () => {
		const res = await request(app).delete("/api/me");
		expect(res.status).toBe(401);
	});
});

describe("G15 replaced routes are gone", () => {
	it.each([
		["GET", "/api/settings"],
		["GET", "/api/bus/details/88888/888"],
		["GET", "/api/busstops/88888"],
		["PATCH", "/api/admin/setAdmin"],
		["DELETE", `/api/users?email=${USER_EMAIL}`],
	])("%s %s is 404", async (method: string, path: string) => {
		const req = request(app)[method.toLowerCase()](path)
			.set("x-auth-token", token);
		if (method === "PATCH") {
			req.send({ Email: USER_EMAIL, IsAdmin: true });
		}
		const res = await req;
		expect(res.status).toBe(404);
	});
});
