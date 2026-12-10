import express from "express";
const router = express.Router();
import { getBusArrivals } from "../../util/ltaClient";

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

		return res.status(200).json({
			msg: "Succesfully get bus arrival time",
			data: data,
		});
	} catch (error) {
		return res.status(502).json({
			msg: "Upstream unavailable",
			code: "upstream_unavailable",
		});
	}
});

export default router;
