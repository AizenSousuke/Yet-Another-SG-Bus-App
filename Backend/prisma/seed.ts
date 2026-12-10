/**
 * Prisma seed: refresh BusStop/BusService/BusRoute reference data from the
 * LTA DataMall API.
 *
 * Prerequisites: MongoDB replica set running (transactions require one),
 * DATABASE_URL set (Backend/.env), `yarn db` pushed the schema, and the
 * LTA API key available via LTADataMallAPI env var or Backend/config.
 *
 * Design: fetch + validate EVERYTHING before the first write, then load in
 * 1,000-row chunks. There is deliberately no outer $transaction: MongoDB
 * aborts transactions after 60s / ~1,000 docs, and network fetches must
 * never run inside one. Each createMany chunk is its own short transaction.
 * Re-running the seed converges: each collection is cleared right before
 * its chunked reload.
 */
import "dotenv/config";
import prisma, { disconnectPrisma } from "../classes/PrismaSingleton";
import {
	getPromisesForAllBusServicesFromLTADataMallAPI,
	getPromisesForAllBusStopsFromLTADataMallAPI,
} from "../routes/api/admin";
import { getPromisesForAllBusRoutesFromLTADataMallAPI } from "../routes/api/busroutes";

const CHUNK_SIZE = 1000;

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
	const { arrayOfBusStops } = await getPromisesForAllBusStopsFromLTADataMallAPI(null);
	const { arrayOfBusServices } = await getPromisesForAllBusServicesFromLTADataMallAPI(null);
	const { arrayOfBusRoutes } = await getPromisesForAllBusRoutesFromLTADataMallAPI(null);

	// Transform + validate before any writes.
	const busStopsData = arrayOfBusStops
		.map((busStop: any) => ({
			busStopCode: String(busStop.BusStopCode),
			location: {
				type: "Point",
				coordinates: [Number(busStop.Longitude), Number(busStop.Latitude)],
			},
			description: busStop.Description,
			roadName: busStop.RoadName,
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
			operator: busService.Operator,
			direction: Number(busService.Direction),
			category: busService.Category,
			originCode: busService.OriginCode,
			destinationCode: busService.DestinationCode,
			am_peak_freq: busService.AM_Peak_Freq,
			am_offpeak_freq: busService.AM_Offpeak_Freq,
			pm_peak_freq: busService.PM_Peak_Freq,
			pm_offpeak_freq: busService.PM_Offpeak_Freq,
			loopDesc: busService.LoopDesc,
		})),
		(row) => `${row.serviceNo}|${row.direction}`,
	);

	const allRoutesData = dedupeBy(
		arrayOfBusRoutes.map((busRoute: any) => ({
			serviceNo: String(busRoute.ServiceNo),
			operator: busRoute.Operator,
			direction: Number(busRoute.Direction),
			stopSequence: Number(busRoute.StopSequence),
			busStopCode: String(busRoute.BusStopCode),
			distance: Number(busRoute.Distance),
			wd_firstBus: busRoute.WD_FirstBus,
			wd_lastBus: busRoute.WD_LastBus,
			sat_firstBus: busRoute.SAT_FirstBus,
			sat_lastBus: busRoute.SAT_LastBus,
			sun_firstBus: busRoute.SUN_FirstBus,
			sun_lastBus: busRoute.SUN_LastBus,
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

	if (!validStops.length || !busServicesData.length || !busRoutesData.length) {
		throw new Error("Incomplete LTA fetch — aborting before any writes");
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

main()
	.then(async () => {
		await disconnectPrisma();
	})
	.catch(async (e) => {
		console.error(e);
		await disconnectPrisma();
		process.exit(1);
	});
