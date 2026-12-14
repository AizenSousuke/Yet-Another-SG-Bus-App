import {
	normalizeDbBusStopSettings,
	rehydrateSettingsFromDb,
} from "./rehydrateSettings";
import { BusStopsSlice, addBusStopBus, setBusStops } from "./busStopsSlice";
import { Direction } from "../../../classes/Enums";

const dbEntry = (busStopCode: string, serviceNos: string[] = []) => ({
	id: `setting-${busStopCode}`,
	userId: "user-1",
	busStopId: `stop-${busStopCode}`,
	busStop: {
		id: `stop-${busStopCode}`,
		busStopCode,
		roadName: "Test Road",
		description: `Stop ${busStopCode}`,
		location: { type: "Point", coordinates: [103.8, 1.35] },
	},
	busStopServices: serviceNos.map((serviceNo) => ({
		id: `join-${busStopCode}-${serviceNo}`,
		busService: { id: `svc-${serviceNo}`, serviceNo, direction: 1 },
	})),
	trackingConfigured: serviceNos.length > 0,
	settingSchemaGoingOutId: "schema-1",
	settingSchemaGoingHomeId: null,
});

const dbResponse = (goingOut: any[], goingHome: any[]) => ({
	msg: "Successfully loaded settings",
	settings: {
		id: "setting-1",
		userId: "user-1",
		settingsSchema: {
			id: "schema-1",
			userId: "user-1",
			goingOut,
			goingHome,
		},
	},
});

describe("normalizeDbBusStopSettings", () => {
	it("keeps code + tracked services, drops extra DB fields", () => {
		expect(
			normalizeDbBusStopSettings([dbEntry("01319", ["171", "184"])])
		).toEqual([
			{
				busStop: { busStopCode: "01319" },
				busStopServices: [
					{ busService: { serviceNo: "171" } },
					{ busService: { serviceNo: "184" } },
				],
			},
		]);
	});

	it("dedupes by stop code and skips malformed entries", () => {
		expect(
			normalizeDbBusStopSettings([
				dbEntry("01319"),
				dbEntry("01319"),
				{ busStopServices: [] } as any,
				{ busStop: {} } as any,
				null as any,
				dbEntry("44221", ["171", "171"]),
			])
		).toEqual([
			{ busStop: { busStopCode: "01319" }, busStopServices: [] },
			{
				busStop: { busStopCode: "44221" },
				busStopServices: [{ busService: { serviceNo: "171" } }],
			},
		]);
	});

	it("tolerates missing/non-array input", () => {
		expect(normalizeDbBusStopSettings(undefined)).toEqual([]);
		expect(normalizeDbBusStopSettings(null as any)).toEqual([]);
	});
});

describe("rehydrateSettingsFromDb", () => {
	it("replaces local lists with the DB lists (stale stops dropped)", async () => {
		const dispatch = jest.fn();
		const getSettings = jest.fn().mockResolvedValue(
			dbResponse([dbEntry("01319", ["171"])], [dbEntry("44221")])
		);

		const result = await rehydrateSettingsFromDb({
			token: "tok",
			dispatch,
			getSettings,
		});

		expect(result.status).toBe("db");
		expect(dispatch).toHaveBeenCalledTimes(1);
		expect(dispatch).toHaveBeenCalledWith(
			setBusStops({
				goingOut: [
					{
						busStop: { busStopCode: "01319" },
						busStopServices: [{ busService: { serviceNo: "171" } }],
					},
				],
				goingHome: [{ busStop: { busStopCode: "44221" }, busStopServices: [] }],
			})
		);
	});

	it("settings:null from the DB clears both lists", async () => {
		const dispatch = jest.fn();
		const getSettings = jest.fn().mockResolvedValue({
			settings: null,
			msg: "There are no settings for this user.",
		});

		const result = await rehydrateSettingsFromDb({ dispatch, getSettings });

		expect(result.status).toBe("empty");
		expect(dispatch).toHaveBeenCalledWith(
			setBusStops({ goingOut: [], goingHome: [] })
		);
	});

	it("network/other errors keep persisted lists (no dispatch)", async () => {
		const dispatch = jest.fn();
		const getSettings = jest
			.fn()
			.mockRejectedValue(new Error("Network Error"));

		const result = await rehydrateSettingsFromDb({ dispatch, getSettings });

		expect(result.status).toBe("error");
		expect(dispatch).not.toHaveBeenCalled();
	});

	it("401 reports unauthorized and does not dispatch", async () => {
		const dispatch = jest.fn();
		const getSettings = jest.fn().mockRejectedValue({
			response: { status: 401, data: { msg: "Unauthorized" } },
		});

		const result = await rehydrateSettingsFromDb({ dispatch, getSettings });

		expect(result.status).toBe("unauthorized");
		expect(dispatch).not.toHaveBeenCalled();
	});
});

describe("setBusStops reducer", () => {
	it("fully replaces lists, removing stale locally-persisted stops", () => {
		const reducer = BusStopsSlice.reducer;
		let state = reducer(undefined, { type: "@@INIT" } as any);
		state = reducer(
			state,
			addBusStopBus({ direction: Direction.GoingOut, busStopCode: "44221" })
		);
		state = reducer(
			state,
			setBusStops({
				goingOut: [{ busStop: { busStopCode: "01319" }, busStopServices: [] }],
				goingHome: [],
			})
		);

		expect(state.goingOut).toEqual([
			{ busStop: { busStopCode: "01319" }, busStopServices: [] },
		]);
		expect(state.goingHome).toEqual([]);
	});
});
