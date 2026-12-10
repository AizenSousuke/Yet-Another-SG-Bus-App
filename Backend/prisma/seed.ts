/**
 * Prisma seed file
 *
 * TODO: Use axios to get data from LTA Data Mall and populate the database accordingly
 */
import {
    fetchAllBusRoutes,
    fetchAllBusServices,
    fetchAllBusStops,
} from "../util/ltaClient";
import prisma from "../classes/PrismaSingleton";

const normalizeString = (value: any): string => value ?? "";

(async () => {
    // Using prisma.$transaction to do all db operations in 1 call
    console.log("Seeding data in MongoDB");

    // Fetch all data before opening the transaction so a failed fetch
    // aborts the seed with the existing data intact.
    const arrayOfBusStops = await fetchAllBusStops();
    const arrayOfBusServices = await fetchAllBusServices();
    const arrayOfBusRoutes = await fetchAllBusRoutes();

    console.log(`Fetched ${arrayOfBusStops.length} bus stops`);
    console.log(`Fetched ${arrayOfBusServices.length} bus services`);
    console.log(`Fetched ${arrayOfBusRoutes.length} bus routes`);

    if (!arrayOfBusStops || arrayOfBusStops.length === 0) {
        throw new Error("No bus stops fetched from LTA; aborting seed");
    }
    if (!arrayOfBusServices || arrayOfBusServices.length === 0) {
        throw new Error("No bus services fetched from LTA; aborting seed");
    }
    if (!arrayOfBusRoutes || arrayOfBusRoutes.length === 0) {
        throw new Error("No bus routes fetched from LTA; aborting seed");
    }

    // Prepare the data for `createMany`
    const busStopsData = arrayOfBusStops.map((busStop) => ({
        busStopCode: busStop.BusStopCode,
        location: {
            type: "Point",
            coordinates: [busStop.Longitude, busStop.Latitude] // Ensure correct order: [longitude, latitude]
        },
        description: normalizeString(busStop.Description),
        roadName: normalizeString(busStop.RoadName)
    }));

    const busServicesData = arrayOfBusServices.map((busServices) => ({
        serviceNo: busServices.ServiceNo,
        operator: busServices.Operator,
        direction: busServices.Direction,
        category: normalizeString(busServices.Category),
        originCode: busServices.OriginCode,
        destinationCode: busServices.DestinationCode,
        am_peak_freq: normalizeString(busServices.AM_Peak_Freq),
        am_offpeak_freq: normalizeString(busServices.AM_Offpeak_Freq),
        pm_peak_freq: normalizeString(busServices.PM_Peak_Freq),
        pm_offpeak_freq: normalizeString(busServices.PM_Offpeak_Freq),
        loopDesc: normalizeString(busServices.LoopDesc)
    }));

    const busRoutesData = arrayOfBusRoutes.map((busRoutes) => ({
        serviceNo: busRoutes.ServiceNo,
        operator: busRoutes.Operator,
        direction: busRoutes.Direction,
        stopSequence: busRoutes.StopSequence,
        busStopCode: busRoutes.BusStopCode,
        distance: busRoutes.Distance,
        wd_firstBus: busRoutes.WD_FirstBus,
        wd_lastBus: busRoutes.WD_LastBus,
        sat_firstBus: busRoutes.SAT_FirstBus,
        sat_lastBus: busRoutes.SAT_LastBus,
        sun_firstBus: busRoutes.SUN_FirstBus,
        sun_lastBus: busRoutes.SUN_LastBus
    }));

    // Note: Not persisted in DB. Need to use mongosh
    //  yasgbadocker> db.BusStop.createIndex({ location: "2dsphere" }, { name: "location_2dsphere" })
    await prisma.$runCommandRaw({
        createIndexes: "busStop",
        indexes: [
            {
                key: { location: "2dsphere" },
                name: "location_2dsphere"
            }
        ]
    });

    console.log("Starting transaction");

    await prisma.$transaction(async transaction => {
        console.log("Transaction started");

        await transaction.busStop.deleteMany({});
        await transaction.busService.deleteMany({});
        await transaction.busRoute.deleteMany({});

        // Use createMany to insert the bus stops in bulk
        await transaction.busStop.createMany({
            data: busStopsData
        });

        await transaction.busService.createMany({
            data: busServicesData
        });

        await transaction.busRoute.createMany({
            data: busRoutesData
        });

        console.log("Seeding completed");
    }, {
        // In ms
        timeout: 1000 * 60 * 10
    });
})();
