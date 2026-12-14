import { GetSettings } from "../../../api/api";
import { setBusStops } from "./busStopsSlice";
import { IBusStopSetting } from "../../../interfaces/IBusStopSetting";

export type RehydrateStatus = "db" | "empty" | "error" | "unauthorized";

/**
 * Map one direction's DB BusStopSetting entries to the slice shape,
 * deduped by bus stop code (and by service within a stop), skipping
 * malformed entries. Tracked services from the DB are preserved.
 */
export function normalizeDbBusStopSettings(
	entries: unknown
): IBusStopSetting[] {
	if (!Array.isArray(entries)) {
		return [];
	}
	const seenCodes = new Set<string>();
	const normalized: IBusStopSetting[] = [];
	for (const entry of entries as any[]) {
		const busStopCode = entry?.busStop?.busStopCode;
		if (
			typeof busStopCode !== "string" ||
			!busStopCode ||
			seenCodes.has(busStopCode)
		) {
			continue;
		}
		seenCodes.add(busStopCode);
		const seenServices = new Set<string>();
		const busStopServices: IBusStopSetting["busStopServices"] = [];
		const rawServices = Array.isArray(entry.busStopServices)
			? entry.busStopServices
			: [];
		for (const row of rawServices as any[]) {
			const serviceNo = row?.busService?.serviceNo;
			if (
				typeof serviceNo !== "string" ||
				!serviceNo ||
				seenServices.has(serviceNo)
			) {
				continue;
			}
			seenServices.add(serviceNo);
			busStopServices.push({ busService: { serviceNo } });
		}
		normalized.push({ busStop: { busStopCode }, busStopServices });
	}
	return normalized;
}

/**
 * Rehydrate the bus-stop lists from the backend DB, replacing local
 * (persisted) state wholesale — the DB is the source of truth, so
 * stops that only exist locally are dropped. Outcomes:
 * - "db": settings row found; lists replaced with its goingOut/goingHome.
 * - "empty": backend has no settings for this user; lists cleared.
 * - "error": fetch failed (network/5xx); lists untouched (persisted
 *   state remains as the offline fallback).
 * - "unauthorized": 401; lists untouched, caller should log out.
 */
export async function rehydrateSettingsFromDb(deps: {
	token?: string | null;
	dispatch: (action: any) => any;
	getSettings?: (token?: string | null) => Promise<any>;
}): Promise<{ status: RehydrateStatus; msg?: string }> {
	const getSettings = deps.getSettings ?? GetSettings;
	try {
		const res = await getSettings(deps.token);
		if (!res?.settings) {
			deps.dispatch(setBusStops({ goingOut: [], goingHome: [] }));
			return { status: "empty", msg: res?.msg };
		}
		const schema = res.settings.settingsSchema;
		deps.dispatch(
			setBusStops({
				goingOut: normalizeDbBusStopSettings(schema?.goingOut),
				goingHome: normalizeDbBusStopSettings(schema?.goingHome),
			})
		);
		return { status: "db", msg: res?.msg };
	} catch (error: any) {
		if (error?.response?.status === 401) {
			return { status: "unauthorized" };
		}
		return { status: "error" };
	}
}
