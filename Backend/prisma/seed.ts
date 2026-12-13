/**
 * Prisma seed: refresh BusStop/BusService/BusRoute reference data from the
 * LTA DataMall API (via util/ltaClient fetchAll* paginators).
 *
 * Prerequisites: MongoDB replica set running (transactions require one),
 * DATABASE_URL set (Backend/.env), `yarn db` pushed the schema, and the
 * LTA API key available via LTA_API_KEY/LTADataMallAPI env var or
 * Backend/config (ltaClient resolves it lazily per request).
 *
 * Design: fetch + validate EVERYTHING before the first write, then load in
 * 1,000-row chunks. There is deliberately no outer $transaction: MongoDB
 * aborts transactions after 60s / ~1,000 docs, and network fetches must
 * never run inside one. Each createMany chunk is its own short transaction.
 * Re-running the seed converges: each collection is cleared right before
 * its chunked reload.
 *
 * Sanity gate: existing counts are read and the seed aborts before any
 * write if a fetched collection is empty or newValid < 50% of existing.
 * PlannedBusRoutes is fetched and logged only (no Prisma model and no
 * insertion into live BusRoute in this seed — see main()).
 */
import "dotenv/config";
import prisma, { disconnectPrisma } from "../classes/PrismaSingleton";
import {
	fetchAllBusRoutes,
	fetchAllBusServices,
	fetchAllBusStops,
	fetchAllPlannedBusRoutes,
} from "../util/ltaClient";

const CHUNK_SIZE = 1000;

function strOrEmpty(value: unknown): string {
	return value === null || value === undefined ? "" : String(value);
}

export type SeedCollectionCheck = {
	label: string;
	existing: number;
	fetched: number;
	newValid: number;
};

/**
 * Pure sanity-gate decision for the seed. Returns an abort reason, or null
 * to proceed. Abort when a collection fetched 0 rows, when 0 valid rows
 * survive transform/dedupe/filter, or when existing data is present and
 * the new valid count is < 50% of it (exactly 50% passes).
 */
export function seedGateAbortReason(
	checks: SeedCollectionCheck[]
): string | null {
	for (const check of checks) {
		if (check.fetched <= 0) {
			return `${check.label}: fetched 0 rows`;
		}
		if (check.newValid <= 0) {
			return `${check.label}: 0 valid rows after transform/filter`;
		}
		if (check.existing > 0 && check.newValid < check.existing * 0.5) {
			return (
				`${check.label}: newValid=${check.newValid} is < 50% of ` +
				`existing=${check.existing}`
			);
		}
	}
	return null;
}

export function countPlannedBusRoutesByEffectiveDate(
	rows: any[],
	now: Date = new Date()
): { total: number; effective: number; future: number } {
	const month = `0${now.getMonth() + 1}`.slice(-2);
	const day = `0${now.getDate()}`.slice(-2);
	const today = `${now.getFullYear()}-${month}-${day}`;
	let effective = 0;
	let future = 0;
	for (const row of rows) {
		const raw = row ? row.EffectiveDate : undefined;
		const effectiveDay = typeof raw === "string" ? raw.slice(0, 10) : "";
		if (/^\d{4}-\d{2}-\d{2}$/.test(effectiveDay) && effectiveDay <= today) {
			effective += 1;
		} else {
			// Future-dated and unparseable rows are both not yet releasable.
			future += 1;
		}
	}
	return { total: rows.length, effective, future };
}

function dedupeBy<T>(rows: T[], keyOf: (row: T) => string): T[] {
	const byKey = new Map<string, T>();
	for (const row of rows) {
		byKey.set(keyOf(row), row);
	}
	return Array.from(byKey.values());
}

function chunk<T>(rows: T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < rows.length; i += size) {
		chunks.push(rows.slice(i, i + size));
	}
	return chunks;
}

async function reloadInChunks(
	label: string,
	rows: Record<string, unknown>[],
	deleteMany: () => Promise<unknown>,
	createMany: (data: Record<string, unknown>[]) => Promise<{ count: number }>,
) {
	await deleteMany();
	let loaded = 0;
	for (const batch of chunk(rows, CHUNK_SIZE)) {
		const { count } = await createMany(batch);
		loaded += count;
		console.log(`[${label}] ${loaded}/${rows.length}`);
	}
}

async function ensureGeoIndex() {
	// $geoNear (/api/busstops/nearest) requires this index. Prisma's @@index
	// cannot express "2dsphere" on a Json field in v6, so it is created
	// explicitly here — idempotent, and outside any transaction.
	await prisma.$runCommandRaw({
		createIndexes: "BusStop",
		indexes: [
			{
				key: { location: "2dsphere" },
				name: "location_2dsphere",
			},
		],
	});
}

async function main() {
	console.log("Fetching LTA DataMall reference data...");
	const arrayOfBusStops = await fetchAllBusStops();
	const arrayOfBusServices = await fetchAllBusServices();
	const arrayOfBusRoutes = await fetchAllBusRoutes();
	// PlannedBusRoutes (LTA v6.11 §2.27): deliberately evaluation-only here.
	// There is no PlannedBusRoute Prisma model/table and nothing is inserted
	// into the live BusRoute collection in this seed — adding a model is a
	// separate schema decision. When that lands, only rows with
	// EffectiveDate <= today may be surfaced/released; future rows stay hidden.
	const arrayOfPlannedBusRoutes = await fetchAllPlannedBusRoutes();
	const plannedCounts =
		countPlannedBusRoutesByEffectiveDate(arrayOfPlannedBusRoutes);

	// Transform + validate before any writes.
	const busStopsData = arrayOfBusStops
		.map((busStop: any) => ({
			busStopCode: String(busStop.BusStopCode),
			location: {
				type: "Point",
				coordinates: [Number(busStop.Longitude), Number(busStop.Latitude)],
			},
			description: strOrEmpty(busStop.Description),
			roadName: strOrEmpty(busStop.RoadName),
		}))
		.filter(
			(row: any) =>
				Number.isFinite(row.location.coordinates[0]) &&
				Number.isFinite(row.location.coordinates[1]) &&
				Math.abs(row.location.coordinates[0]) <= 180 &&
				Math.abs(row.location.coordinates[1]) <= 90,
		);
	const validStops = dedupeBy(busStopsData, (row) => row.busStopCode);
	const stopCodes = new Set(validStops.map((row) => row.busStopCode));

	const busServicesData = dedupeBy(
		arrayOfBusServices.map((busService: any) => ({
			serviceNo: String(busService.ServiceNo),
			operator: strOrEmpty(busService.Operator),
			direction: Number(busService.Direction),
			category: strOrEmpty(busService.Category),
			originCode: strOrEmpty(busService.OriginCode),
			destinationCode: strOrEmpty(busService.DestinationCode),
			am_peak_freq: strOrEmpty(busService.AM_Peak_Freq),
			am_offpeak_freq: strOrEmpty(busService.AM_Offpeak_Freq),
			pm_peak_freq: strOrEmpty(busService.PM_Peak_Freq),
			pm_offpeak_freq: strOrEmpty(busService.PM_Offpeak_Freq),
			loopDesc: strOrEmpty(busService.LoopDesc),
		})),
		(row) => `${row.serviceNo}|${row.direction}`,
	);

	const allRoutesData = dedupeBy(
		arrayOfBusRoutes.map((busRoute: any) => ({
			serviceNo: String(busRoute.ServiceNo),
			operator: strOrEmpty(busRoute.Operator),
			direction: Number(busRoute.Direction),
			stopSequence: Number(busRoute.StopSequence),
			busStopCode: String(busRoute.BusStopCode),
			distance: Number(busRoute.Distance),
			wd_firstBus: strOrEmpty(busRoute.WD_FirstBus),
			wd_lastBus: strOrEmpty(busRoute.WD_LastBus),
			sat_firstBus: strOrEmpty(busRoute.SAT_FirstBus),
			sat_lastBus: strOrEmpty(busRoute.SAT_LastBus),
			sun_firstBus: strOrEmpty(busRoute.SUN_FirstBus),
			sun_lastBus: strOrEmpty(busRoute.SUN_LastBus),
		})),
		(row) => `${row.serviceNo}|${row.direction}|${row.busStopCode}`,
	);
	const busRoutesData = allRoutesData.filter((row) => {
		if (stopCodes.has(row.busStopCode)) return true;
		console.warn(`Dropping orphan BusRoute ${row.serviceNo} -> ${row.busStopCode} (unknown stop)`);
		return false;
	});

	console.log(
		`Fetched stops=${arrayOfBusStops.length} services=${arrayOfBusServices.length} routes=${arrayOfBusRoutes.length}; ` +
			`valid stops=${validStops.length} services=${busServicesData.length} routes=${busRoutesData.length}`,
	);
	console.log(
		`PlannedBusRoutes total=${plannedCounts.total} effective=${plannedCounts.effective} future=${plannedCounts.future} (evaluation only, not inserted)`,
	);

	// Sanity gate: read existing counts and abort before any write (every
	// deleteMany, and the geo-index creation below) on a truncated fetch.
	const existingCounts = {
		busStops: await prisma.busStop.count(),
		busServices: await prisma.busService.count(),
		busRoutes: await prisma.busRoute.count(),
	};
	const abortReason = seedGateAbortReason([
		{
			label: "BusStop",
			fetched: arrayOfBusStops.length,
			existing: existingCounts.busStops,
			newValid: validStops.length,
		},
		{
			label: "BusService",
			fetched: arrayOfBusServices.length,
			existing: existingCounts.busServices,
			newValid: busServicesData.length,
		},
		{
			label: "BusRoute",
			fetched: arrayOfBusRoutes.length,
			existing: existingCounts.busRoutes,
			newValid: busRoutesData.length,
		},
	]);
	if (abortReason) {
		throw new Error(
			`Seed sanity gate abort - ${abortReason}; aborting before any writes`
		);
	}

	await ensureGeoIndex();

	await reloadInChunks(
		"BusStop",
		validStops,
		() => prisma.busStop.deleteMany({}),
		(data) => prisma.busStop.createMany({ data: data as any }),
	);
	await reloadInChunks(
		"BusService",
		busServicesData,
		() => prisma.busService.deleteMany({}),
		(data) => prisma.busService.createMany({ data: data as any }),
	);
	await reloadInChunks(
		"BusRoute",
		busRoutesData,
		() => prisma.busRoute.deleteMany({}),
		(data) => prisma.busRoute.createMany({ data: data as any }),
	);

	console.log(
		`Seed complete: BusStop=${await prisma.busStop.count()} ` +
			`BusService=${await prisma.busService.count()} ` +
			`BusRoute=${await prisma.busRoute.count()}`,
	);
}

if (require.main === module) {
	main()
		.then(async () => {
			await disconnectPrisma();
		})
		.catch(async (e) => {
			console.error(e);
			await disconnectPrisma();
			process.exit(1);
		});
}
