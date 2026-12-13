// Bus stops router tests (Prisma era).
//
// The previous version seeded rows through the commented-out Mongoose
// `models/DataMall/BusStop` model over a real in-memory Mongoose connection,
// and its `/:code` cases assumed a database read (the route now proxies the
// LTA arrivals API). This suite mounts the real router with
// `classes/PrismaSingleton` and `util/ltaClient` mocked; expectations that
// changed with the Prisma routes (missing code is now 400, not 422) follow
// the current handlers.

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
		findRaw: jest.fn(),
		aggregateRaw: jest.fn(),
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

jest.mock("../../util/ltaClient", () => ({
	getBusArrivals: jest.fn(),
	isLtaMisconfiguredError: jest.fn(() => false),
}));

import express from "express";
import request from "supertest";
import prisma from "../../classes/PrismaSingleton";
import { getBusArrivals } from "../../util/ltaClient";
import busStopRouter from "./busstops";

const mockPrisma = prisma as any;
const mockGetBusArrivals = getBusArrivals as jest.Mock;

const app = express();
app.use(express.json());
app.use("/api/busstops", busStopRouter);

const stop44229 = {
	id: "stop-1",
	busStopCode: "44229",
	roadName: "Pending Rd",
	description: "Pending Rd - Blk 201",
	location: { type: "Point", coordinates: [103.7699767, 1.377725] },
};

const stop44230 = {
	id: "stop-2",
	busStopCode: "44230",
	roadName: "Pending Rd",
	description: "Pending Rd - Blk 202",
	location: { type: "Point", coordinates: [103.77, 1.3779] },
};

beforeEach(() => {
	jest.clearAllMocks();

	mockPrisma.busStop.findFirst.mockImplementation(async (args: any) => {
		if (args?.where?.busStopCode === "44229") return stop44229;
		if (args?.where?.busStopCode === "44230") return stop44230;
		return null;
	});
	mockPrisma.busStop.findRaw.mockResolvedValue([stop44229, stop44230]);
	mockPrisma.busStop.aggregateRaw.mockResolvedValue([{ data: [stop44229, stop44230], totalCount: [{ count: 2 }] }]);
	mockGetBusArrivals.mockResolvedValue({ Services: [{ ServiceNo: "972" }] });
});

describe("/BusStops", () => {
	it("GET /?code= should return the bus stop for a known code", async () => {
		const res = await request(app).get("/api/busstops").query({ code: "44229" });

		expect(res.status).toBe(200);
		expect(res.body.busStop.busStopCode).toBe("44229");
	});

	it("GET / should return 400 when no code query string is provided", async () => {
		const res = await request(app).get("/api/busstops");

		expect(res.status).toBe(400);
	});

	it("GET /?code= should return 404 when the bus stop does not exist", async () => {
		const res = await request(app).get("/api/busstops").query({ code: "12345" });

		expect(res.status).toBe(404);
	});

	it("GET /nearest should return nearby bus stops", async () => {
		const res = await request(app)
			.get("/api/busstops/nearest")
			.query({ latitude: 1.377725, longitude: 103.7699767 });

		expect(res.status).toBe(200);
		expect(res.body.busStopsNearby.length).toBeGreaterThan(0);
	});

	it("GET /nearest should return 400 without latitude/longitude", async () => {
		const res = await request(app).get("/api/busstops/nearest");

		expect(res.status).toBe(400);
	});

	it("GET /search should return matching bus stops for a term", async () => {
		const res = await request(app)
			.get("/api/busstops/search")
			.query({ term: "pending" });

		expect(res.status).toBe(200);
		expect(res.body.details).toEqual([stop44229, stop44230]);
	});

	it("GET /search should return 422 when no term is given", async () => {
		const res = await request(app).get("/api/busstops/search");

		expect(res.status).toBe(422);
	});

	it("GET /:code should proxy LTA arrivals for the code", async () => {
		const res = await request(app).get("/api/busstops/44229");

		expect(res.status).toBe(200);
		expect(res.body.data).toBeTruthy();
		expect(mockGetBusArrivals).toHaveBeenCalledWith("44229");
	});

	it("GET /:code should return 502 when the upstream is unavailable", async () => {
		mockGetBusArrivals.mockRejectedValueOnce(new Error("upstream down"));

		const res = await request(app).get("/api/busstops/44229");

		expect(res.status).toBe(502);
	});
});
