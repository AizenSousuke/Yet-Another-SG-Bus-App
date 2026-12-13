// G12: shared wire-contract schemas (shared/schemas/) -- the single source
// for the OpenAPI generator, BE settings import, FE Enums re-export.
import {
	Direction,
	DIRECTION_VALUES,
	DirectionSchema,
	PaginationQuerySchema,
	PaginationInfoSchema,
	SignInBodySchema,
	RegisterBodySchema,
	ExchangeBodySchema,
	SetAdminBodySchema,
	UpdateSettingsBodySchema,
	TrackBusBodySchema,
	UpdateAllBodySchema,
	BusStopByCodeQuerySchema,
	SearchBusStopsQuerySchema,
	NearestBusStopsQuerySchema,
	CreateBusStopBodySchema,
} from "../../shared/schemas";

describe("Direction (shared enum)", () => {
	it("has the exact legacy values FE and BE exchange on the wire", () => {
		expect(Direction).toEqual({ GoingOut: "GoingOut", GoingHome: "GoingHome" });
		expect(Direction.GoingOut).toBe("GoingOut");
		expect(Direction.GoingHome).toBe("GoingHome");
		expect(DIRECTION_VALUES).toEqual(["GoingOut", "GoingHome"]);
	});

	it("DirectionSchema accepts both values and rejects everything else", () => {
		expect(DirectionSchema.parse("GoingOut")).toBe("GoingOut");
		expect(DirectionSchema.parse(Direction.GoingHome)).toBe("GoingHome");
		expect(() => DirectionSchema.parse("goinghome")).toThrow();
		expect(() => DirectionSchema.parse("Sideways")).toThrow();
		expect(() => DirectionSchema.parse("")).toThrow();
	});
});

describe("PaginationQuerySchema (G11 contract)", () => {
	it("applies defaults: limit 100, offset 0, order asc", () => {
		expect(PaginationQuerySchema.parse({})).toEqual({
			limit: 100,
			offset: 0,
			order: "asc",
		});
	});

	it("coerces string query values", () => {
		expect(
			PaginationQuerySchema.parse({ limit: "10", offset: "5", sort: "distance", order: "desc" })
		).toEqual({ limit: 10, offset: 5, sort: "distance", order: "desc" });
	});

	it("clamps out-of-range limit to 1..100 (G11 runtime semantics)", () => {
		expect(PaginationQuerySchema.parse({ limit: "0" }).limit).toBe(1);
		expect(PaginationQuerySchema.parse({ limit: "101" }).limit).toBe(100);
		expect(PaginationQuerySchema.parse({ limit: "999" }).limit).toBe(100);
	});

	it("rejects invalid offset/order/non-numeric limit", () => {
		expect(() => PaginationQuerySchema.parse({ offset: "-1" })).toThrow();
		expect(() => PaginationQuerySchema.parse({ order: "up" })).toThrow();
		expect(() => PaginationQuerySchema.parse({ limit: "abc" })).toThrow();
	});

	it("PaginationInfoSchema accepts an echoed block and rejects limit 0", () => {
		expect(PaginationInfoSchema.parse({ limit: 100, offset: 0, order: "asc" })).toEqual({
			limit: 100,
			offset: 0,
			order: "asc",
		});
		expect(() => PaginationInfoSchema.parse({ limit: 0, offset: 0, order: "asc" })).toThrow();
	});
});

describe("auth body schemas (mirror current route validators)", () => {
	it("SignInBody accepts a valid sample, rejects bad email / empty password", () => {
		expect(SignInBodySchema.parse({ Email: "a@b.co", Password: "x" })).toEqual({
			Email: "a@b.co",
			Password: "x",
		});
		expect(() => SignInBodySchema.parse({ Email: "nope", Password: "x" })).toThrow();
		expect(() => SignInBodySchema.parse({ Email: "a@b.co", Password: "" })).toThrow();
	});

	it("RegisterBody accepts a valid sample, rejects short password / empty name", () => {
		expect(
			RegisterBodySchema.parse({ Name: "Nik", Email: "a@b.co", Password: "secret1" })
		).toMatchObject({ Email: "a@b.co" });
		expect(() =>
			RegisterBodySchema.parse({ Name: "Nik", Email: "a@b.co", Password: "12345" })
		).toThrow();
		expect(() =>
			RegisterBodySchema.parse({ Name: "", Email: "a@b.co", Password: "secret1" })
		).toThrow();
	});

	it("ExchangeBody requires a non-empty code", () => {
		expect(ExchangeBodySchema.parse({ code: "abc123" })).toEqual({ code: "abc123" });
		expect(() => ExchangeBodySchema.parse({})).toThrow();
		expect(() => ExchangeBodySchema.parse({ code: "" })).toThrow();
	});

	it("SetAdminBody accepts boolean and \"true\"/\"false\", rejects other values", () => {
		expect(SetAdminBodySchema.parse({ Email: "a@b.co", IsAdmin: true })).toMatchObject({ IsAdmin: true });
		expect(SetAdminBodySchema.parse({ Email: "a@b.co", IsAdmin: "false" })).toMatchObject({ IsAdmin: "false" });
		expect(() => SetAdminBodySchema.parse({ Email: "a@b.co", IsAdmin: "maybe" })).toThrow();
		expect(() => SetAdminBodySchema.parse({ Email: "nope", IsAdmin: true })).toThrow();
	});
});

describe("settings body schemas", () => {
	it("UpdateSettingsBody accepts {code, GoingOut} and rejects non-boolean GoingOut", () => {
		expect(UpdateSettingsBodySchema.parse({ code: "01012", GoingOut: true })).toEqual({
			code: "01012",
			GoingOut: true,
		});
		expect(() => UpdateSettingsBodySchema.parse({ code: "01012", GoingOut: "yes" })).toThrow();
		expect(() => UpdateSettingsBodySchema.parse({ code: "", GoingOut: false })).toThrow();
	});

	it("TrackBusBody accepts a valid sample and rejects a non-enum direction", () => {
		expect(
			TrackBusBodySchema.parse({ direction: "GoingOut", code: "01012", serviceNo: "107M" })
		).toEqual({ direction: "GoingOut", code: "01012", serviceNo: "107M" });
		expect(() =>
			TrackBusBodySchema.parse({ direction: "Sideways", code: "01012", serviceNo: "107M" })
		).toThrow();
		expect(() => TrackBusBodySchema.parse({ code: "01012", serviceNo: "107M" })).toThrow();
	});

	it("UpdateAllBody requires settings.{GoingOut,GoingHome} string arrays", () => {
		expect(
			UpdateAllBodySchema.parse({ settings: { GoingOut: ["01012"], GoingHome: [] } })
		).toEqual({ settings: { GoingOut: ["01012"], GoingHome: [] } });
		expect(() =>
			UpdateAllBodySchema.parse({ settings: { GoingOut: "01012", GoingHome: [] } })
		).toThrow();
		expect(() => UpdateAllBodySchema.parse({})).toThrow();
	});
});

describe("busstop query/body schemas", () => {
	it("BusStopByCodeQuery requires code", () => {
		expect(BusStopByCodeQuerySchema.parse({ code: "01012" })).toEqual({ code: "01012" });
		expect(() => BusStopByCodeQuerySchema.parse({})).toThrow();
	});

	it("SearchBusStopsQuery enforces term length 1..50 (route rule)", () => {
		expect(SearchBusStopsQuerySchema.parse({ term: "oak" })).toEqual({ term: "oak" });
		expect(() => SearchBusStopsQuerySchema.parse({ term: "x".repeat(51) })).toThrow();
		expect(() => SearchBusStopsQuerySchema.parse({ term: "" })).toThrow();
	});

	it("NearestBusStopsQuery coerces, defaults limit 20, clamps limit > 100 (legacy route behaviour)", () => {
		const parsed = NearestBusStopsQuerySchema.parse({ latitude: "1.3521", longitude: "103.8198" });
		expect(parsed.latitude).toBeCloseTo(1.3521);
		expect(parsed.longitude).toBeCloseTo(103.8198);
		expect(parsed.limit).toBe(20);
		expect(
			NearestBusStopsQuerySchema.parse({ latitude: "1.35", longitude: "103.8", limit: "500" }).limit
		).toBe(100);
		expect(() => NearestBusStopsQuerySchema.parse({ latitude: "999", longitude: "103.8" })).toThrow();
		expect(() =>
			NearestBusStopsQuerySchema.parse({ latitude: "1.35", longitude: "103.8", maxDistance: "10" })
		).toThrow();
	});

	it("CreateBusStopBody coerces coordinates and range-checks them", () => {
		const parsed = CreateBusStopBodySchema.parse({
			BusStopCode: "01012",
			RoadName: "Oak Road",
			Description: "Oak Stn",
			Longitude: "103.8",
			Latitude: "1.35",
		});
		expect(parsed.Latitude).toBeCloseTo(1.35);
		expect(() =>
			CreateBusStopBodySchema.parse({
				BusStopCode: "01012",
				RoadName: "Oak Road",
				Description: "Oak Stn",
				Longitude: "103.8",
				Latitude: "999",
			})
		).toThrow();
	});
});
