import express from "express";
import { createHash } from "crypto";
const router = express.Router();
import {
	getBusArrivals,
	isLtaMisconfiguredError,
} from "../../util/ltaClient";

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

/**
 * Gets the bus arrival time from the LTA DataMall API
 *
 * If no serviceNo is provided, it will return all the buses for the
 * bus stop
 */
router.get("/details/:busStopCode/:serviceNo", async (req, res) => {
	try {
		const data = await getBusArrivals(
			req.params.busStopCode,
			req.params.serviceNo
		);

		const body = {
			msg: "Succesfully get bus arrival time",
			data: data,
		};
		const etag = arrivalETag(body);
		res.set("Cache-Control", "private, max-age=15");
		res.set("ETag", etag);
		if (ifNoneMatchMatches(req.headers["if-none-match"], etag)) {
			return res.status(304).end();
		}

		return res.status(200).json(body);
	} catch (error) {
		if (isLtaMisconfiguredError(error)) {
			return res.status(500).json({
				msg: "LTA API key is not configured (set LTA_API_KEY or LTADataMallAPI)",
				code: "server_misconfigured",
			});
		}
		return res.status(502).json({
			msg: "Upstream unavailable",
			code: "upstream_unavailable",
		});
	}
});

export default router;
