import axios from "axios";
import {
	fetchAllPlannedBusRoutes,
	getBusArrivals,
	isLtaMisconfiguredError,
	ltaCircuitBreaker,
} from "../util/ltaClient";
import {
	countPlannedBusRoutesByEffectiveDate,
	seedGateAbortReason,
} from "../prisma/seed";

jest.mock("axios");
// Deterministic missing-key case: never resolve a real key from local
// Backend/config in tests. The key used below is a fake placeholder.
jest.mock("config", () => ({ get: () => undefined }));
jest.mock("../classes/PrismaSingleton", () => ({
	__esModule: true,
	default: {},
	disconnectPrisma: jest.fn(async () => undefined),
}));

const mockedGet = axios.get as unknown as jest.Mock;

const emptyNextBus = {
	OriginCode: "",
	DestinationCode: "",
	EstimatedArrival: "",
	Monitored: 0,
	Latitude: "",
	Longitude: "",
	VisitNumber: "",
	Load: "",
	Feature: "",
	Type: "",
};

// One v3 BusArrival payload: a Monitored:1 service, a Monitored:0 service
// with "0.0" coords (no location), and empty NextBus3 slots ("" fields).
const arrivalFixture: any = {
	"odata.metadata": "https://datamall2.mytransport.sg/ltaodataservice/$metadata#BusArrival",
	BusStopCode: "01001",
	Services: [
		{
			ServiceNo: "15",
			Operator: "SBST",
			NextBus: {
				OriginCode: "01009",
				DestinationCode: "52009",
				EstimatedArrival: "2026-12-13T10:05:00+08:00",
				Monitored: 1,
				Latitude: "1.35210",
				Longitude: "103.81980",
				VisitNumber: "1",
				Load: "SEA",
				Feature: "WAB",
				Type: "SD",
			},
			NextBus2: {
				OriginCode: "01009",
				DestinationCode: "52009",
				EstimatedArrival: "2026-12-13T10:17:00+08:00",
				Monitored: 1,
				Latitude: "1.34000",
				Longitude: "103.83000",
				VisitNumber: "1",
				Load: "SDA",
				Feature: "WAB",
				Type: "SD",
			},
			NextBus3: { ...emptyNextBus },
		},
		{
			ServiceNo: "147",
			Operator: "SBST",
			NextBus: {
				OriginCode: "01012",
				DestinationCode: "52012",
				EstimatedArrival: "2026-12-13T10:09:00+08:00",
				Monitored: 0,
				Latitude: "0.0",
				Longitude: "0.0",
				VisitNumber: "1",
				Load: "LSD",
				Feature: "",
				Type: "DD",
			},
			NextBus2: { ...emptyNextBus },
			NextBus3: { ...emptyNextBus },
		},
	],
};

beforeEach(() => {
	mockedGet.mockReset();
	ltaCircuitBreaker.reset();
	process.env.LTA_API_KEY = "test-account-key-not-real";
	process.env.LTADataMallAPI = "";
});

describe("getBusArrivals v3 fixture", () => {
	it("sends exact ServiceNo casing to /v3/BusArrival and passes payload through untouched", async () => {
		mockedGet.mockResolvedValue({ data: arrivalFixture });

		const result = await getBusArrivals("01001", "15");

		// (b) Payload passes through untouched (same object reference).
		expect(result).toBe(arrivalFixture);
		expect(arrivalFixture.Services[0].NextBus.Monitored).toBe(1);
		expect(arrivalFixture.Services[1].NextBus.Monitored).toBe(0);
		expect(arrivalFixture.Services[1].NextBus.Latitude).toBe("0.0");
		expect(arrivalFixture.Services[0].NextBus3).toMatchObject({
			EstimatedArrival: "",
			Monitored: 0,
			Latitude: "",
		});

		// (a) Exact casing on params, to the v3 path.
		expect(mockedGet).toHaveBeenCalledTimes(1);
		const [url, config] = mockedGet.mock.calls[0];
		expect(url).toBe(
			"https://datamall2.mytransport.sg/ltaodataservice/v3/BusArrival"
		);
		expect(config.params).toEqual({ BusStopCode: "01001", ServiceNo: "15" });
		expect(config.params).not.toHaveProperty("serviceNo");
		expect(config.timeout).toBe(4000);
	});

	it("serves a second call within TTL from cache (1 upstream call)", async () => {
		mockedGet.mockResolvedValue({ data: arrivalFixture });

		const first = await getBusArrivals("02002", "15");
		const second = await getBusArrivals("02002", "15");

		expect(first).toBe(second);
		expect(mockedGet).toHaveBeenCalledTimes(1);
	});

	it("dedupes concurrent calls to 1 in-flight upstream call", async () => {
		mockedGet.mockResolvedValue({ data: arrivalFixture });

		const p1 = getBusArrivals("03003", "15");
		const p2 = getBusArrivals("03003", "15");
		const [a, b] = await Promise.all([p1, p2]);

		expect(a).toBe(b);
		expect(mockedGet).toHaveBeenCalledTimes(1);
	});

	it("retries a transient upstream failure once, then succeeds", async () => {
		mockedGet
			.mockRejectedValueOnce(new Error("network boom"))
			.mockResolvedValueOnce({ data: arrivalFixture });

		const result = await getBusArrivals("06006", "15");

		expect(result).toBe(arrivalFixture);
		expect(mockedGet).toHaveBeenCalledTimes(2);
	});

	it("distinguishes a missing LTA key as server_misconfigured without calling upstream", async () => {
		process.env.LTA_API_KEY = "";
		process.env.LTADataMallAPI = "";
		mockedGet.mockResolvedValue({ data: arrivalFixture });

		let caught: any;
		try {
			await getBusArrivals("04004", "15");
		} catch (error) {
			caught = error;
		}

		expect(caught).toMatchObject({
			status: 500,
			code: "server_misconfigured",
		});
		expect(isLtaMisconfiguredError(caught)).toBe(true);
		expect(mockedGet).not.toHaveBeenCalled();
	});
});

describe("LTA circuit breaker (G17)", () => {
	it("opens after 5 failing logical calls and fails fast as 502 upstream_unavailable without calling upstream", async () => {
		mockedGet.mockRejectedValue(new Error("network boom"));

		for (let i = 0; i < 5; i += 1) {
			let caught: any;
			try {
				await getBusArrivals(`0700${i}`, "15");
			} catch (error) {
				caught = error;
			}
			expect(caught).toMatchObject({
				status: 502,
				message: "Upstream unavailable",
			});
		}
		expect(ltaCircuitBreaker.getState()).toBe("open");

		// 5 logical calls x (initial attempt + 1 retry) = 10 upstream calls.
		const callsWhenOpen = mockedGet.mock.calls.length;
		expect(callsWhenOpen).toBe(10);

		let caught: any;
		try {
			await getBusArrivals("07999", "15");
		} catch (error) {
			caught = error;
		}
		expect(caught).toMatchObject({
			status: 502,
			code: "upstream_unavailable",
			message: "Upstream unavailable",
		});
		// Fail-fast: no further upstream call was made.
		expect(mockedGet.mock.calls.length).toBe(callsWhenOpen);
	});
});

describe("fetchAllPlannedBusRoutes", () => {
	it("pages /PlannedBusRoutes and returns the value array", async () => {
		const rows = [{ ServiceNo: "15", EffectiveDate: "2999-01-01" }];
		mockedGet.mockResolvedValue({ data: { value: rows } });

		const result = await fetchAllPlannedBusRoutes();

		expect(result).toEqual(rows);
		expect(mockedGet).toHaveBeenCalledTimes(1);
		const [url, config] = mockedGet.mock.calls[0];
		expect(url).toBe(
			"https://datamall2.mytransport.sg/ltaodataservice/PlannedBusRoutes"
		);
		expect(config.params).toEqual({ $skip: 0 });
	});
});

describe("seedGateAbortReason", () => {
	it("aborts when a fetched collection is empty", () => {
		expect(
			seedGateAbortReason([
				{ label: "BusStop", fetched: 0, existing: 100, newValid: 0 },
			])
		).toMatch(/BusStop.*fetched 0/);
	});

	it("aborts when newValid is < 50% of existing", () => {
		expect(
			seedGateAbortReason([
				{ label: "BusRoute", fetched: 40, existing: 100, newValid: 40 },
			])
		).toMatch(/BusRoute.*< 50%/);
	});

	it("passes at exactly 50% of existing", () => {
		expect(
			seedGateAbortReason([
				{ label: "BusStop", fetched: 50, existing: 100, newValid: 50 },
			])
		).toBeNull();
	});

	it("passes a first seed (existing = 0) with non-empty valid rows", () => {
		expect(
			seedGateAbortReason([
				{ label: "BusService", fetched: 3, existing: 0, newValid: 3 },
			])
		).toBeNull();
	});

	it("aborts when every fetched row is filtered out (newValid = 0)", () => {
		expect(
			seedGateAbortReason([
				{ label: "BusStop", fetched: 10, existing: 0, newValid: 0 },
			])
		).toMatch(/BusStop.*0 valid/);
	});
});

describe("countPlannedBusRoutesByEffectiveDate", () => {
	it("splits total into EffectiveDate <= today vs future/unparseable", () => {
		const now = new Date(2026, 11, 13);
		const counts = countPlannedBusRoutesByEffectiveDate(
			[
				{ EffectiveDate: "2026-12-12" },
				{ EffectiveDate: "2026-12-13" },
				{ EffectiveDate: "2026-12-14" },
				{ EffectiveDate: "" },
				{},
			],
			now
		);
		expect(counts).toEqual({ total: 5, effective: 2, future: 3 });
	});
});
