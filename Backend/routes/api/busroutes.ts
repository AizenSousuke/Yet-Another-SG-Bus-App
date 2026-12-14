import express from "express";
const router = express.Router();
import prisma from "../../classes/PrismaSingleton";
import { getRequestLogger } from "../../util/logger";
import { sendError, sendList } from "../../util/envelope";
import { parsePagination, prismaPagination } from "../../util/pagination";

const BUS_ROUTE_SORT_FIELDS = [
	"distance",
	"serviceNo",
	"busStopCode",
	"stopSequence",
	"direction",
	"operator",
	"wd_firstBus",
	"wd_lastBus",
	"sat_firstBus",
	"sat_lastBus",
	"sun_firstBus",
	"sun_lastBus",
] as const;

function logRouteError(req: any, error: unknown): void {
	getRequestLogger(req).error(
		{ errMessage: error instanceof Error ? error.message : "unknown error" },
		"Failed to list bus routes"
	);
}

router.get("/:serviceNo/:busStopCode", async (req: any, res) => {
	try {
		if (!req.params.serviceNo || !req.params.busStopCode) {
			return res
				.status(422)
				.json({ msg: "No serviceNo nor busStopCode param provided" });
		}

		const parsed = parsePagination(req.query, BUS_ROUTE_SORT_FIELDS, "distance");
		if (parsed.error || !parsed.pagination) {
			return sendError(res, 400, "invalid_pagination", parsed.error ?? "Invalid pagination");
		}
		const pagination = parsed.pagination;
		const where = {
			serviceNo: req.params.serviceNo,
			busStopCode: req.params.busStopCode,
		};

		const [routes, total] = await Promise.all([
			prisma.busRoute.findMany({
				where,
				...prismaPagination(pagination),
			}),
			prisma.busRoute.count({ where }),
		]);

		return sendList(res, "routes", routes, total, pagination);
	} catch (error) {
		logRouteError(req, error);
		return sendError(res, 500, "internal_error", "Server error");
	}
});

/**
 * Get all the routes
 */
router.get("/:serviceNo", async (req: any, res) => {
	try {
		if (!req.params.serviceNo) {
			return res.status(422).json({ msg: "No serviceNo param provided" });
		}

		const parsed = parsePagination(req.query, BUS_ROUTE_SORT_FIELDS, "distance");
		if (parsed.error || !parsed.pagination) {
			return sendError(res, 400, "invalid_pagination", parsed.error ?? "Invalid pagination");
		}
		const pagination = parsed.pagination;
		const where = { serviceNo: req.params.serviceNo };

		const [routes, total] = await Promise.all([
			prisma.busRoute.findMany({
				where,
				...prismaPagination(pagination),
				include: {
					busStop: { select: { description: true } },
				},
			}),
			prisma.busRoute.count({ where }),
		]);

		return sendList(res, "routes", routes, total, pagination);
	} catch (error) {
		logRouteError(req, error);
		return sendError(res, 500, "internal_error", "Server error");
	}
});

router.get("/", async (req: any, res) => {
	try {
		const parsed = parsePagination(req.query, BUS_ROUTE_SORT_FIELDS, "distance");
		if (parsed.error || !parsed.pagination) {
			return sendError(res, 400, "invalid_pagination", parsed.error ?? "Invalid pagination");
		}
		const pagination = parsed.pagination;

		const [routes, total] = await Promise.all([
			prisma.busRoute.findMany({ ...prismaPagination(pagination) }),
			prisma.busRoute.count(),
		]);

		return sendList(res, "routes", routes, total, pagination);
	} catch (error) {
		logRouteError(req, error);
		return sendError(res, 500, "internal_error", "Server error");
	}
});

/**
 * Bus Routes
 */
export default router;
