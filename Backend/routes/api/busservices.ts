const express = require("express");
const router = express.Router();
import prisma from "../../classes/PrismaSingleton";
import { getRequestLogger } from "../../util/logger";
import { sendError, sendList } from "../../util/envelope";
import { parsePagination, prismaPagination } from "../../util/pagination";

const BUS_SERVICE_SORT_FIELDS = [
	"serviceNo",
	"operator",
	"direction",
	"category",
	"originCode",
	"destinationCode",
] as const;

router.get("/", async (req, res) => {
	try {
		const parsed = parsePagination(
			req.query,
			BUS_SERVICE_SORT_FIELDS,
			"serviceNo"
		);
		if (parsed.error || !parsed.pagination) {
			return sendError(res, 400, "invalid_pagination", parsed.error ?? "Invalid pagination");
		}
		const pagination = parsed.pagination;

		const [services, total] = await Promise.all([
			prisma.busService.findMany({ ...prismaPagination(pagination) }),
			prisma.busService.count(),
		]);

		return sendList(res, "services", services, total, pagination);
	} catch (error) {
		getRequestLogger(req).error(
			{ errMessage: error instanceof Error ? error.message : "unknown error" },
			"Failed to list bus services"
		);
		return sendError(res, 500, "internal_error", "Server error");
	}
});

export default router;
