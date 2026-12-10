import type { PrismaClient } from "@prisma/client";

// Integration test: proves the shared PrismaSingleton client can
// create/read/update/delete against a temporary in-memory replica-set
// MongoDB (see tests/prisma-environment-setup.ts), seeded with local
// fixtures — never the production LTA seed.
jest.setTimeout(30_000);

let prisma: PrismaClient;
let disconnectPrisma: () => Promise<void>;

const TEST_USER = {
	name: "Test User",
	email: "singleton@test.example",
	// MongoDB unique indexes are not sparse: only one user may omit socialId,
	// so every test user gets a distinct one.
	socialId: "test-social-1",
	token: "test-token-1",
	password: "hashedpassword123",
};

const TEST_BUS_STOP = {
	busStopCode: "99999",
	roadName: "Test Road",
	description: "Test Bus Stop",
	location: { type: "Point", coordinates: [103.8198, 1.3521] },
};

const TEST_BUS_SERVICE = {
	serviceNo: "999",
	operator: "TEST",
	direction: 1,
	category: "TRUNK",
	originCode: "99999",
	destinationCode: "99999",
	am_peak_freq: "5",
	am_offpeak_freq: "10",
	pm_peak_freq: "5",
	pm_offpeak_freq: "10",
	loopDesc: "Test Loop",
};

const TEST_BUS_ROUTE = {
	serviceNo: "999",
	operator: "TEST",
	direction: 1,
	stopSequence: 1,
	busStopCode: "99999",
	distance: 0.5,
	wd_firstBus: "06:00",
	wd_lastBus: "23:00",
	sat_firstBus: "06:30",
	sat_lastBus: "23:00",
	sun_firstBus: "07:00",
	sun_lastBus: "22:00",
};

async function truncateAll() {
	await prisma.busStopService.deleteMany({});
	await prisma.busStopSetting.deleteMany({});
	await prisma.busRoute.deleteMany({});
	await prisma.busService.deleteMany({});
	await prisma.busStop.deleteMany({});
	await prisma.settingSchema.deleteMany({});
	await prisma.setting.deleteMany({});
	await prisma.user.deleteMany({});
}

async function seedTestData() {
	const user = await prisma.user.create({ data: TEST_USER });
	const busStop = await prisma.busStop.create({ data: TEST_BUS_STOP });
	const busService = await prisma.busService.create({ data: TEST_BUS_SERVICE });
	const busRoute = await prisma.busRoute.create({ data: TEST_BUS_ROUTE });
	return { user, busStop, busService, busRoute };
}

beforeAll(async () => {
	// Dynamic import: construct the singleton only after globalSetup has
	// pointed DATABASE_URL at the in-memory replica set.
	({ default: prisma, disconnectPrisma } = await import(
		"../classes/PrismaSingleton"
	));
});

afterAll(async () => {
	await disconnectPrisma();
});

beforeEach(async () => {
	await truncateAll();
	await seedTestData();
});

describe("PrismaSingleton against temporary seeded MongoDB", () => {
	it("reads seeded records, including the BusRoute -> BusStop relation", async () => {
		const user = await prisma.user.findUnique({
			where: { email: TEST_USER.email },
		});
		expect(user).not.toBeNull();
		expect(user?.id).toMatch(/^[0-9a-f]{24}$/i);

		const route = await prisma.busRoute.findFirst({
			where: { serviceNo: "999", busStopCode: "99999" },
			include: { busStop: { select: { description: true } } },
		});
		expect(route?.busStop.description).toBe("Test Bus Stop");
	});

	it("updates records and reads the changes back", async () => {
		const expiry = new Date(Date.now() + 60_000);
		await prisma.user.update({
			where: { email: TEST_USER.email },
			data: { token: "test-token", tokenExpiryDate: expiry },
		});
		await prisma.busStop.update({
			where: { busStopCode: "99999" },
			data: { description: "Renamed Bus Stop" },
		});

		const user = await prisma.user.findUnique({
			where: { email: TEST_USER.email },
		});
		expect(user?.token).toBe("test-token");
		expect(user?.tokenExpiryDate?.getTime()).toBe(expiry.getTime());

		const busStop = await prisma.busStop.findUnique({
			where: { busStopCode: "99999" },
		});
		expect(busStop?.description).toBe("Renamed Bus Stop");
	});

	it("deletes records and confirms they are gone", async () => {
		await prisma.busRoute.deleteMany({ where: { serviceNo: "999" } });
		await prisma.busService.deleteMany({ where: { serviceNo: "999" } });
		await prisma.busStop.delete({ where: { busStopCode: "99999" } });

		expect(await prisma.busRoute.count()).toBe(0);
		expect(await prisma.busService.count()).toBe(0);
		expect(
			await prisma.busStop.findUnique({ where: { busStopCode: "99999" } }),
		).toBeNull();
	});

	it("enforces the unique busStopCode index created by db push", async () => {
		await expect(
			prisma.busStop.create({ data: TEST_BUS_STOP }),
		).rejects.toMatchObject({ code: "P2002" });
	});

	it("commits a multi-model transaction on the single-node replica set", async () => {
		await prisma.$transaction([
			prisma.user.create({
				data: {
					...TEST_USER,
					email: "second@test.example",
					socialId: "test-social-2",
					token: "test-token-2",
				},
			}),
			prisma.busStop.create({
				data: { ...TEST_BUS_STOP, busStopCode: "88888" },
			}),
		]);

		expect(
			await prisma.user.findUnique({
				where: { email: "second@test.example" },
			}),
		).not.toBeNull();
		expect(
			await prisma.busStop.findUnique({ where: { busStopCode: "88888" } }),
		).not.toBeNull();
	});

	it("finds the nearest stop via $geoNear once the 2dsphere index exists", async () => {
		// Mirrors ensureGeoIndex() in prisma/seed.ts — note the collection
		// name is exactly "BusStop" (case-sensitive), matching the model.
		await prisma.$runCommandRaw({
			createIndexes: "BusStop",
			indexes: [
				{ key: { location: "2dsphere" }, name: "location_2dsphere" },
			],
		});

		const near = await prisma.busStop.aggregateRaw({
			pipeline: [
				{
					$geoNear: {
						near: { type: "Point", coordinates: [103.82, 1.35] },
						distanceField: "distance",
						maxDistance: 5000,
						query: {},
					},
				},
			],
		});
		expect(near).toHaveLength(1);
		expect((near[0] as any).busStopCode).toBe("99999");
	});

	it("reconnects lazily after disconnectPrisma()", async () => {
		await disconnectPrisma();
		expect(await prisma.busStop.count()).toBe(1);
	});
});
