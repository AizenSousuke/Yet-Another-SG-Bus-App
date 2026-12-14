import bcrypt from "bcryptjs";

// G15: migrated from the stale Mongoose-era suite to the Jest
// global-setup DB + real server.ts. The /api/busstops mount keeps
// GET /?code=, GET /search and GET /nearest; the former GET /:code
// LTA proxy moved to GET /api/bus-stops/:code/arrivals (LTA client
// mocked here, so no network is touched).

jest.mock("../../util/ltaClient", () => ({
	getBusArrivals: jest.fn(async (code: string, serviceNo?: string) => ({
		BusStopCode: code,
		Services: [
			{
				ServiceNo: serviceNo ?? "171",
				Operator: "TTS",
				NextBus: {},
			},
		],
	})),
	isLtaMisconfiguredError: () => false,
}));

jest.setTimeout(60_000);

const request = require("supertest");

let app: any;
let prisma: any;

const CODES = ["44229", "44230"];
const ADMIN_EMAIL = "busstops-test-admin@example.com";
const future = () => new Date(Date.now() + 60 * 60 * 1000);

async function cleanup() {
	await prisma.busRoute.deleteMany({ where: { busStopCode: { in: CODES } } });
	await prisma.busStop.deleteMany({ where: { busStopCode: { in: CODES } } });
	await prisma.user.deleteMany({ where: { email: ADMIN_EMAIL } });
}

beforeAll(async () => {
	({ default: prisma } = await import("../../classes/PrismaSingleton"));
	app = require("../../server.ts");
	await cleanup();

	await prisma.busStop.createMany({
		data: [
			{
				busStopCode: "44229",
				roadName: "Pending Rd",
				description: "Pending Rd - Blk 201",
				location: { type: "Point", coordinates: [103.7699767, 1.377725] },
			},
			{
				busStopCode: "44230",
				roadName: "Pending Rd",
				description: "Pending Rd - Blk 202",
				location: { type: "Point", coordinates: [103.77, 1.3779] },
			},
		],
	});
	// $geoNear (nearest) needs the 2dsphere index the seed normally creates.
	await prisma.$runCommandRaw({
		createIndexes: "BusStop",
		indexes: [{ key: { location: "2dsphere" }, name: "location_2dsphere" }],
	});

	await prisma.user.create({
		data: {
			name: "Busstops Admin",
			email: ADMIN_EMAIL,
			socialId: "busstops-test-admin-social",
			password: await bcrypt.hash("password123", 10),
			isAdmin: true,
			token: "busstops-test-admin-token",
			tokenExpiryDate: future(),
		},
	});
});

afterAll(async () => {
	await cleanup();
});

describe("/api/busstops (unchanged routes)", () => {
	it("GET /?code= returns the bus stop", async () => {
		const res = await request(app).get("/api/busstops?code=44229");
		expect(res.status).toBe(200);
		expect(res.body.busStop.busStopCode).toBe("44229");
	});

	it("GET / without code is rejected (400)", async () => {
		const res = await request(app).get("/api/busstops");
		expect(res.status).toBe(400);
	});

	it("GET /?code= for an unknown stop is 404", async () => {
		const res = await request(app).get("/api/busstops?code=12345");
		expect(res.status).toBe(404);
	});

	it("GET /nearest returns nearby stops", async () => {
		const res = await request(app).get(
			"/api/busstops/nearest?latitude=1.377725&longitude=103.7699767"
		);
		expect(res.status).toBe(200);
		expect(res.body.busStopsNearby.length).toBeGreaterThan(0);
	});

	it("GET /nearest without latitude/longitude is rejected (400)", async () => {
		const res = await request(app).get("/api/busstops/nearest");
		expect(res.status).toBe(400);
	});

	it("GET /search finds stops by term", async () => {
		const res = await request(app).get("/api/busstops/search?term=pending");
		expect(res.status).toBe(200);
		expect(res.body.details.length).toBeGreaterThan(0);
	});

	it("GET /search without term is rejected", async () => {
		const res = await request(app).get("/api/busstops/search");
		expect([400, 422]).toContain(res.status);
	});
});

describe("G15 arrivals single endpoint", () => {
	it("GET /api/bus-stops/:code/arrivals returns arrival data", async () => {
		const res = await request(app).get("/api/bus-stops/44229/arrivals");
		expect(res.status).toBe(200);
		expect(res.body.data.BusStopCode).toBe("44229");
		expect(res.body.data.Services[0].ServiceNo).toBe("171");
	});

	it("GET /api/bus-stops/:code/arrivals?serviceNo= filters via the LTA client", async () => {
		const res = await request(app).get(
			"/api/bus-stops/44229/arrivals?serviceNo=184"
		);
		expect(res.status).toBe(200);
		expect(res.body.data.Services[0].ServiceNo).toBe("184");
	});

	it("the former busstops proxy route is gone (404)", async () => {
		const res = await request(app).get("/api/busstops/44229");
		expect(res.status).toBe(404);
	});

	it("the former bus details route is gone (404)", async () => {
		const res = await request(app).get("/api/bus/details/44229/171");
		expect(res.status).toBe(404);
	});
});
