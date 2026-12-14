import express from "express";
import { createHash } from "crypto";
const router = express.Router();
import { check, validationResult } from "express-validator";
import config from "config";
import prisma from "../../classes/PrismaSingleton";
import authMiddleware from "../../middleware/auth";
import {
	getBusArrivals,
	isLtaMisconfiguredError,
} from "../../util/ltaClient";
import { getRequestLogger } from "../../util/logger";
import { sendError, sendList } from "../../util/envelope";
import { parsePagination } from "../../util/pagination";

const BUS_STOP_SEARCH_SORT_FIELDS = [
	"busStopCode",
	"roadName",
	"description",
	"createdAt",
	"updatedAt",
] as const;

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

router.get("/", async (req, res) => {
	try {
		const code = req.query.code;
		if (typeof code !== "string" || !code) {
			return res.status(400).json({ msg: "Please add a query for code" });
		}

		let busStop;
		busStop = await prisma.busStop.findFirst({ where: { busStopCode: code } });
		if (busStop == null) {
			return res
				.status(404)
				.json({ msg: "No bus stop with that code found" });
		}

		return res.status(200).json({ busStop: busStop });
	} catch (error) {
		return res.status(500).json({ msg: "Server Error" });
	}
});

router.get("/search", async (req, res) => {
	try {
		const termParam = req.query.term;
		if (typeof termParam !== "string" || !termParam) {
			return res
				.status(422)
				.json({ msg: "Must include a term parameter" });
		}

		const term = termParam;
		if (term.length > 50) {
			return res.status(400).json({ msg: "Search term is too long" });
		}

		const escapedTerm = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

		const parsed = parsePagination(
			req.query,
			BUS_STOP_SEARCH_SORT_FIELDS,
			"busStopCode"
		);
		if (parsed.error || !parsed.pagination) {
			return sendError(res, 400, "invalid_pagination", parsed.error ?? "Invalid pagination");
		}
		const pagination = parsed.pagination;
		// Whitelist-validated above; never interpolate raw user input here.
		const sortField = pagination.sort ?? "busStopCode";

		const result: any[] = (await prisma.busStop.aggregateRaw({
			pipeline: [
				{
					$match: {
						$or: [
							{ description: { $regex: escapedTerm, $options: "i" } },
							{ roadName: { $regex: escapedTerm, $options: "i" } },
							{ busStopCode: { $regex: escapedTerm, $options: "i" } }
						]
					},
				},
				{ $sort: { [sortField]: pagination.order === "asc" ? 1 : -1 } },
				{
					$facet: {
						data: [
							{ $skip: pagination.offset },
							{ $limit: pagination.limit },
						],
						totalCount: [{ $count: "count" }],
					},
				},
			],
		} as any)) as unknown as any[];

		const page = result?.[0] ?? {};
		const busStops: unknown[] = Array.isArray(page.data) ? page.data : [];
		const total: number = page.totalCount?.[0]?.count ?? 0;

		return sendList(res, "details", busStops, total, pagination, {
			msg: `Successfully searched and found ${total} bus stops`,
		});
	} catch (error) {
		getRequestLogger(req).error(
			{ errMessage: error instanceof Error ? error.message : "unknown error" },
			"Failed to search bus stops"
		);
		return sendError(res, 500, "internal_error", "Server Error");
	}
});

router.get("/nearest", async (req, res) => {
	try {
		const latitudeParam = req.query.latitude;
		const longitudeParam = req.query.longitude;

		if (
			typeof latitudeParam !== "string" || !latitudeParam ||
			typeof longitudeParam !== "string" || !longitudeParam
		) {
			return res
				.status(400)
				.json({ msg: "Must provide both latitude and longitude" });
		}

		const latitude = parseFloat(latitudeParam);
		const longitude = parseFloat(longitudeParam);

		if (
			!isFinite(latitude) || latitude < -90 || latitude > 90 ||
			!isFinite(longitude) || longitude < -180 || longitude > 180
		) {
			return res.status(400).json({ msg: "Invalid latitude or longitude" });
		}

		let maxDistance;
		if (req.query.maxDistance !== undefined) {
			if (typeof req.query.maxDistance !== "string") {
				return res.status(400).json({ msg: "Invalid maxDistance" });
			}
			maxDistance = parseInt(req.query.maxDistance, 10);
			if (!isFinite(maxDistance) || maxDistance < 50 || maxDistance > 100000) {
				return res.status(400).json({ msg: "Invalid maxDistance" });
			}
		} else {
			maxDistance = config.MAX_DISTANCE_IN_METRES ?? 300;
		}

		let limit = 20;
		if (req.query.limit !== undefined) {
			if (typeof req.query.limit !== "string") {
				return res.status(400).json({ msg: "Invalid limit" });
			}
			limit = parseInt(req.query.limit, 10);
			if (!isFinite(limit) || limit < 1) {
				return res.status(400).json({ msg: "Invalid limit" });
			}
			if (limit > 100) {
				limit = 100;
			}
		}

		// Search for bus stops nearby
		// Reference: https://docs.mongodb.com/manual/reference/operator/query/near/#mongodb-query-op.-near
		const busStopsNearby = await prisma.busStop.aggregateRaw({
			pipeline: [
				{
					$geoNear: {
						near: {
							type: "Point",
							coordinates: [longitude, latitude],
						},
						distanceField: "distance",
						maxDistance: maxDistance,
						query: {},
					},
				},
				{ $limit: limit },
			],
		});

		return res.status(200).json({ busStopsNearby: busStopsNearby ?? [] });
	} catch (error) {
		return res.status(500).json({ msg: "Server Error" });
	}
});

router.get("/:code", async (req, res) => {
	try {
		const code = req.params.code;
		if (!code) {
			return res.status(422).json({ msg: "No bus stop code provided" });
		}

		let details;
		try {
			details = await getBusArrivals(code);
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

router.post(
	"/",
	authMiddleware,
	[
		// Validators
		check("BusStopCode", "Bus Stop Code is required").not().isEmpty(),
		check("RoadName", "Road Name is required").not().isEmpty(),
		check("Description", "Description is required").not().isEmpty(),
		check("Longitude", "Longitude is required").not().isEmpty(),
		check("Latitude", "Latitude is required").not().isEmpty(),
	],
	async (req: any, res) => {
		if (!req.user?.isAdmin) {
			return res.status(403).json({ msg: "You must be an admin to do this" });
		}

		const errors = validationResult(req);

		if (!errors.isEmpty()) {
			return res.status(400).json({ errors: errors.array() });
		}

		const {
			BusStopCode,
			RoadName,
			Description,
			Longitude,
			Latitude,
		} = req.body;

		const longitude = Number(Longitude);
		const latitude = Number(Latitude);

		if (
			!isFinite(longitude) || longitude < -180 || longitude > 180 ||
			!isFinite(latitude) || latitude < -90 || latitude > 90
		) {
			return res.status(400).json({ msg: "Invalid Longitude or Latitude" });
		}

		try {
			const busStop = await prisma.busStop.findFirst(
				{
					where: {
						busStopCode: BusStopCode,
					}
				});

			if (busStop) {
				return res.status(400).json({
					errors: [
						{
							msg: "Bus Stop already exists",
							busStopCode: BusStopCode,
						},
					],
				});
			}

			let newBusStop = await prisma.busStop.create(
				{
					data: {
						busStopCode: BusStopCode,
						roadName: RoadName,
						description: Description,
						location: {
							type: "Point",
							coordinates: [longitude, latitude]
						},
					}
				});

			return res.status(201).json({ msg: "Created Bus Stop", busStop: newBusStop });
		} catch (error) {
			return res.status(500).json({ msg: "Server Error" });
		}
	}
);

// Export the module to be used in the main server js
export default router;
