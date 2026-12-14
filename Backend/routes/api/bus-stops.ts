import express from "express";
import { createHash } from "crypto";
const router = express.Router();
import { IBusStopBuses } from "../../models/BusStopBuses";
import prisma from "../../classes/PrismaSingleton";
import authMiddleware from "../../middleware/auth";
import {
	getBusArrivals,
	isLtaMisconfiguredError,
} from "../../util/ltaClient";

// G15 REST redesign: this router is mounted at /api/bus-stops and replaces
// the former busstops LTA proxy route and the former bus details route
// (both removed in the same change; the bus router file is deleted).
// The legacy /api/busstops mount keeps only its unrelated routes
// (GET /?code=, GET /search, GET /nearest, POST /).

function arrivalETag(body: unknown): string {
	return `"${createHash("sha256").update(JSON.stringify(body)).digest("hex")}"`;
}

function ifNoneMatchMatches(
	header: string | string[] | undefined,
	etag: string
): boolean {
	if (!header) {
		return false;
	}
	const values = (Array.isArray(header) ? header.join(",") : header)
		.split(",")
		.map((value) => value.trim());
	return values.some(
		(value) => value === "*" || value === etag || value === `W/${etag}`
	);
}

// direction is "goingOut" | "goingHome" (the Prisma relation names);
// the legacy "GoingOut" | "GoingHome" spellings are still accepted.
function normalizeDirection(value: unknown): "goingOut" | "goingHome" | undefined {
	if (value === "goingOut" || value === "GoingOut") {
		return "goingOut";
	}
	if (value === "goingHome" || value === "GoingHome") {
		return "goingHome";
	}
	return undefined;
}

/**
 * Get the buses tracked for a certain bus stop in the authenticated
 * user's settings, flagged per service at that stop.
 * (Formerly the old settings details GET)
 */
router.get("/:code/tracked-services",
	authMiddleware,
	async (req: any, res) => {
		try {
			const userId = req.user.id;
			const code = req.params.code;
			const direction = normalizeDirection(req.query.direction);

			if (!direction) {
				return res.status(400).json({ msg: "Invalid direction" });
			}

			if (!code) {
				return res.status(400).json({ msg: "Please provide a bus stop code" });
			}

			const details = await prisma.setting.findFirst({
				where: {
					userId: userId
				},
				include: {
					settingsSchema: {
						include: {
							goingHome: {
								include: {
									busStop: true,
									busStopServices: {
										include: {
											busService: true
										}
									}
								}
							},
							goingOut: {
								include: {
									busStop: true,
									busStopServices: {
										include: {
											busService: true
										}
									}
								}
							}
						}
					}
				}
			});

			// Will get bus stop buses and the settings data and massage them to show the correct buses that are tracked.
			const busStopBuses = await prisma.busRoute.findMany({
				where: {
					busStopCode: code,
				},
			});

			const trackedBuses = details?.settingsSchema ?
				direction == "goingOut" ?
					details.settingsSchema?.goingOut :
					details.settingsSchema?.goingHome :
				[];

			const trackedServiceNos = trackedBuses.flatMap(s => s.busStopServices.map(b => b.busService.serviceNo));

			// Get the bus service number from the settings
			const data: IBusStopBuses[] = busStopBuses.map(src => ({
				busStopCode: src.busStopCode,
				busService: src.serviceNo,
				tracked: details == null ? true : trackedServiceNos.includes(src.serviceNo)
			}));

			if (details == null) {
				return res.json({
					msg: "All buses shown",
					data: data
				});
			}

			return res.json({
				msg: "Some busses is shown",
				data: data
			});
		} catch (error) {
			return res.status(500).json({ msg: "Server error" });
		}
	}
);

/**
 * Single arrivals endpoint: proxies live LTA BusArrival for one bus stop,
 * optionally filtered to one service (`?serviceNo=`). Delegates to the
 * shared LTA client (exact `ServiceNo` casing upstream, cache + timeout).
 * (Formerly the old busstops proxy GET and bus details GET)
 */
router.get("/:code/arrivals", async (req, res) => {
	try {
		const code = req.params.code;
		if (!code) {
			return res.status(422).json({ msg: "No bus stop code provided" });
		}

		const serviceNoParam = req.query.serviceNo;
		let serviceNo: string | undefined;
		if (serviceNoParam !== undefined) {
			if (typeof serviceNoParam !== "string" || !serviceNoParam) {
				return res.status(400).json({ msg: "Invalid serviceNo" });
			}
			serviceNo = serviceNoParam;
		}

		let details;
		try {
			details = await getBusArrivals(code, serviceNo);
		} catch (error) {
			if (isLtaMisconfiguredError(error)) {
				return res.status(500).json({
					msg: "LTA API key is not configured (set LTA_API_KEY or LTADataMallAPI)",
					code: "server_misconfigured",
				});
			}
			return res.status(502).json({ msg: "Upstream unavailable", code: "upstream_unavailable" });
		}

		const body = { data: details };
		const etag = arrivalETag(body);
		res.set("Cache-Control", "private, max-age=15");
		res.set("ETag", etag);
		if (ifNoneMatchMatches(req.headers["if-none-match"], etag)) {
			return res.status(304).end();
		}

		return res.status(200).json(body);
	} catch (error) {
		return res.status(500).json({ msg: "Server Error" });
	}
});

export default router;
